# 8w/me — launch and scaling plan (3 days)

Written 2026-10-09. Launch target: 3 days out. Lives under `supabase/` on purpose: `_redirects` returns 404 for
`/supabase/*`, so the policy and table details below are not served by Netlify.

> ## LAUNCH BLOCKER (recorded 2026-10-11): A1, sign-up email — DONE 2026-10-27
> **Do not open sign-up to the public until A1 is done.** The app sends sign-up confirmation, password-reset and (hidden for now)
> magic-link emails through Supabase's built-in test sender, which only delivers to addresses on your own Supabase team and has a
> tiny hourly send limit. A stranger who signs up, or forgets a password, would never get the email and would be locked out.
> Everything else the plan called a blocker is now live (A2 AI limits, A3 database speed, A4 paging, A5 thumbnails); A1 (the sign-up
> email) went live on 2026-10-27; the owner's A6 (backups/Pro) decision remains.
> - **Status (updated 2026-10-27): done.** `atewithme.com` is on Cloudflare and served by Netlify; Resend is verified (DKIM, the send and rsend CNAMEs, DMARC monitor-only); a Cloudflare Email Routing catch-all forwards the domain's addresses to one inbox; Supabase custom SMTP is saved on beta and production, with the redirect lists, the Site URL and Confirm email set; a password-reset email was proven on both. Still open from A1: a real sign-up confirmation tried by a person, the email and sign-in limits chosen on purpose, and the sending plan (Resend's free tier allows 100 emails a day, which a busy launch day could hit; audit 8.2).
> - **Owner:** you (dashboard work); I verify afterwards from the auth logs.
> - **Steps:** pick the provider; verify the sender (DNS records if a domain); Supabase dashboard, Authentication, Emails, SMTP Settings: enable custom SMTP with the provider's host, port, user and password; Authentication, Rate Limits: raise the email and sign-in limits to match the provider; then test from an address that is NOT on the team: sign-up, password reset and magic link must each arrive within a minute and not land in spam.
> - **Done when:** all three emails reach an outside address. This is the first line of the go/no-go checklist below.

**Where we start.** Supabase org is on the **free plan** (checked via the API). Sign-up is **open**. The database is tiny
today, so none of this hurts yet; everything below is about not falling over when strangers arrive.
Figures marked (est.) are my estimates from reading the code and the advisors, not measurements. The load test in
Day 2 turns them into measurements.

Order rule from earlier work: **migrations go in before the code that needs them is pushed**, and pushes happen only
at the deploy windows marked below.

---

## Progress log

**2026-10-11 (evening) — A2 (AI limits, 5 a day, in code) is live too.** **2026-10-11 (later still) — also live: the thumbnail backfill for older photos and the idempotent duplicate report (migration 026). Earlier the same day: the Warbler fix, read retry, write retry (with migration 025) and thumbnails (A5) went live. A2 (AI limits, migration 024) is still built and waiting; the user deferred it.** The notes below were written earlier the same day.

**2026-10-11 — three things in flight, none on production yet.**
- **Missing trip photo ("At Warbler Way") found and fixed on a branch.** Cause, reproduced on the beta: Storage answers HTTP 429 *"Too many connections issued to the database"* when several signing requests arrive together (10 at once: 3 refused; 40 at once: 16 refused), and `signPaths` swallowed it, so the page drew `<img src="null">` until the next visit. It happens in ordinary use right after a heavy page (My Entries, Ranking). Fix on branch `fix-photo-load-retry`: refused signing requests are retried (3 times, short random waits), a file the batch reports "not found" is not asked for again, per-path fallbacks run 3 at a time, and a signed photo that fails to load is reloaded up to 3 times. Normal case unchanged (one request, no waiting). **This is a scaling finding, not only a bug:** Storage's database connection pool is small on the free/nano compute, so photo-heavy pages hit it first; the compute add-on is the lever if it persists after A5.
- **A2 (AI limits) built and proven on the beta, not on production.** Migration 024 (`ai_usage`, `ai_take_slot()`, size guard on `events.props`): 74 passed, 0 failed, 1 known. `gemini-proxy` rewritten (kill switch `AI_ENABLED`, request allow-list built from what `js/ai.js` sends, 4 MB cap, 55 s timeout, per-person daily cap, default 30, `AI_DAILY_LIMIT`). Deployed to the beta function and proven on the real runtime: 30 calls allowed, the 31st refused with the count unchanged at 30, bad shapes refused, 4.3 MB and 9 MB refused. **Found on the real runtime:** answering an oversize body without reading it made the call hang forever; the function now reads the whole upload before refusing. Branch `step4-ai-limits`.
- **A5 (thumbnails) still waiting for one real photo upload on the beta** (branch `step3-thumbnails`).
- Note: the production `gemini-proxy` copy lacks the `Access-Control-Allow-Methods` header that the repo has (drift), and `clever-service` is a byte-for-byte duplicate of it.

**2026-10-10 — Step 2 (A4) shipped in two releases.** Release A: the journal loads in pages of 500, so nothing is cut off at the API's 1,000-row limit (confirmed on the beta project's real API: a 1,501-entry journal showed 1,000 before, all after; live earlier today). Release B-1: photo modes and people-by-id (text pages sign 0 links, entries list/ranking one cover per photo entry, trips 3 per trip), plus the trip page work (covers, "Add a photo", searchable "Add entries" picker). Decision: **no visible change** from load optimisations, so the 45-second journal cache and "sign only the visible 20" were dropped (both can show something late or stale). Not done from A4: nothing else; the in-tab cache is intentionally dropped. Still open: A1, A2, A5, A6, A7, B1-B4 below.

**2026-10-09 (later) — Migration 023 applied to production.** Checked first that production still matched the rehearsed starting state (identical policy and index fingerprints). Applied, then verified by comparing production's policy fingerprint, index fingerprint and `bb_owns_entry()` code and grants against the tested beta result (all identical), `0` policies calling `auth.uid()` bare, and every table count unchanged (27 profiles, 80 entries, 7 shares, 8 notifications, 284 events, 2 trips, 1 invite). Advisor on production: the 23 initplan and 15 unindexed-foreign-key warnings are gone; duplicate-rule warnings 10 → 5; new INFO "unused index" lines are just the new indexes waiting for traffic. No app code depended on 023, so there was no ordering risk. Undo steps are in the migration header and were rehearsed on beta.

**2026-10-09 — Step 1 (migration 023) verified on the beta stage, not yet on production.**
- Beta stage created (`atewithme-beta-stage`) after the decision that tests never run on production; structure proven identical to production, data masked.
- Test harness installed there (`supabase/tests/harness.sql`): 57 access checks + a speed measurement.
- **The tests caught a real regression in my first version of 023:** wrapping `auth.uid()` in `(select …)` turned a hidden loop between the shares and entries rules into "infinite recursion detected in policy", which would have stopped everyone from sharing. Fixed with `bb_owns_entry()` before anything touched production.
- **A behaviour the tests flagged turned out to be a feature (decision 2026-10-10):** an owner who pauses or requests deletion does NOT hide what they already shared; recipients keep access (for a deletion the entry later becomes the first recipient's own, by design). So there is no migration 024. The tests now assert this as expected behaviour. Only a small known gap remains: the database does not block a NEW share to a paused account (the share picker already hides paused people; low severity; left as is). **Wording fixed 2026-10-10 (on the branch, not yet deployed):** `profile.html`, `account-paused.html`, `js/account-paused.js` and the pause confirmation in `js/profile-page.js` now say shared entries stay with the people they were shared with; `tests/pause-delete-copy.test.mjs` fails if the old promise comes back.
- Advisor on the beta stage after 023: all 23 `auth_rls_initplan` and all 15 unindexed-foreign-key warnings cleared; the `user_roles` duplicate-rule warning cleared; the `entries` pair of rules remains (inherent to having an owner rule and a shared rule).
- Not done yet: applying 023 to production (waiting for a go-ahead); a real-browser check against the beta stage (needs a login created there).

---

## Revised order (agreed 2026-10-09): bottlenecks first, tier changes second

**Phase 1 — fix what needs no plan change** (code and SQL; works on the free plan)

| Step | Bottleneck | Solution | Detail in |
|------|-----------|----------|-----------|
| 1 | Every entries query checks every entry in the system (the OR'd "shared with you" rule, no `shares` index, `auth.uid()` re-run per row) | Indexes, `(select auth.uid())`, uncorrelated shared-entries rule, one merged SELECT policy | A3 |
| 2 | 15 foreign keys without an index (slow joins and slow cascading deletes) | Add the indexes in the same migration | A3 |
| 3 | `listEntries` / `getOtherEntrySignatures` load everything, no limit; silent cut-off at the API's 1,000-row cap | Page with `.range()`, stable order; server-side owner filter | A4 |
| 4 | Every page re-signs every photo and video of every entry | Cover-photo-only signing in lists, full media only on the entry page, in-tab cache | A4 |
| 5 | Lists load full-size photos (up to 700 KB each) | Thumbnails made at upload, long cache headers | A5 |
| 6 | Shared Gemini key, proxy forwards any body, no per-user cap | Allow-list, size cap, per-user daily cap, kill switch, 429 backoff | A2 |
| 7 | Share picker downloads the whole user directory | Search-as-you-type, 2+ characters, 20 results | B1 |
| 8 | No visibility into failures or load | Client error beacon, insights tiles, uptime monitor | B2 |
| 9 | One environment; untested at volume | Free staging project, synthetic data, load test | B4 |
| 10 | `place_reputation`, `events`, browser-side stats and the SVG graph grow with data | Deferred, each with a trigger | C |

**Phase 2 — tier changes for launch** (decided after Phase 1 numbers)

| Change | Unlocks | Trigger / when |
|--------|---------|----------------|
| Supabase Free → Pro | Backups, no idle pause, larger egress, storage and database caps, leaked-password protection | Before real users' data lands |
| Custom SMTP provider (Resend, Postmark or Brevo) | Auth emails to people outside your team, real send limits | Before any open sign-up (blocker) |
| Gemini key on a paid billing tier | Production rate limits; paid-tier data terms (I understand free-tier content may be used to improve Google products; check the terms) | Before launch, since meal photos go to it |
| Supabase compute add-on | More CPU and connections | Only if sustained database CPU is above about 70% in the load test |
| Netlify plan check | Bandwidth and build allowance for launch traffic and deploys | Confirm allowance before launch |
| Custom domain | Email deliverability, branding | Needed for Resend/Postmark; optional for Brevo |

---

## Decisions needed from you (before Day 1 starts)

| # | Decision | My recommendation |
|---|----------|-------------------|
| D1 | Upgrade Supabase to Pro (about $25/month)? | **Yes, before launch.** Free plan has no backups, pauses an idle project after about a week, and has the smallest egress/storage caps (about 5 GB / 1 GB, from memory; confirm on the pricing page). Pro also unlocks leaked-password protection. |
| D2 | Which email sender for sign-up, magic-link and reset mail, and do you own a domain? | Custom SMTP is mandatory (see A1). With a domain: Resend or Postmark. Without one: Brevo with a single verified sender is the fastest launch-week path. |
| D3 | Daily AI calls per user | 30/day. Enough for normal use, cheap to be wrong about; one number in one place. |
| D4 | Bot protection on open sign-up (Cloudflare Turnstile via Supabase Auth)? | Yes if you expect public links. It protects email quota and AI quota from scripted sign-ups. Can slip to after launch if time is tight. |

---

## Workstreams, in priority order

### A. Launch blockers (must be done before launch)

**A1. Auth email — YOU (dashboard), I verify**
Supabase's built-in sender is "not meant for production" and, without custom SMTP, only delivers to addresses on
your own team. With open sign-up that is the first wall.
- [ ] Authentication → Emails → SMTP Settings: add the provider from D2; send a test.
- [ ] Authentication → Rate Limits: raise the email and sign-in limits to match the provider.
- [ ] Test from a fresh outside address (not yours): sign-up, magic link, password reset all arrive within a minute.
- Done when: all three emails reach an address that is not on the team.

**A2. Gemini proxy hardening — ME (edge function, redeploy via MCP)**
Today any signed-in user can send any body to the one shared key.
- [ ] Audit what `js/ai.js` and `js/recommend.js` actually send (including the web-search tier); build the allow-list from that.
- [ ] `gemini-proxy`: accept only the allowed top-level fields, cap body size (about 3 MB, photos are inline), 25 s timeout.
- [ ] Per-user daily cap: table `ai_usage(user_id, day, calls)` + a security-definer RPC `ai_take_slot(limit)`; the function calls it with the caller's own token (no service role needed). Over the cap returns the existing `RATE_LIMIT` envelope so the client already knows how to show it.
- [ ] Kill switch: secret `AI_ENABLED=false` makes the function return a friendly "AI is paused" instead of calling Gemini.
- [ ] Client: one retry with jitter on 429, then a plain message.
- [ ] Delete the stray `clever-service` function (second path to your Gemini quota, not in the repo, not called). Needs your yes.
- [ ] YOU: set a budget alert and a quota cap on the Gemini key in Google AI Studio / Cloud console.
- Done when: a script with a valid login cannot push past the cap or send a non-app request shape.

**A3. Migration 023 — database performance — ME (apply myself, verified)**
- [ ] Indexes: `shares(shared_with, entry_id)`, `shares(entry_id)`, `shares(shared_by)`, `entries(owner_id, updated_at desc)`, `entries(trip_id)`, `notifications(user_id, created_at desc)`, plus the remaining foreign keys the advisor lists (notifications entry/other-entry/other-user, reactions user, invites x3, trips owner, wishlist entry, user_roles granted_by). Plain `create index` is fine now (tiny tables); use `concurrently` once there is traffic.
- [ ] Rewrite all 23 flagged policies to use `(select auth.uid())`. Done mechanically from `pg_policies` in a DO block, not by hand, so no typo can change a rule. Same for the `entry_signatures` view.
- [ ] Replace the "readable if shared with you" rule's correlated `EXISTS` with an uncorrelated `id in (select entry_id from shares where shared_with = (select auth.uid()))` (same meaning, plus the same paused-owner check) and fold "owner reads own" into the same SELECT policy so the planner can use the owner index. Split the `user_roles` admin policy per command to remove the duplicate-permissive warning.
- [ ] Cheap abuse guards: size check on `events.props`; confirm `events` insert is locked to `user_id = auth.uid()`.
- [x] Rehearsed on the **beta stage** (a separate project holding a masked copy of production; see `ENVIRONMENTS.md`), never on production. Access matrix before and after; old policy text kept in the migration header as the rollback, and that rollback was itself tested (it restores production's exact policy fingerprint).
- [x] Measured on 12,080 synthetic entries: journal query 13.1 ms → 0.25 ms, shares list 3.2 ms → 0.06 ms; the plan changed from a full table scan (12,040 rows read and thrown away) to index lookups.
- [ ] Re-run `get_advisors` (security + performance); explain any line that remains.
- Done when: advisor shows no `auth_rls_initplan` or unindexed-FK warnings and the access tests are identical before/after.
- This is the riskiest change in the plan (it touches who can read what). It ships first, alone, in the Day 1 window.

**A4. Stop downloading the whole journal on every page — ME (client)**
- [ ] `listEntries`: fetch in pages of 500 with `.range()` and a stable order (`updated_at desc, id`). This removes the silent 1,000-row cut-off (Supabase's default API cap; I have not checked your setting). Same for `getOtherEntrySignatures`.
- [ ] New media option on `listEntries`: `'cover'` signs only the first photo of each entry (list pages need nothing else); `'all'` only on the entry page; `false` where no photos are shown. Audit all ~20 call sites and pick per page.
- [ ] Short-lived in-tab cache of the row data (not the signed URLs) so back/forward does not refetch.
- Done when: a seeded 600-entry journal loads the list page with one signed-URL batch of at most 600 cover photos instead of thousands, and a 1,200-entry journal shows all 1,200.

**A5. Photo bandwidth — ME (client, no migration)**
Free-plan-friendly route (works on any plan, no per-image fees): make a thumbnail at upload time.
- [ ] `decodePhotoForUpload` also produces a ~480 px JPEG (quality about 70); `preparePhotosForSave` uploads it beside the original; the photo object gets a `thumbPath` (it is JSON, so no migration).
- [ ] List and card views use the thumbnail; the entry page and share cards keep the original. Old photos fall back to the original, so nothing breaks.
- [ ] Upload with a long `cacheControl`. Account erasure already deletes by folder prefix, so thumbnails go with it.
- [ ] Optional backfill script for existing photos (there are very few today).
- Done when: a 20-card page transfers well under 1 MB of images (was up to about 14 MB).
- (If you take Pro, Supabase image transformations could replace this later; thumbnails are the portable option.)

**A6. Backups and "project paused" risk — YOU (D1)**
- [ ] Upgrade to Pro, or accept that there are no backups and the project may pause when idle.
- [ ] Take one manual full backup before the Day 1 migration regardless.
- [ ] After upgrading: Authentication → turn on leaked-password protection; confirm daily backups show up.

**A7. Dashboard hygiene — YOU, 5 minutes**
- [ ] Delete the dead `atewithme3` redirect URL.
- [ ] Minimum password length 10 to match the app's rule (Authentication → Sign In / Providers → Email).
- [ ] Optional: Turnstile (D4).

### B. Launch-week hardening (should be done; can slip a day if needed)

**B1. Share picker — ME.** `listDirectory` downloads every user. Change to search-as-you-type (2+ characters, 20 results, people you already share with first). The bigger privacy question (any signed-in user can read the directory) is post-launch; see C.

**B2. Know when it is breaking — ME + YOU**
- [ ] Client error beacon: throttled `client_error` event (page, message, no personal data) into the existing `events` table.
- [ ] Insights page: add API errors, AI calls per day, and signups per day.
- [ ] YOU: free uptime monitor (e.g. UptimeRobot) on the site and on the Supabase health URL; Supabase dashboard Reports bookmarked.

**B3. Launch-day runbook — ME.** One page: how to roll back the site (Netlify previous deploy), what each migration's undo is, the AI kill switch, how to pause sign-ups, who to tell, what to look at hourly on launch day.

**B4. Load test — ME.** Free staging project (costs nothing; I would ask before creating it) with migrations 002–023 applied, a seeded dataset (about 5,000 users, 100,000 entries), and a script that simulates a few hundred people opening the journal. Output: real numbers for response time and database CPU, replacing the estimates in this document.

### C. After launch, with a trigger for each

| Item | Why | Do it when |
|------|-----|-----------|
| Server-side pagination and search for the entries list | A4 stops the worst of it but still loads whole journals | Typical heavy user passes about 300 entries, or journal page > 2 s |
| Materialize `place_reputation` (nightly refresh) | Re-aggregates every entry on each "where should we eat" | More than about 20,000 entries, or that call > 500 ms |
| Roll up and prune the `events` table | Grows forever; admin retention report scans it per user | Over about 500,000 rows or admin pages slow |
| Share by invite instead of a readable directory | Directory is enumerable by any signed-in user | Before any press or public link push |
| Graph: draw on canvas or cap nodes | One SVG element per node gets slow | Journals past about 1,500 entries |
| Schedule `run-scheduled-deletions` (pg_cron + pg_net) | Manual today; first real erasure cannot be due until 30 days after the first deletion request | Within 3 weeks of launch |
| Staging project kept permanent; migration test runs | One environment today | Right after launch |
| Bigger database size | Smallest instance (60 connections) | Sustained database CPU above about 70% |

---

## The three days

**Day 1 — foundations**
- Morning: you decide D1–D4. Backup (A6). SMTP set up (A1) and tested with an outside address — this is the earliest possible blocker, so it goes first.
- Midday: I audit AI request shapes and the `listEntries` call sites; write migration 023 and rehearse it rolled back (A3).
- **Deploy window 1 (evening):** migration 023 applied and verified, then the gemini-proxy redeploy (A2, with the `ai_usage` migration), then push whatever client code is ready. Quick regression pass as owner / recipient / stranger on the live site.

**Day 2 — the client and the numbers**
- A4 (paging and cover-only signing) and A5 (thumbnails), B1 (directory search), B2 (error beacon, insights).
- Staging project and load test (B4); fix whatever it shows.
- **Deploy window 2 (evening):** client batch, after the migration it depends on is already live.

**Day 3 — freeze and rehearse**
- Only fixes for things found in testing; no new features.
- Two-account end-to-end on the live site: share, react, notification, photo upload, AI entry, password reset, delete account request.
- Phone pass: the Android build (reinstall required for anyone with the old build) and mobile browser.
- B3 runbook finished; go/no-go checklist below.

**Launch day** — hourly look at the Reports, the uptime monitor and the insights page for the first day; AI kill switch ready.

---

## Tests that ship with each step

The repo has no test setup today (no test folder, no runner). Nothing new gets installed: SQL tests live in
`supabase/tests/` (also blocked from the web by `_redirects`), JavaScript tests in `tests/` using Node's built-in
`node --test`. Every test is committed, so it can be re-run before each deploy window.

| Step | Test | How it runs |
|------|------|-------------|
| 1–2 RLS and indexes | Access matrix: owner, recipient, stranger, paused owner, signed-out each see exactly the rows they see today, across `entries`, `shares`, `reactions`, `notifications`, `events`. Policy snapshot: same policy count per table and command before and after. Plan check: on synthetic data the journal query uses an index scan, not a table scan. Advisor re-run. | SQL in a transaction that ends in a rollback, via the Supabase connection (same pattern as migrations 016–022) |
| 3 Paging | 0, 499, 500, 501 and 1,200 rows come back complete, in order, with no duplicates; an error on page 2 behaves as decided | `node --test` against a fake client |
| 4 Cover-only signing | `'cover'` signs only first photos, `false` signs nothing, `'all'` signs everything | `node --test`, counts the paths sent to the signer |
| 5 Thumbnails | Fallback to the original when there is no thumbnail; thumbnail size and bytes after upload | Logic: `node --test`. Real image output: checked by me in the browser pane, result reported |
| 6 Gemini proxy | Body allow-list and size cap; daily cap counts correctly and resets by day; kill switch | Validation: `node --test` on a plain-JS module. Cap logic: SQL rollback test. End-to-end call needs a test login that you create on staging |
| 7 Directory search | Under 2 characters sends no query; `%`, `_` and commas in the search text cannot change the filter; limit is 20 | `node --test` |
| 8 Error beacon | Throttled; carries no personal data | `node --test` |
| 9 Load test | Pass/fail thresholds for journal load time and database CPU, numbers written into the checklist | Script against staging |

Cannot be automated, so listed as manual checks: dashboard settings (SMTP, Pro, leaked-password toggle), whether the
emails really arrive, the Android build, and two-finger pinch on a phone.

If time runs short, the access matrix (steps 1–2) is the last thing to be cut.

---

## Go / no-go checklist (Day 3 evening)

- [ ] **HARD STOP, A1:** outside-address sign-up, magic link and reset emails arrive
- [ ] Backup taken; Pro decision made and applied (or accepted risk written down)
- [ ] Migration 023 live; advisor clean of the performance warnings listed
- [ ] AI cap and kill switch tested; Gemini budget alert set
- [ ] 600-entry and 1,200-entry journals both load fully; list page images under 1 MB
- [ ] Load test numbers recorded here: ______ (journal load p95), ______ (DB CPU at N users)
- [ ] Rollback steps rehearsed once
- [ ] `clever-service` removed; `atewithme3` redirect removed

## Open items (as of 2026-10-10, after Step 2 Release A and B-1)

Done: A3 (migration 023, on production), A4 (paged journal and photo modes, live), pause/delete wording, beta stage, release trail, CI on the beta stage.

**Launch blockers (workstream A), still open**
- [ ] **A1 sign-up email, YOU (dashboard), LAUNCH BLOCKER (recorded 2026-10-11, not started, waiting on D2):** custom SMTP, raise the email and sign-in rate limits, test from an outside address. Public sign-up must not open before this is done.
- [x] **A2 AI hardening, ME:** live 2026-10-11 (fifth release; migration 024 applied to production without a backup, the new proxy deployed, `clever-service` stubbed). Remaining for you: delete `clever-service` in the dashboard, set a budget alert on the Gemini key. Original notes follow: Allow-list and size cap on `gemini-proxy`; per-user daily cap of **5 a day, a constant in `supabase/functions/gemini-proxy/core.mjs` (`DAILY_AI_LIMIT`)**; `ai_usage` + `ai_take_slot(p_limit)` (migration 024); kill switch (`AI_ENABLED=false`); the stray `clever-service` function on production (a copy of the old unprotected proxy that used the same Gemini key) was replaced by a stub that answers HTTP 410 and never touches the key, on 2026-10-11 with the user's yes; the user deletes it in the dashboard later (the stub is not in the repo); YOU set a budget alert on the Gemini key. Decided 2026-10-11: the limit lives in code, not in a setting or a UI; an admin portal that edits it comes later. A parked design for that (an `app_settings` table, `ai_take_slot()` reading it, `admin_get_ai_limit` / `admin_set_ai_limit`, an Insights control) is on the local branch `step9-ai-limit-setting` (its migration 027 was applied to the beta and removed again); reuse it when the portal is built.
- [x] **A5 thumbnails at upload, ME:** done and live 2026-10-11 (third release). New photos get a 480 px copy beside the original; list cards use it; old photos fall back to the original. Optional: a backfill for existing photos (production has about 6 files).
- [ ] **A6 backups, YOU:** Pro (daily backups, no pausing when idle), or accept the risk; take a manual backup before migration 024.
- [ ] **A7 dashboard hygiene, YOU (5 min):** delete the dead `atewithme3` redirect URL, minimum password length 10, leaked-password protection (needs Pro).

**Launch-week hardening (workstream B), still open**
- [x] **B1 people directory, search half: built and committed 2026-10-17 (not yet deployed).** `listDirectory` is gone; `searchDirectory` (js/storage.js) needs 2+ characters, returns at most 20 names, escapes `%`, `_` and backslash and drops `*`, and never offers the signed-in person. The share panel starts with the people an entry is already shared with and finds anyone else by typing; the Wishlist "who with" suggestions add directory names the same way; reaction names are looked up for just the people who reacted. Tests in tests/directory-search.test.mjs (a person past the 1,000th account is found; nothing is requested under 2 letters; typed text is taken literally; no code path reads the whole directory). Still open from the original item: the privacy question that any signed-in user can read the directory (search does not change that; see C). Scale note: the name search scans the directory table, which is fine for tens of thousands of rows; add a trigram index if the directory ever reaches the hundreds of thousands.
- [ ] **B1 privacy half:** any signed-in user can read the people directory (by id or by searching a name). Post-launch decision, see C.
- [ ] **B2** client error beacon, Insights additions, a free uptime monitor. **B3** launch-day runbook. **B4** bigger load test (the beta has 1,500 entries; the plan wants about 100,000).

**Found along the way (not in the original plan)**
- [ ] Per-action reloads of the whole journal: adding or removing a meal on a trip page, each question sent in Ask, and the header search on first use. Fine today, slow for a very large journal.
- [ ] Reusing signed photo links so browsers can cache images (they must last at least as long as today's); worth doing after thumbnails.
- [x] (fixed 2026-10-11, third release: a batch refused after its retries no longer fans out, and the real wording for a missing file counts as an answer; My Entries 108 requests to 1) **A missing photo file fans out into one request each.** `signPaths` asks for a batch, then for every path the batch did not return (a missing file, say) it fires a separate request, all at once. On the entry page of a test meal with 3 photos and 2 missing files that was 3 requests for 5 links. With hundreds of missing paths in a list it would be hundreds of simultaneous requests. Cap or skip the fallback.
- [ ] **Real-API measurement of B-1 is not on record.** You tried the beta by hand and it worked, but the NEW-vs-LIVE panel table was not pasted back, so these are still unconfirmed on the real API: that one signing request carries about 1,500 links, and the "ready ms" numbers. Expected values for your beta account: LIVE 1,529 links on every list page, NEW 531 on My Entries and Ranking, 1 on Trips, Year and the trip page, 0 on text pages, people 28 to 0 on My Entries.
- [ ] **Page scripts have little test coverage.** `tests/helpers/fake-dom.mjs` now runs a real page script against a fake page (used for the trip page). A syntax check does not catch a deleted function (it happened once today and was caught only by looking at the page). Extend the fake page to the entries list, ranking, trips and year pages, or add a smoke test that runs every page script's ready handler.
- [ ] The entries list still shows a plate emoji for meals without a photo; the trip page now shows an "Add a photo" tile. Decide whether to match.
- [ ] A photo whose file is missing shows an empty box on the entry page; a graceful fallback.
- [ ] Hero photo: the first photo is the hero and there is no control to choose or reorder (parked at your request).
- [ ] Pause/delete wording in the privacy policy and app-store listing, if they exist, must match the app.
- [ ] Block the public internal docs (`ROADMAP.md`, `FEATURES.md`, `README.md`, `VISION.md`, `APP_STORE_LAUNCH_GUIDE.md`, `capacitor.config.json` are readable on the live site): waiting for your answer.
- [ ] Database: a NEW share to a paused account is not blocked (low severity; the picker hides paused people).
- [ ] Real-device check of the graph pinch zoom (never tried on a phone).
- [ ] Beta housekeeping: the 1,500 LOADTEST entries, seeded photo references and 4 LOADTEST trips can stay for load tests or be removed (undo steps are in `supabase/tests/seed_photo_loadtest.sql`).
- [ ] GitHub production environment, approval step and branch protection (later; a private repo needs GitHub Pro).

**After launch (workstream C)** as listed above, each with its trigger.

---

## Findings and decisions from Step 2 (2026-10-10)

**Findings**
- The real API caps a list at **1,000 rows** on this project and says nothing. Confirmed on the beta project: a 1,501-entry journal showed 1,000 with the old loader and 1,501 with paging. The people directory has the same cap and is **not paged yet** (B1).
- Production today is tiny (about 80 entries, at most 11 for one person, 3 entries with photos), so none of this hurts yet; it is all about not breaking at launch.
- The trip page's "Add entries" list was every meal not in a trip, with no height limit: about 5,000 px on a 600-meal demo journal, pushing the trip's own meals to the bottom. Now a bounded, searchable box with a "Just added" box above it.
- Putting a growing list above a control moves the control. Measured: the first attempt put the new card 2,390 px off screen and pushed the picker down; the "Just added" box plus a scroll adjustment of exactly the box's growth fixed it.
- The load-test seed first used placeholder photo files that do not exist, which showed as broken boxes on entry pages. The seed now points trip entries at the one real file (`supabase/tests/seed_photo_loadtest.sql`).

**Decisions (all agreed with you today)**
- **Load optimisations must make no visible difference.** So: no "picture fills in later", no journal cache (stale data), no "sign only the visible 20" (flash while searching). Pages wait for the links they draw. Saved as a standing rule.
- Deliberate visible changes ship as separate, announced commits: trip thumbnails and the "Add a photo" tile (replacing a dummy plate), the encouragement note, the picker box, the "Just added" box.
- Hero photo control: parked.
- Shared entries survive an owner pausing or deleting (decided earlier; wording deployed).

**Caveats on the numbers**
- The link and people counts in the release notes come from a **simulated server** (`scripts/measure-page-loads.mjs`), which replays each page's loading calls by hand. If a page's loading changes, update that script too; `tests/photo-call-sites.test.mjs` pins the per-page photo mode but not everything the script models.
- No timing was measured on the real API; the beta panel's "ready ms" is the way to get it.
- CI results (GitHub Actions) were not read this session: `gh` is not installed here. Check the Actions tab after each push.

**Tools that now exist (see `supabase/ENVIRONMENTS.md`)**
- `scripts/dev-server.py 5175 --beta` with a probe panel (entries, people, signed links, requests, time per page) and a LIVE/NEW switch on the same origin. After today's deploy LIVE equals NEW; set `AWM_LIVE_REF` to compare against another ref.
- `node scripts/measure-page-loads.mjs`, `supabase/tests/seed_photo_loadtest.sql`, `tests/helpers/fake-dom.mjs`.

## Resume here (written 2026-10-10 evening)

**State.** Live: `multiuser-edition` at `f2f33ac` (Step 2 Release A, B-1, trip page work, release notes). Production database: migration 023 applied, nothing pending. This plan update is committed locally on `multiuser-edition` (a few docs-only commits ahead of the live site (`git log origin/multiuser-edition..multiuser-edition`), not pushed; they go out with the next push, and docs alone need no release notes entry). Beta stage: 1,501 entries for your login, 600 with seeded photo references, 4 LOADTEST trips; the beta dev server on port 5175 may need restarting (`python3 scripts/dev-server.py 5175 --beta`).

**Questions for you to answer to start.**
1. Order of work. My suggestion: you start A1, A6, A7 (dashboard) while I do A2 (AI limits, migration 024 on the beta first), then B1 (directory search), then A5 (thumbnails).
2. A2 deletes the stray `clever-service` function on production: yes or no?
3. Block the public internal docs (`ROADMAP.md`, `FEATURES.md`, `README.md`, `VISION.md`, `APP_STORE_LAUNCH_GUIDE.md`, `capacitor.config.json`)? Yes or no.
4. Should the entries list show the same "Add a photo" tile for meals without a photo, or keep the plate?
5. Are you taking Pro before launch? It decides leaked-password protection, backups and pausing.

**Before the first database change tomorrow.** A manual backup (A6), then the usual path: migration on the beta stage, `select test_harness.run_matrix(true);`, record the proof, say the plan, apply to production, check by structure only.

---

## What I am not promising

The plan removes the blockers I found. It does not make the app infinitely scalable. After it, my expectation (est.,
to be replaced by the Day 2 numbers) is that the app is comfortable into the low thousands of active users on Pro;
the next ceilings are the C-list items above and database size.
