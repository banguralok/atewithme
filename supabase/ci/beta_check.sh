#!/usr/bin/env bash
# Database check for CI. Runs against the BETA STAGE only, and changes nothing there:
# every migration that is not yet on beta is applied inside one transaction, the
# access tests and the speed check run, and the transaction is rolled back.
#
#   BETA_DB_URL=<beta session-pooler connection string> bash supabase/ci/beta_check.sh
#   bash supabase/ci/beta_check.sh --print-sql        # show the SQL it would run, touch nothing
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
  echo 'begin;'
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    echo "\\echo applying $f"; echo "\\i $f"
  done
  echo '\pset format unaligned'
  echo '\pset tuples_only on'
  echo "\\o $OUT/matrix.txt"
  echo 'select test_harness.run_matrix(true);'
  echo "\\o $OUT/perf.txt"
  echo "select test_harness.perf('ci');"
  echo '\o'
  echo 'rollback;'
}

if [[ "${1:-}" == "--print-sql" ]]; then
  # No database needed: pretend nothing but the baseline is applied, to show the shape.
  pending_files <<<"" | build_sql
  exit 0
fi

if [[ -z "${BETA_DB_URL:-}" ]]; then
  echo "::warning::BETA_DB_URL is not set, so the database check did NOT run."
  echo "To enable it: see supabase/RELEASING.md (\"Turning on the beta check\")."
  [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] && echo "### ⚠️ Database check skipped: BETA_DB_URL is not set" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

# Hard guards: this must never be pointed at production.
if [[ "$BETA_DB_URL" == *"$PROD_REF"* ]]; then
  echo "REFUSING: BETA_DB_URL mentions the PRODUCTION project." >&2; exit 2
fi
if [[ "$BETA_DB_URL" != *"$BETA_REF"* ]]; then
  echo "REFUSING: BETA_DB_URL does not mention the beta project ($BETA_REF)." >&2; exit 2
fi

PSQL=(psql "$BETA_DB_URL" -X -v ON_ERROR_STOP=1)

if ! "${PSQL[@]}" -At -c "select 1" >/dev/null 2>"$OUT/connect.err"; then
  echo "Could not connect to the beta project:" >&2; sed 's/:[^:@]*@/:***@/' "$OUT/connect.err" >&2
  echo "Free projects pause after a week of low activity: resume it in the Supabase dashboard." >&2
  exit 3
fi

testers="$("${PSQL[@]}" -At -c "select count(*) from auth.users where email like 'tester%@beta-stage.invalid'")"
if [[ "$testers" -lt 1 ]]; then
  echo "REFUSING: this database has none of the masked beta-stage test accounts. It is not the beta stage." >&2; exit 2
fi

applied="$("${PSQL[@]}" -At -c "select name from supabase_migrations.schema_migrations")"
pending="$(pending_files <<<"$applied")"
count=0; [ -n "$pending" ] && count="$(printf '%s\n' "$pending" | grep -c .)"
echo "Migrations to test on top of beta's current state: $count"
[ -n "$pending" ] && printf '%s\n' "$pending" | sed 's/^/  - /'

printf '%s\n' "$pending" | build_sql > "$OUT/run.sql"
"${PSQL[@]}" -f "$OUT/run.sql"

# shellcheck disable=SC2086  # file names have no spaces; word splitting is intended
python3 scripts/ci/check_report.py "$OUT/matrix.txt" "$OUT/perf.txt" $pending
