# Runbook: launch day and when something breaks

Written 2026-10-22 (audit items 8.3 and 11.10). It says what to look at, what to switch off, and how to go back. Where something needs
an account only you hold, it says so. Nothing here needs code except where it says "deploy".

## 1. Where to look (two minutes, every morning of the first two weeks)

| Question | Where | Healthy looks like |
|---|---|---|
| Is the site up? | open https://atewithme.netlify.app (sign in, open Entries) | the page loads, your entries show |
| Did last night's account clean-up run? | app > Insights > "Pending account deletions" | "Last automatic run: ... Nothing was due" or "N of N erased", under 26 hours old |
| Anything that looks like abuse? | Insights > "Signs of abuse" | "Nothing looks wrong right now" |
| What did admins change? | Insights > "What admins did" | only things you did |
| Reports from people? | Insights > "Reports" | none waiting, or you have dealt with them |
| Is the database healthy? | Supabase dashboard > Reports, and > Advisors | no red items; connections well under the limit |
| Is AI working and affordable? | Google AI Studio / Cloud billing for the Gemini key | spend inside the budget alert you set |
| Did sign-up emails go out? | Supabase > Authentication > Logs; your sender's dashboard (Resend, Postmark or Brevo) | no bounces or rate-limit errors |

Set up, once, outside the code (audit 8.3): an uptime check on the site address that texts or emails you when it fails (UptimeRobot,
Better Stack or similar, free tiers exist), and a billing alert on the Gemini key. Both are in your accounts, not in this repository.

## 2. The switches (fastest first)

| To stop | Do this | Takes effect | Undo |
|---|---|---|---|
| All AI at once (a runaway bill, a leaked key, a bad answer problem) | Supabase > Edge Functions > gemini-proxy > Secrets: set `AI_ENABLED` to `false` | seconds, no deploy | set it to `true` or delete it |
| One broken AI model (Google retired it; Insights shows a red "problem with its model" line) | same place: set `GEMINI_MODEL` to the replacement model name (and optionally `GEMINI_FALLBACK_MODEL`) | seconds, no deploy | delete the secret to use the built-in name |
| New accounts being made (a spam wave) | Supabase > Authentication > Sign In / Providers: turn off "Allow new users to sign up" | seconds | turn it back on |
| One kind of throw-away email | `select public.admin_block_email_domain('example-spam.com', 'wave on 2026-..');` (as an admin, SQL editor or the API) | immediately | `select public.admin_unblock_email_domain('example-spam.com');` |
| One person's sharing | Insights > Reports > "Pause their sharing" (or `admin_resolve_report`) | immediately | set their `sharing_paused` back in the Profiles table |
| One person's account | Supabase > Authentication > Users > the person > Ban user | immediately | unban |
| The daily account-deletion run | `select cron.unschedule('run-scheduled-deletions');` | next 00:00 UTC | re-run migration 029's `cron.schedule` line |
| Any speed limit that is wrongly refusing people | Insights > Rate limits > change, switch off or reset it | immediately | change it back (every change is logged) |
| Locked out of the admin screens because of the second step (a lost phone) | In the Supabase SQL editor: `update public.app_settings set value = 'off' where key = 'admin_requires_second_factor';` then sign in with the password, and set the authenticator up again from Insights. The change is logged. | immediately | turn it on again from Insights (it needs a session that has given a code) |
| A bad app deploy | Netlify > Deploys > pick the previous deploy > Publish deploy | under a minute | publish the newer one again |
| A bad migration | each migration's header has its UNDO steps; run them on the beta stage first to be sure, then on production | minutes | none needed |

## 3. Things that go wrong, and the fix

- **People cannot sign up or reset a password, or say they got no email.** The built-in Supabase sender only reaches your own team and is
  rate-limited (audit 6.1). Until a custom sender (SPF, DKIM and DMARC set up) is in place, invite people one at a time and create their
  accounts from the dashboard (Authentication > Add user; the user metadata must say `{"age_confirmed": true, "legal_version": "<current>"}`,
  see supabase/RELEASING.md). Check Authentication > Logs for "rate limit" or "over_email_send_rate_limit".
- **The whole app is down with a Supabase message.** On the free plan the project pauses after about a week without use (audit 2.1): Supabase
  dashboard > the project > Restore. Go to the paid plan before launch so this cannot happen.
- **Photos do not appear, "too many connections".** The photo service has a small connection pool (audit 5.8). The app retries and gives up
  gracefully; heavy pages recover on reload. If it is constant, the pool or the plan needs to grow (Supabase > Settings > Database).
- **Every AI feature says the model is not available.** Set `GEMINI_MODEL` (section 2). No deploy needed.
- **Everything is slow after a busy day.** Supabase > Reports > Database: look at CPU and connections. The scale test
  (supabase/tests/SCALE_RESULTS.md) says the database itself handles about 5,000 people and 100,000 entries; beyond the free or small
  plan's limits the fix is a bigger plan, not code.
- **Someone says another person can see their entries.** Treat it as a possible security incident: see BREACH_RESPONSE_PLAN.md,
  then look at the person's shares and blocks in the Table editor (read only) and the "What admins did" list.
- **A person asks to delete their data or get a copy.** Section 5 below; the public instructions are on delete-account.html.
- **A bill or quota warning from Netlify** (bandwidth, build minutes): Netlify > Usage. The site serves only app files (a test fails if a
  working file would be reachable); photos come from Supabase, not Netlify.

## 4. First deploy: the order (see also supabase/RELEASING.md)

1. `python3 scripts/release_status.py`: every migration it lists as "beta passed, not on production" is about to go live. Today that is 038 to 044.
2. Take a manual database dump first if on a paid plan (audit 4.1; there are no backups on the free plan).
3. Apply the migrations to production in numeric order (Claude does this on your word: each has a proof file that the guard checks).
4. Deploy BOTH Edge Function files for `run-scheduled-deletions` (index.ts and core.mjs) and BOTH for `gemini-proxy` (index.ts and core.mjs), JWT verification on.
5. Add the entry to RELEASE_NOTES.md (template in supabase/RELEASING.md; the eleventh release entry is a worked example), then push (`git push origin multiuser-edition`).
6. Smoke test as a real person: sign up (both boxes), log a meal with a photo, share it with a second account, accept it, delete the meal,
   open Insights as admin. Then `node scripts/screen-sweep.mjs` against the live address is optional (it needs a demo server: use beta).
7. Compare structures: run supabase/ci/structure_fingerprint.sql on beta and production and `python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit --ignore-hackathon --ignore-kg`:
   they should now be identical apart from the platform helper `rls_auto_enable` (and any migration still waiting for production).

## 5. A person asks about their data

- **Delete everything:** they can do it in the app (Profile > Delete My Account), or write to you from their account address. Either way
  it is a 30-day countdown, cancelled by signing in and choosing "Cancel Deletion & Resume"; the daily run erases the account after 30 days.
  To do it on request by hand: set `deletion_requested_at` on their profile to 31 days ago and let the next 00:00 UTC run erase it, or run
  "Process Due Deletions" on the Insights page.
- **A copy of their data:** they can use Export my journal (entries and profile; photo files are not included). A fuller copy (trips,
  want-to-try items, place notes, photos) is a manual job today (audit 3.7); the redesign is waiting for your decisions.
- **Correct something:** they can edit it in the app.
- Reply within the times the policy promises (privacy page: 30 days). Keep a note of the request and the reply (a private file or spreadsheet).

## 6. After any incident

Write three lines in a private log: what happened, how it was found, what was changed. If people's data was exposed, follow
BREACH_RESPONSE_PLAN.md; the clocks in it start when you learn of it, not when you finish investigating.
