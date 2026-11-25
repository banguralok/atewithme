# How a change reaches production

One road, and every step leaves a record in git.

```
 write it on a branch
        │
        ▼
 BETA STAGE ── apply the migration ── run test_harness.run_matrix(true) ──┐
        │            (fix, re-run, until 0 FAIL)                          │
        ▼                                                                 │
 scripts/record_beta_pass.py  ◄── the report ──────────────────────────────┘
        │   writes supabase/verified/<migration>.json  (hash of the SQL + the report)
        ▼
 PRODUCTION database ── the SAME SQL ── then read-only checks
        │   (guard hook refuses unless the proof matches)
        ▼
 scripts/record_prod_apply.py   (fingerprints equal to beta, counts unchanged)
        │
        ▼
 App code: merge to multiuser-edition and push  → Netlify deploys
        (pre-push gate refuses while any migration is not on production)
```

## What enforces each step

| Rule | Enforced by | Where it runs | Can a session skip it? |
|---|---|---|---|
| No writes, DDL, tests or test data on production | `.claude/hooks/guard_supabase.py` | Every Claude Supabase call | Not without editing the hook (which the rules forbid) |
| A migration reaches production only after passing on beta | the same hook + `supabase/verified/*.json` | Every Claude `apply_migration` | Same |
| Code is not pushed ahead of its database change | `.githooks/pre-push` + `scripts/release_status.py` | Your `git push` to `multiuser-edition` / `main` | `git push --no-verify` |
| Tests pass before a merge | CI on GitHub (beta check built; branch protection later) | GitHub | Not yet blockable on a private free repo; see the CI section |

The first three are guardrails for day-to-day work: they stop mistakes and keep an honest trail. They are not a security boundary, because whoever controls the machine can remove them. The fourth row is the one that cannot be skipped, and it needs things only you can set up (below).

## Commands

```bash
python3 scripts/release_status.py                      # where does each migration stand?
python3 scripts/record_beta_pass.py supabase/migrations/024_x.sql --report report.txt
python3 scripts/record_prod_apply.py supabase/migrations/024_x.sql --note "what was checked on production"
git config core.hooksPath .githooks                    # once per clone, enables the push gate
```

`report.txt` is the text returned by `select test_harness.run_matrix(true);` on the beta stage after the migration is applied there. The proof is refused if any line is `FAIL` or if it is too short to be the real matrix. `KNOWN` lines (documented older bugs) do not block.

## What "all the tests" means today, honestly

| Layer | Status |
|---|---|
| Database access rules (57 checks) and speed | **Built** (`supabase/tests/harness.sql`, beta stage) |
| App logic (paging, signing, search) | Not built. Added with each fix that touches app code (`tests/`, `node --test`) |
| Browser smoke test (list, share, react) against the demo data | Not built. The demo harness already exists, so this needs no credentials |
| Real-browser pass against the beta stage | Manual today (`scripts/dev-server.py 5175 --beta`) |

A change is not "tested" for regression beyond what is in this table. New behaviour should arrive with its test in the same change.

## Parked changes

A change the owner decides not to ship yet is **parked**, not left in the tree: its work moves to a `parked/<name>` branch, its migration file and proof leave `supabase/migrations/` and `supabase/verified/` on the deployed branch, it is listed in `supabase/PARKED.txt`, and the beta stage is put back equal to production (so every other change is proven against what production really is). `scripts/release_status.py` shows parked changes and refuses a push of a deployed branch that carries a parked migration (`tests/parked-changes.test.mjs`). To un-park, see the notes at the top of `supabase/PARKED.txt` and `CLAUDE.md`.

## Release notes

Every deploy gets an entry at the top of `RELEASE_NOTES.md`, written in the same commit as the change (newest first, named by date). The push gate refuses a push to `multiuser-edition` or `main` that changes the app or the database without touching that file.

Write it for the people who use the app, in plain language, with these sections (drop any that are empty):

- **What changed for you** (or *What's new* / *Fixed*): what a user would notice, and anything that did NOT change if people might worry.
- **Under the hood**: speed, safety and process changes, one line each.
- **Database**: migration numbers, when each was applied (database first, then code).
- **Known gaps, not changed in this release**: be honest about what is still open.
- **How it was checked**: the tests and checks that actually ran, with counts.
- **If something looks wrong**: how to go back (Netlify: Deploys, pick the earlier one, Publish deploy; the migration's undo steps).

Keep project ids, keys and anything private out of it: the file is served publicly with the site. The technical story still goes in `ROADMAP.md`.

## The Terms version, and people made by hand (migration 038)

Accounts are for people 18 or older, and each person agrees to a **version** of the Terms and Privacy Policy: the "Last updated" date shown on `terms.html` and `privacy.html`. The version lives in four places that must always agree, and `tests/legal-gate.test.mjs` fails until they do: the date on both pages, `VERSION` in `js/auth.js`, `LEGAL_VERSION` in `dev/fake-supabase.js`, and `current_legal_version()` in the database (the highest-numbered migration that sets it).

- **A change that people must agree to again** (a new use of their data, a new fee, anything that changes what they agreed to): change all four, write the database part as a new migration (`create or replace function public.current_legal_version()`), and release it like any other (beta, tests, production, then the app). On their next visit everyone is sent to `agree.html` once.
- **A change that does not need a new agreement** (a typo, a clearer sentence, a new contact address): change the wording only and leave the date and the version alone, or change the date text and the version together as above. Never change the date alone.
- **Release order.** Migration 038 makes the database refuse a sign-up that does not carry the age confirmation and the current version. The live sign-up page of the PREVIOUS app version does not send it, so apply 038 to production at the deploy (database, then push straight after), not days earlier. The same holds for every later change of the version.
- **A person made by hand in the Supabase dashboard** (Authentication, Add user) goes through the same guard and is refused unless its *User Metadata* says `{"age_confirmed": true, "legal_version": "<the current version>"}`. People made with the SQL editor, a migration or a seed are not checked.
- **Not enforced in the database yet:** an account made before 038 that never agrees is only stopped by the app (`js/auth.js` sends it to `agree.html`). Closing that in the database means a cut-off date after which writes by an account with no record are refused; see the audit.

## CI: what exists now, and what is deliberately later

**Built (beta only, `.github/workflows/ci.yml`):** on every push and pull request,

1. *Static checks:* every script compiles, all 51 browser scripts pass a syntax check, the release guard passes its self-test, and no already-verified migration was edited.
2. *Beta database check* (`supabase/ci/beta_check.sh`): connects to the beta stage, applies every migration not yet on beta **inside one transaction**, runs the 57 access checks and the speed check, and **rolls everything back**. It never wipes or changes beta, so your manual beta login and test entries survive. It fails if any access check fails, if the matrix is too short to be real, or if the journal query goes back to scanning the whole `entries` table. It refuses a connection string that mentions production or does not mention the beta project.

`keepalive-beta.yml` runs one trivial query a day so the free beta project is not paused for inactivity (Supabase pauses free projects after a week of low activity).

**The test kit CI runs is the one in the repo.** `supabase/ci/beta_check.sh` installs `supabase/tests/harness.sql` from the checkout inside its own transaction (rolled back with everything else), so a stale copy on the beta project cannot make CI pass falsely. The kit carries a content stamp (`test_harness.kit_stamp()`, kept current by `python3 scripts/harness_stamp.py --write`; a test and a CI step fail if you edit the file and forget), `run_matrix` prints it on the first line of every report, and both CI (`scripts/ci/check_report.py`) and `scripts/record_beta_pass.py` refuse a report made by a different kit. CI also warns, without failing, when the copy installed on beta is not the repo's.

After editing `supabase/tests/harness.sql`: run `python3 scripts/harness_stamp.py --write`, then install the file on the beta stage (paste it into the beta SQL editor or run it through the Supabase connection with the beta project id) before you run the matrix to record a beta pass by hand. To prove the installed copy is the repo's, compare `md5(prosrc)` of each function in the `test_harness` schema on beta with the same hash of each function body in the file.

Rules that make the check work: migrations must be transaction-safe (no `CREATE INDEX CONCURRENTLY`), and when applying one to beta with `apply_migration` the name must be the file name without `.sql`, because that is how the check knows a migration is already there.

**Deliberately later (decided 2026-10-09):** the GitHub `production` environment, an approval step, applying migrations to production from a workflow, moving the Netlify deploy into a workflow, and branch protection (which on a private repo needs GitHub Pro). Until then production changes stay manual and guarded: the Claude hook and the pre-push gate above. Nothing in CI can reach production.

### Turning on the beta check (you, about 3 minutes)

Without this, CI runs the static checks and the database check prints a warning that it did not run (it does not pretend to pass).

The secret is **just the database password**. The user and the server address are filled in by the script (user fixed to the beta project, server tried from the two shared-pooler addresses), so there is no connection string to get wrong and no special-character problem.

1. Supabase dashboard, **beta project** (`atewithme-beta-stage`, check the name at the top): left sidebar **Database → Settings** (direct link: https://supabase.com/dashboard/project/wsalcbjmbhfirczzwvpq/database/settings), then **Reset database password**. Keep the new password in your password manager. It affects nothing that is running: the app uses API keys, not this password.
2. GitHub, the repo: **Settings → Secrets and variables → Actions → New repository secret**. Name `BETA_DB_PASSWORD`, value the password from step 1 (nothing else, no quotes).
3. If you created a `BETA_DB_URL` secret earlier, delete it (the password alone replaces it; `BETA_DB_URL` still works as a fallback but caused a URL-encoding failure on 2026-10-09 when the password contained an `@`).
4. Actions tab → **CI** → **Run workflow**. The run page shows a summary: migrations tested, 58 passed, journal query time.

Do not paste the password into a chat; GitHub keeps it masked.

### Proof that CI blocks a bad change (2026-10-09)

A throwaway branch carried a deliberately broken migration (it removed the rule that lets owners share an entry). The beta database check connected with `BETA_DB_PASSWORD`, applied it inside the rolled-back transaction and **failed**: `57 passed, 2 failed`, naming exactly `shares: owner can share own entry` and `shares: sharer can revoke`. Static checks stayed green. Afterwards beta was verified unchanged (policy and index fingerprints identical, no trace of the migration) and the branch was deleted.

Note the journal query took 2.97 ms in that run versus 0.25 ms measured by hand: shared CI machines are noisy, which is why the speed gate checks the query *plan* (no full table scan) and only reports the time.

### The production half, later

A `production` GitHub environment with you as approver and its own secrets (production connection string, Netlify build hook), a release workflow that re-runs these checks, waits for approval, applies pending migrations, checks the structure equals the tested beta result, then triggers the Netlify deploy; Netlify's own auto-deploy stopped so the workflow is the only road; branch protection requiring the checks. After the first successful release, my production schema access is switched off entirely.

## Checks to run around a release (added 2026-10-22)

- **Before a database change that touches how many rows are read:** `select test_harness.scale_test(3000, 40000, 8000);` on the beta stage (file `supabase/tests/scale_test.sql`, results and budgets in `supabase/tests/SCALE_RESULTS.md`). Every line should say PASS. It builds and rolls back its own data.
- **Before a production deploy, through the real front door:** `node scripts/api-probe.mjs` (beta stage only; see `supabase/ENVIRONMENTS.md`, "Checking the real API"). It must end with every check passing.
- **Before and after a production change:** run `supabase/ci/structure_fingerprint.sql` (read-only) on beta and on production, save each result as JSON, then `python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit --ignore-hackathon --ignore-kg` (the second flag leaves out the unrelated hackathon objects on beta, the third the parked food knowledge graph, which is on beta only; see `supabase/ENVIRONMENTS.md` and `supabase/PARKED.txt`). The only expected differences are migrations that passed beta and are waiting, and the platform helper `rls_auto_enable`. After a deploy there should be none. (Function bodies are compared with comments and spacing removed.)
- **After a change to pages, styles or scripts:** with a demo server running (`python3 scripts/dev-server.py 5174 --demo`), `node scripts/screen-sweep.mjs` opens every page at phone, tablet and desktop width and reports sideways scrolling, tap targets under 24 px, console errors, failed requests and machine-visible accessibility faults (`--scheme light` for the light theme). It needs Google Chrome, so CI does not run it.
- **Edge Functions are two files each.** `gemini-proxy`, `run-scheduled-deletions` and `check-uploads` are `index.ts` (wiring) plus `core.mjs` (the logic, tested in Node). Deploy BOTH, JWT verification on. Deploying only `index.ts` breaks the function.
- **The data model** is described in `supabase/SCHEMA_CURRENT.md`; update it in the same change as a migration that changes a table or function. The operations documents (`supabase/ops/`): the runbook, the breach response plan, the data map for the store forms, and the access and backup policy.
- **A new function a signed-in person can call** makes the "review" checks in the test kit fail until it has been looked at and added to the pinned list there. That is the point: do the look.
