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
| Tests pass before a merge | **CI (not built yet)** | GitHub | No, once branch protection is on |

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

## The step that makes it unskippable: CI (needs you)

A GitHub Actions workflow plus branch protection:

1. **On every pull request:** apply the new migrations to the beta stage, run the access matrix and the Node tests, run the browser smoke test on the demo data; a failure blocks the merge (branch protection, "require status checks").
2. **On merge to `multiuser-edition`:** a `production` job that waits for your approval (GitHub "environment" protection), applies the migrations to production, then deploys the site, in that order.

It needs secrets only you can create and store in GitHub (Settings → Secrets): the beta and production database connection strings (or one Supabase access token plus the two project ids), and, if the deploy moves into the workflow, a Netlify token and site id. Until then the guardrails above are what stand between a mistake and production.
