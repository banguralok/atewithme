# Runbook: launch day and when something breaks

Written 2026-10-22 (audit items 8.3 and 11.10). It says what to look at, what to switch off, and how to go back. Where something needs
an account only you hold, it says so. Nothing here needs code except where it says "deploy".

## 1. Where to look (two minutes, every morning of the first two weeks)

| Question | Where | Healthy looks like |
|---|---|---|
| Is the site up? | open https://atewithme.com (sign in, open Entries); and the uptime monitor of section 7 | the page loads, your entries show; the monitor shows both checks green |
| Did anything go wrong overnight? | your admin mailbox (admin.atewithme@gmail.com): e-mails with the subject "8w/me alert: ..." (section 7) | none, or you know the cause |
| Did last night's account clean-up run? | app > Insights > "Pending account deletions" | "Last automatic run: ... Nothing was due" or "N of N erased", under 26 hours old |
| Anything that looks like abuse? | Insights > "Signs of abuse" | "Nothing looks wrong right now" |
| What did admins change? | Insights > "What admins did" | only things you did |
| Reports from people? | Insights > "Reports" | none waiting, or you have dealt with them |
| Is the database healthy? | Supabase dashboard > Reports, and > Advisors | no red items; connections well under the limit |
| Is AI working and affordable? | Google AI Studio / Cloud billing for the Gemini key | spend inside the budget alert you set |
| Did sign-up emails go out? | Supabase > Authentication > Logs; your sender's dashboard (Resend, Postmark or Brevo) | no bounces or rate-limit errors |

Set up, once, outside the code (audit 8.3): the uptime monitor (section 7 has the steps) and a billing alert on the Gemini key. Both are in
your accounts, not in this repository.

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
| The alert e-mails (too many, or wrong) | Supabase > Edge Functions > notify-admin > Secrets: delete `RESEND_API_KEY` (alerts then wait in the queue and nothing is sent); to stop collecting them too: `select cron.unschedule(jobname) from cron.job where jobname like 'admin-alert-%';` | the next minute | add the secret back; re-run the `cron.schedule` lines at the end of migration 068 |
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
7. Compare structures: run supabase/ci/structure_fingerprint.sql on beta and production and `python3 scripts/compare_structure.py beta.json prod.json`:
   they should now be identical apart from the platform helper `rls_auto_enable`.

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

## 7. Alerts to your mailbox, and the uptime monitor (audit item 15, added 2026-12-13)

**What reaches the admin mailbox (admin.atewithme@gmail.com) by itself** (all from `alerts@atewithme.com`, subject starts "8w/me alert:", plain text, never a name or an address):
- **New sign-ups.** "N new accounts since the last sign-up alert; accounts in all: T." Looked at every five minutes, one minute behind. The first goes out at once; after that at most one every two hours, which counts everyone who signed up meanwhile. An account is counted when someone signs up, before they confirm their e-mail. Admin accounts are not counted.
- **Errors people hit.** Each alert lists up to ten errors the app reported (page, file and line, the blanked message, how many times) and says how many more are waiting. The first goes out at once, then at most one every two hours; the same error is mailed again only after 24 hours and ten more times. Text between double quotes in an error message is blanked, but a stray word can still get through: treat the e-mail as private.
- **Server problems.** A scheduled job that failed, a daily job that reported failure, a push the app gave up on, or a call from the database to a function that failed or timed out; at most one such e-mail every 30 minutes. (A problem inside a function the app calls itself, such as gemini-proxy or place-lookup, is not covered: read its logs in Supabase. The mail function's own "not sent" answer is not alerted either, because a broken mailbox cannot be reported by mail: see the next line.)
- **Never more than ten e-mails a day.** The database counts them; sign-up and error alerts may use only the first seven, so the last three are always free for server problems. If something is wrong and the cap is hit, look in the tables instead: `select * from public.admin_alerts order by id desc limit 20;` and `select * from public.client_error_log order by last_seen desc limit 20;`. Alerts older than three days are not sent, and a failed send is tried four times, then left.
- **If the e-mails stop:** `select * from public.admin_alerts where sent_at is null order by id;` shows what is waiting and `last_error` says why (for example "the mail service answered 403": the key is wrong). `select jobname, active from cron.job where jobname like 'admin-alert-%';` must show five active jobs.

**The uptime monitor (you do this once; about ten minutes; free).** It checks from outside, so it still tells you when everything of ours is down.
1. Go to uptimerobot.com and create a free account. (The menu names below are from memory and may differ a little. Before relying on the free plan, read its Terms: sources disagree on whether the free plan may be used for a business project. If it is not allowed, Better Stack's free uptime plan does the same job: 10 monitors, 3-minute checks, e-mail alerts.)
2. Add the alert contact first: My Settings > Alert Contacts > Add Alert Contact > type E-mail > admin.atewithme@gmail.com. UptimeRobot sends a confirmation message there; open it and confirm.
3. Dashboard > **+ New monitor**, first monitor:
   - Monitor type **Keyword** (it reads the page, so a blank or error page that still says "200 OK" is caught).
   - Friendly name `8w/me website`; URL `https://atewithme.com/help`. (Not the home page: a check that starts in a country we are not offered in is shown the "not available" page there, but `/help` stays open to every country, so a check from anywhere cannot raise a false alarm. It is served by the same deploy as the home page.)
   - Keyword `8w/me`, alert when the keyword **does not exist**.
   - Monitoring interval **5 minutes**; tick the alert contact from step 2; save.
4. **+ New monitor**, second monitor (is Supabase answering):
   - Type **HTTP(s)**; friendly name `8w/me sign-in service`.
   - URL `https://gbuuolhtsfzsaldsprfl.supabase.co/auth/v1/health?apikey=sb_publishable_8Q3wepYXXRAAsjPaF07i3Q_BuXZ2jjd` (that is the site's public key, the same one that is in js/supabase-config.js; checked on 2026-12-13: it answers 200 with a short JSON).
   - Interval 5 minutes; same alert contact; save.
5. Check: both monitors show "Up". To see an alert work end to end, add a throw-away **HTTP(s)** monitor for `https://atewithme.com/no-such-page`, with the same alert contact: it should turn DOWN (a 404) and e-mail you within about ten minutes. Delete it afterwards.
6. What it cannot see: a problem that only affects some pages or only signed-in people (the e-mail alerts above and the Insights page cover those).
7. **If you get "DOWN":** open https://atewithme.com yourself. If it loads, wait for the next check (a single failed check is often a blip). If it stays down, section 3 of this runbook, then Netlify > Deploys (publish the previous deploy) and the Supabase status page.
