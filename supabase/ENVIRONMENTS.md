# Environments

Two Supabase projects. **Tests, load tests and rehearsals run only on the beta stage — never on production.**

| | Production | Beta stage |
|---|---|---|
| Project name | `atewithme` | `atewithme-beta-stage` |
| Project id | `gbuuolhtsfzsaldsprfl` | `wsalcbjmbhfirczzwvpq` |
| Region / plan | us-east-2, free | us-east-2, free |
| Who uses it | The live app (https://atewithme.netlify.app) and real people | Only us |
| Data | Real | A **masked copy** of production (see below) |
| Tests | Never | `supabase/tests/harness.sql` is installed here |

("The beta" in older notes means the group of early testers on the live app, i.e. production. "Beta stage" is the test environment.)

## What "masked copy" means

Created 2026-10-09 from production: same row counts and relationships (27 people, 80 entries, 7 shares, 8 notifications, 284 analytics events, 2 trips), but nothing that identifies a real person:

- people are `Tester 1…27` with emails `testerN@beta-stage.invalid` and **no passwords** (nobody can sign in as them);
- dish, place and city names are replaced by consistent codes (`Dish 06c43`, `Place 54be89`) so "the same dish at the same place" still matches;
- all free text, addresses, birthdays, coordinates, photos and video links are dropped; notification messages are generic;
- ids are re-derived (`md5('beta-user-N')::uuid`), so no production id appears in the beta stage.

Beta-stage structure matches production: the repo's base schema plus migrations 002–022 were applied, then compared with production category by category (columns, indexes, policies, triggers, constraints, views, grants, RLS flags, bucket) — all identical. The only differences are the platform helper `rls_auto_enable()` (not in the repo) and the work-in-progress migrations listed in the ROADMAP.

## Running tests

On the beta stage only (the harness refuses to run anywhere without the masked `tester*@beta-stage.invalid` accounts):

```sql
select test_harness.run_matrix(false);   -- who can see/do what; false = before 023, true = after
select test_harness.perf('label');       -- journal-query speed on 12,000 synthetic entries
```

Each call creates throw-away data and rolls itself back. Lines start `PASS`, `FAIL`, `KNOWN` (a documented bug, not counted as a failure) or `INFO`.

To sign in to the beta stage in a browser you need a login created there (Authentication → Users → Add user in the beta project's dashboard). The masked accounts cannot be used.

## Order of work for a database change

1. Write the migration in `supabase/migrations/`.
2. Apply it to the **beta stage**; run `run_matrix` before and after, and `perf` if speed is the point.
3. Fix whatever the tests find (023 needed one fix this way: see its header).
4. Only then apply it to production, and re-run the read-only checks (advisors, catalog).
