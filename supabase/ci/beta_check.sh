#!/usr/bin/env bash
# Database check for CI. Runs against the BETA STAGE only, and changes nothing there:
# every migration that is not yet on beta is applied inside one transaction, the
# access tests and the speed check run, and the transaction is rolled back.
#
#   BETA_DB_PASSWORD=<beta database password> bash supabase/ci/beta_check.sh
#   bash supabase/ci/beta_check.sh --ping          # connect, say hello, change nothing
#   bash supabase/ci/beta_check.sh --print-sql     # show the SQL it would run, no database
#
# Connection: the password alone is enough (any characters; nothing to URL-encode).
# The user is fixed to the beta project (postgres.<beta ref>) and the host is tried
# from the two shared-pooler addresses, so this cannot be pointed at production.
# BETA_DB_URL (a full connection string) still works as a fallback.
#
# The test kit (supabase/tests/harness.sql) is installed from THIS checkout, inside the same transaction, so the
# checks that run are always the repo's, never a stale copy someone forgot to refresh on beta (audit item 8.9).
# Beta itself is not changed: the install is rolled back with everything else. If the copy installed on beta differs
# from the repo's, the run says so (a warning, not a failure) because recording a beta pass by hand uses that copy.
#
# A migration "is on beta" when its file name (without .sql) is in
# supabase_migrations.schema_migrations there; apply_migration on beta must use the
# file name as the migration name. Migrations must be transaction-safe (no
# CREATE INDEX CONCURRENTLY).
set -euo pipefail
cd "$(dirname "$0")/../.."

BETA_REF="wsalcbjmbhfirczzwvpq"
PROD_REF="gbuuolhtsfzsaldsprfl"
BASELINE_MAX=22
OUT="${CI_OUT_DIR:-/tmp/beta-check}"
mkdir -p "$OUT"
MODE="${1:-}"

pending_files() {   # reads applied names on stdin, prints migration files that still need applying
  local applied; applied="$(cat)"
  for f in supabase/migrations/*.sql; do
    local base n stem
    base="$(basename "$f")"; n="${base%%_*}"; stem="${base%.sql}"
    [[ "$n" =~ ^[0-9]+$ ]] || continue
    (( 10#$n > BASELINE_MAX )) || continue
    grep -qxF "$stem" <<<"$applied" || echo "$f"
  done
}

build_sql() {       # stdin = pending migration files, one per line
  echo '\set ON_ERROR_STOP on'
  echo '\pset format unaligned'
  echo '\pset tuples_only on'
  # which test kit is installed on beta right now (read-only, before the transaction)
  echo "\\o $OUT/installed_kit.txt"
  echo "select coalesce((select substring(p.prosrc from 'sha256:[0-9a-f]{16}') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'test_harness' and p.proname = 'kit_stamp'), 'none');"
  echo '\o'
  echo 'begin;'
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    echo "\\echo applying $f"; echo "\\i $f"
  done
  echo '\echo installing the test kit from supabase/tests/harness.sql (rolled back with everything else)'
  echo '\i supabase/tests/harness.sql'
  echo "\\o $OUT/matrix.txt"
  echo 'select test_harness.run_matrix(true);'
  echo "\\o $OUT/perf.txt"
  echo "select test_harness.perf('ci');"
  echo '\o'
  echo 'rollback;'
}

if [[ "$MODE" == "--print-sql" ]]; then
  # No database needed: pretend nothing but the baseline is applied, to show the shape.
  pending_files <<<"" | build_sql
  exit 0
fi

if [[ -z "${BETA_DB_PASSWORD:-}" && -z "${BETA_DB_URL:-}" ]]; then
  echo "::warning::Neither BETA_DB_PASSWORD nor BETA_DB_URL is set, so the database check did NOT run."
  echo "To enable it: see supabase/RELEASING.md (\"Turning on the beta check\")."
  [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && echo "### ⚠️ Database check skipped: BETA_DB_PASSWORD is not set" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

PSQL=()
connect() {   # sets PSQL and returns 0 when a connection works
  : > "$OUT/connect.err"
  if [[ -n "${BETA_DB_PASSWORD:-}" ]]; then
    echo "Credentials: BETA_DB_PASSWORD (preferred)"
    export PGUSER="postgres.$BETA_REF" PGPASSWORD="$BETA_DB_PASSWORD" PGDATABASE=postgres PGPORT=5432 PGSSLMODE=require
    local hosts="${BETA_DB_HOST:-aws-1-us-east-2.pooler.supabase.com aws-0-us-east-2.pooler.supabase.com}" h
    for h in $hosts; do
      if [[ "$h" != *.pooler.supabase.com ]]; then
        echo "REFUSING: BETA_DB_HOST must be a Supabase shared-pooler address (*.pooler.supabase.com)." >&2; exit 2
      fi
      export PGHOST="$h"
      if psql -X -At -c "select 1" >/dev/null 2>>"$OUT/connect.err"; then
        PSQL=(psql -X -v ON_ERROR_STOP=1); echo "Connected to the beta project via $h"; return 0
      fi
      echo "  (could not connect via $h)"
    done
    return 1
  fi
  # Fallback: a full connection string.
  echo "Credentials: BETA_DB_URL (the OLD form; BETA_DB_PASSWORD is not set in this run)."
  echo "  -> add a repository secret named BETA_DB_PASSWORD (the password only), then delete BETA_DB_URL."
  if [[ "$BETA_DB_URL" == *"$PROD_REF"* ]]; then
    echo "REFUSING: BETA_DB_URL mentions the PRODUCTION project." >&2; exit 2
  fi
  if [[ "$BETA_DB_URL" != *"$BETA_REF"* ]]; then
    echo "REFUSING: BETA_DB_URL does not mention the beta project ($BETA_REF)." >&2; exit 2
  fi
  if psql "$BETA_DB_URL" -X -At -c "select 1" >/dev/null 2>"$OUT/connect.err"; then
    PSQL=(psql "$BETA_DB_URL" -X -v ON_ERROR_STOP=1); return 0
  fi
  return 1
}

if ! connect; then
  echo "Could not connect to the beta project. psql said:" >&2
  sed 's/:[^:@]*@/:***@/' "$OUT/connect.err" | sort -u >&2
  echo "Likely causes: wrong password; the project is paused (resume it in the Supabase dashboard);" >&2
  echo "or, with BETA_DB_URL, a password containing @ : / # that was not URL-encoded (use BETA_DB_PASSWORD instead)." >&2
  exit 3
fi

testers="$("${PSQL[@]}" -At -c "select count(*) from auth.users where email like 'tester%@beta-stage.invalid'")"
if [[ "$testers" -lt 1 ]]; then
  echo "REFUSING: this database has none of the masked beta-stage test accounts. It is not the beta stage." >&2; exit 2
fi

if [[ "$MODE" == "--ping" ]]; then
  "${PSQL[@]}" -At -c "select 'beta awake: ' || count(*) || ' tables, ' || (select count(*) from auth.users) || ' people' from information_schema.tables where table_schema='public'"
  exit 0
fi

applied="$("${PSQL[@]}" -At -c "select name from supabase_migrations.schema_migrations")"
pending="$(pending_files <<<"$applied")"
count=0; [ -n "$pending" ] && count="$(printf '%s\n' "$pending" | grep -c .)"
echo "Migrations to test on top of beta's current state: $count"
[ -n "$pending" ] && printf '%s\n' "$pending" | sed 's/^/  - /'

printf '%s\n' "$pending" | build_sql > "$OUT/run.sql"
"${PSQL[@]}" -f "$OUT/run.sql"

# shellcheck disable=SC2086  # file names have no spaces; word splitting is intended
python3 scripts/ci/check_report.py "$OUT/matrix.txt" "$OUT/perf.txt" "$OUT/installed_kit.txt" $pending
