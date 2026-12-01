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

Beta-stage structure matches production, and is kept that way: every migration goes to the beta stage first and to production only after it passes there (`supabase/RELEASING.md`). On 2026-10-22, after migrations 038 to 049 reached production, the two were compared category by category (tables, columns, constraints, indexes, policies, triggers, functions with their rights and a fingerprint of each body, views, grants, the storage bucket, schedules, extensions, secret names) with `supabase/ci/structure_fingerprint.sql` and `scripts/compare_structure.py` — all identical. The only differences are the platform helper `rls_auto_enable()` (not in the repo, production only) and whatever migration is waiting for production at the time (050 on 2026-10-23). The beta stage holds the masked data and the test kit (`supabase/tests/harness.sql`, 806 checks as of migration 050, 1,067 with the knowledge graph (058 to 062, 185 of them in `test_harness.kg_checks()`)); neither is ever on production.

## Running tests

On the beta stage only (the harness refuses to run anywhere without the masked `tester*@beta-stage.invalid` accounts):

```sql
select test_harness.run_matrix(false);   -- who can see/do what; false = before 023, true = after
select test_harness.perf('label');       -- journal-query speed on 12,000 synthetic entries
```

Each call creates throw-away data and rolls itself back. Lines start `PASS`, `FAIL`, `KNOWN` (a documented bug, not counted as a failure) or `INFO`.

## Unrelated projects on the beta stage (temporary)

The beta stage database also holds objects of **two unrelated hackathon projects** (TerraWatch and KaraChair) that are not part of 8w/me and are not ours to change. Production has none of them (checked read-only against the production migration list on 2026-11-22).

- **What is there:** seven tables, `public.tw_orgs`, `tw_members`, `tw_sessions`, `tw_missions`, `tw_volunteers`, `tw_volunteer_logs`, `tw_password_resets`, and eight migrations in the beta migration history that are not in this repository: `terrawatch_volunteer_logs`, `terrawatch_rate_limit_definer`, `terrawatch_orgs_volunteers_access`, `terrawatch_volunteer_email_signin`, `terrawatch_volunteer_accounts`, `karachair_photo_org_email_password_reset`, `karachair_org_invite_code_join`, `karachair_open_join_without_invite_code`. The KaraChair migrations create no table of their own, so they change TerraWatch's objects or shared functions; which ones has not been listed yet.
- **Rules until they are moved:** do not drop, alter or "clean up" any of it, and do not run the load tests or the masked-data rebuild in a way that deletes people (the hackathon apps may sign in through the same `auth.users`). Treat their objects as not-drift: `python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit --ignore-hackathon` leaves out anything named `tw_*`. A function of theirs that a signed-in person can call will make the "reviewed list" check in the test kit fail on beta; when that happens, list them (`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`), confirm which are theirs, and decide with the owner whether to exclude them in the kit or move them first.
- **Kit exclusion (owner said "skip", 2026-11-22):** the two function-review checks in `supabase/tests/harness.sql` ("the signed-out can call no special-permission function at all" and "the special-permission functions a signed-in person can call are exactly the reviewed list") skip functions whose name starts with `tw_` (24 of them are callable by the signed-out). Nothing else is skipped. **When the hackathon objects are moved, remove the two `p.proname not like 'tw\_%'` lines and the comment above them in the kit, re-stamp it (`python3 scripts/harness_stamp.py --write`) and install it on beta.** The same removal list covers the `--ignore-hackathon` flag of `scripts/compare_structure.py`.
- **Plan:** the owner moves both projects to their own Supabase account later. Only after the owner confirms they work there is anything removed from beta, and only on the owner's explicit go.
- **Why not a third project now:** the free plan allows two active projects per account (production and beta use both).

## The parked food knowledge graph (058 to 062)

Beta is ahead of production by the food knowledge graph (migrations 058 to 062, `supabase/PARKED.txt`): eleven tables, three views, twenty functions, three triggers, their policies, indexes and grants, the column `entries.spice_level` with its check, and the `pg_trgm` extension. 061 (2026-11-30) adds Wikidata and USDA FoodData Central, both CC0, as licensed sources, with optional `wikidata_qid` / `usda_fdc_id` columns; it changes only checks and columns on those tables, so `--ignore-kg` already covers it. Allowed sources are now FoodOn (CC BY 4.0, attribution), Wikidata (CC0), USDA FoodData Central (CC0, ingredients only), our own curation and AI-drafted-then-reviewed rows; nothing else can be inserted. 062 (2026-12-01) adds `kg_cuisines`, the list of cuisines a meal or dish can have (47 drafted rows, a typed-in name like "South Indian" or "Argentine" resolves through it; adding a cuisine is an insert, not a migration), ingredient diet markers (pork, beef, alcohol, gelatin: plain facts, not halal or kosher claims) and more alias scripts; `--ignore-kg` also covers any table or view named `kg_*`. The owner keeps it on beta only until its structure has matured, and said (2026-11-24) to leave it out of the structure comparison **for now and for any later knowledge-graph work, until the owner says otherwise**.

- **How:** `python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit --ignore-hackathon --ignore-kg`. The flag matches by name only: the tables and views in `KG_RELATIONS` (and everything hanging off them), functions named `kg_*`, `admin_kg_*`, `bb_community_dishes` and the three trigger helpers, and what the knowledge graph added to `entries`. It is off by default; nothing is hidden unless asked.
- **Checked on 2026-11-24** against the real structures: with the three flags the only differences between beta and production are migration 054 (push notifications, waiting for production) and the platform helper `rls_auto_enable`; no knowledge-graph object was left showing and no other object was hidden.
- **Keeping it true:** a knowledge-graph migration (`NNN_kg_*.sql`) that adds an object the flag does not know makes `tests/kg-schema.test.mjs` fail ("--ignore-kg covers every object ...") until `KG_RELATIONS` / `KG_FUNCTIONS` in `scripts/compare_structure.py` are extended. `tests/compare-structure-kg.test.mjs` needs no knowledge-graph file, so it also runs on a branch that does not carry the migrations.
- **Ending it:** when the owner un-parks the knowledge graph and it reaches production, stop passing `--ignore-kg` and delete `KG_RELATIONS`, `KG_FUNCTIONS`, `KG_PATTERNS`, `is_kg`, the flag and its two test files; the comparison should then show no knowledge-graph difference.

## Using the app against the beta stage in a browser

```bash
python3 scripts/dev-server.py 5175 --beta     # or start "atewithme-beta-stage" from .claude/launch.json
```

Open http://localhost:5175/login.html. Every page shows an orange "BETA STAGE" banner, and the server refuses to start if `dev/beta.local.json` points at production. That file (git-ignored) holds `{"url": "https://wsalcbjmbhfirczzwvpq.supabase.co", "key": "<the beta project's public/publishable key>"}`.

You need a login created in the beta project's dashboard (Authentication → Users → Add user, tick "Auto Confirm User"); the masked accounts have no passwords. A fresh login has an empty journal: add a few entries and share one with a second beta login to exercise sharing and reactions. The AI features (smart entry, ask your journal) will not work there because the beta stage has no Gemini function or key.

## The hosted beta site (audit items 2.4, 14.2)

The same website as the live one, built from the git branch `beta` by Netlify, at **https://beta--atewithme.netlify.app**. It talks to the beta-stage project only, so the exact code that is about to ship can be tried by a real browser (and a real phone) on masked data first. No second domain is needed: Netlify gives every enabled branch its own address.

- **What differs from the live site:** only the project address and public key in `js/supabase-config.js`, a small red "BETA - test data, not the real app" label, and `netlify.toml` regenerated so the browser may reach the beta project and refuses the live one. `scripts/make-beta-branch.mjs` does exactly this and refuses to run anywhere but the `beta` branch; `tests/beta-site.test.mjs` fails if the beta project ever shows up in a live branch.
- **Rebuilding it:** `scripts/update-beta.sh [branch]` rebuilds the local `beta` branch from `multiuser-edition` (or any branch you want to try) and commits the swap; it never pushes. Then `git push --force-with-lease origin beta`. `beta` is a generated branch: it is thrown away and rebuilt each time, and it is never merged into a live branch. Each push is one Netlify deploy of the free plan's monthly allowance, so batch them.
- **One-time setup (owner, Netlify):** Site configuration, Build & deploy, Branches and deploy contexts, Branch deploys: "Let me add individual branches", add `beta`. **And in the beta Supabase project:** Authentication, URL Configuration, add `https://beta--atewithme.netlify.app/**` to the redirect list (the Site URL stays as it is).
- **Logins:** the masked people have no passwords. Create a test login in the beta project (Authentication, Users, Add user, tick "Auto Confirm User") or sign up with an address you control (the beta project sends through the same email sender, so the live-site limits apply).
- **Limits:** the beta project has no Gemini key of its own yet (audit 14.6), so the AI features answer "not available" there; photos and files are beta-project storage and hold only what is uploaded there.

### Measuring what a page costs (live code against this branch)

The beta server also shows a small panel at the bottom right of every page: how many entries, people and signed photo links that page fetched, in how many requests, and how long until the data arrived. "show table" keeps a row per page as you click through; "copy table" puts it on the clipboard. The **switch** in the panel serves the LIVE scripts (the `multiuser-edition` branch, read from git; set `AWM_LIVE_REF` to compare against another ref) instead of this branch's, on the same origin, so you stay signed in and compare the same page on the same data. Both the panel (`dev/beta-probe.js`) and the switch exist only in the dev server; nothing of them is in the shipped pages.

For a journal heavy enough to matter, run `supabase/tests/seed_photo_loadtest.sql` on the beta stage (it refuses to run anywhere else; its undo is in the file). It gives the LOADTEST entries photo, video and file references and three trips. The files do not exist in storage, so those entries draw no pictures, but asking to sign them costs what it would for real ones. The first few entries on each page use the one real photo so you can also see pictures draw. `node scripts/measure-page-loads.mjs` does the same comparison offline against a fake server.

## Checking the real API (audit 2.5, 9.9, 17.2)

`node scripts/api-probe.mjs` signs three throw-away accounts in through the beta stage's real sign-in service and tries to do what a stranger or an ordinary person must not be able to do, through the REST interface, the function calls and file storage: read or change somebody else's meals, reach the system tables, call admin functions, upload into someone else's folder, store a web page as a picture. It also measures what a journal download and the new "has my journal changed" question really cost, and fires 60 journal loads at once. It refuses to run against anything but the beta project, and it only changes probe1's family list and one temporary meal (put back at the end) and one tiny file (removed at the end).

The accounts are `probe1@beta-stage.invalid` (an ordinary person with 300 meals), `probe2@...` (another person with 40 meals, one shared and accepted, one offered) and `probe3@...` (an admin). Their passwords are in `dev/beta.local.json` under `"probe"` (git-ignored; the beta stage holds only throw-away data). If they are ever lost, create new ones the way the rehearsal accounts were made: a row in `auth.users` with a bcrypt hash and a matching `auth.identities` row, a row in `public.admins` for probe3, and the meals and shares above. Run it before every production deploy, after the beta test kit. `--no-timing` skips the speed and concurrency numbers.

## Order of work for a database change

1. Write the migration in `supabase/migrations/`.
2. Apply it to the **beta stage**; run `run_matrix` before and after, and `perf` if speed is the point.
3. Fix whatever the tests find (023 needed one fix this way: see its header).
4. Only then apply it to production, and re-run the read-only checks (advisors, catalog).
