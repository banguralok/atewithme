# 8w/me

A food-journaling app, free for everyone: capture meals as memories — the dish, the place, who was there, why it mattered — then browse, share, rank, and reflect on everything logged over time.

8w/me stands for **Ate With Me**. It is open to the general public, it costs nothing, and it will stay that way — there is no paid tier, no subscription and no advertising. The planned domain is **atewithme**.

## What this actually is

- **The web app** — plain HTML/CSS/vanilla JS, deliberately no build step, no framework, no bundler. Every page is a real `.html` file; every script is a plain `<script>` tag.
- **The backend** — [Supabase](https://supabase.com) (Postgres, Auth, Storage, and two Edge Functions: one for the AI calls, one for the daily account-erasure job). Privacy is enforced at the database layer with Row Level Security, not just in app code — an entry is visible only to its owner, or to someone it's been explicitly shared with.
- **The native mobile app** — an in-progress Android build (iOS to follow), wrapping this exact same web app in a native shell via [Capacitor](https://capacitorjs.com) rather than a separate rewrite. See [Mobile app](#mobile-app) below.

For what the app can actually do today, see **[FEATURES.md](FEATURES.md)**. For what shipped when, what's on hold, and what's proposed but not built, see **[ROADMAP.md](ROADMAP.md)**. For the why behind the what, see **[VISION.md](VISION.md)**.

## Status

*As of 2026-10-23.* Deployed to Netlify from the `multiuser-edition` branch (the eleventh release went live on 2026-10-22; see `RELEASE_NOTES.md`). Sign-up is open to anyone aged 18 or older, but **the launch is not announced yet**: the sign-up and password-reset emails still use Supabase's built-in test sender, which delivers only to the owner's own team, so a stranger who signs up or forgets a password is locked out (audit item 6.1). The domain `atewithme.com` is registered and its DNS is on Cloudflare; connecting it to the site and setting up the email sender are in progress. The Privacy Policy, Terms, Contact, Help, account-deletion and accessibility pages are live; a lawyer has not read them yet. It is not on the App Store or Play Store; see `APP_STORE_LAUNCH_GUIDE.md` for the steps and where each stands, and `LAUNCH_READINESS_AUDIT.md` for everything still open.

The original single-user, `localStorage`-only version is preserved on the `main` branch as a fallback; everything above describes `multiuser-edition`, which is where all current work happens.

## Running it locally

No build step, no `npm install` needed for the website itself — it's just static files.

```bash
python3 scripts/dev-server.py            # the real app, talking to Supabase
python3 scripts/dev-server.py 5174 --demo  # seeded demo data, no network — see dev/seed.js
```

### The demo (kept on purpose — for showing people)

`--demo` is also how 8w/me is shown to people for feedback: about 1,200 invented meals over three years, five households, shared meals between three of them, and a food graph with something to see. Nothing in it touches the real database, and it stays in the repo permanently — don't strip it before a deploy (the shipped pages never reference it; the dev server injects it on the way out, see the top of `scripts/dev-server.py`).

**On another laptop.** The demo is just files in this repo, so a second machine needs nothing but Python 3 (already on a Mac; if it offers to install developer tools, say yes) and Git — no Supabase account, no keys, no `npm install`:

```bash
git clone -b multiuser-edition https://github.com/banguralok/atewithme.git
cd atewithme
python3 scripts/dev-server.py 5174 --demo
# then open http://localhost:5174
```

`multiuser-edition` is the branch where current work happens (`main` still holds the original single-user version, which has no demo). The demo is always the state of whatever you cloned, so `git pull` on that laptop brings it up to date. If the repository is private, the clone will ask that laptop to sign in to GitHub first.

- Open `http://localhost:5174` and the feed opens in its "pitch" state: **"6 new connections in your graph"**. Tap through to Stats for the graph.
- Edits you make persist per browser tab. The **reset the demo** link in the bar at the bottom (or `__demoReset()` in the console) puts everything back — data, and the graph's "last looked" memory — so the next person sees it fresh.
- Everything recent is in it, so it can be shown as it now is: reactions already given on the host's meals (❤️ 1 😋 1 chips on the feed, a **Reactions** strip on the entry) and one-tap reactions on the meals shared with them; a bell with two unread notifications (a reaction, and a meal shared with them), a read one still in the list, and an **Archive** of older ones; the graph's zoom, levels and replay; the paged entries list; and Insights → "Is Share being used?", whose numbers move as you tap Share, close the share menu or react.
- What the demo cannot show: it has no database, so the *database* parts — the rules about who may react or see what, and the triggers that write a notification when someone reacts or shares — are not exercised. Those notifications are seeded, not produced, and smart fill is a stub (it returns nothing, so a long sentence in the dish box ends at "name the dish" rather than being split).
- `?demo=out` starts signed out (landing page, sign-in). Signing out in the demo really signs you out (sign back in with anything typed); `?demo=in` returns to the signed-in start; `?demo=idle` turns off the demo's "never idle-sign-out" shortcut so the real 15-minute behaviour can be tested.

You'll need your own Supabase project's URL and anon key filled into `js/supabase-config.js`, and the migrations in `supabase/` run in order (see the table in `ROADMAP.md` for which ones already have been, for the project this was built against).

## Mobile app

The `android/` directory (Capacitor-generated) wraps the same web app as a real native Android project — no separate codebase, no rewrite. It needs Node for the wrapper tooling only, not for the website:

```bash
npm install
npx cap sync android
npx cap run android          # requires Android Studio + SDK installed, and a connected device/emulator
```

`capacitor.config.json` controls where the app loads its content from. During development this pointed at a local dev server via live-reload; the deployed app points `server.url` at the real Netlify site instead (currently `https://atewithme.netlify.app`), so it works standalone without a laptop in the loop. That address is copied *into* the app when it is built (`npx cap sync android`), so changing it means rebuilding and reinstalling — an app installed with an old address keeps it. iOS support (`ios/`) follows the same pattern once Android reaches a shareable state — see `ROADMAP.md`'s "In progress" section for exactly where this stands.

## Project layout

```
*.html, js/*.js       the web app (no build step — edit and reload)
entry.html + js/capture.js   the one-screen capture editor (replaces the old nine step pages,
                      which now just forward there, as do smart-entry.html and quick-log.html)
css/style.css         the whole design system: cascade layers, light-dark() colour tokens
supabase/             schema.sql + numbered migrations, run by hand in the Supabase SQL editor
supabase/functions/   two Edge Functions: gemini-proxy (the AI calls) and run-scheduled-deletions (daily account erasure); each is core.mjs (the logic, tested in Node) plus a thin index.ts
dev/                  seeded demo-data harness (see "The demo" above): injected by the dev server, never loaded by the shipped pages
scripts/dev-server.py the local dev server (plain Python, no dependencies)
scripts/              also the release tools: release_status.py, record_beta_pass.py, record_prod_apply.py, compare_structure.py, api-probe.mjs (see supabase/RELEASING.md)
tests/                unit tests (node --test tests/*.test.mjs) and tests/e2e (real-Chrome flows on the demo build)
supabase/tests/       the database test kit (harness.sql); it runs on the beta stage only, never on production
supabase/ops/         runbook, breach response plan, data map and access/backup policy
.githooks/            the pre-push gate: no push to a deploy branch unless every migration is already on production
android/              Capacitor-generated native Android project
www/                  placeholder web root for the native build (the real content loads from a URL, see above)
```

## Documentation

- **[FEATURES.md](FEATURES.md)** — what the app can do, and how each part works, page by page. Nothing in it is aspirational; if a mockup or pitch deck shows something not in here, it doesn't exist yet.
- **[ROADMAP.md](ROADMAP.md)** — what shipped in which batch, what's on hold and why, what's proposed but not planned, and the running list of database migrations and whether each has actually been run.
- **[VISION.md](VISION.md)** — the product's reason for existing, short enough to actually re-read.
- **[RELEASE_NOTES.md](RELEASE_NOTES.md)** — one entry for every deploy, written for the people who use the app. Public on purpose.
- **[LAUNCH_READINESS_AUDIT.md](LAUNCH_READINESS_AUDIT.md)** — the launch-readiness review: every finding, what is fixed and live, what is not, and the dated fix log (section 18). A snapshot of a living document; never edit it directly. Not served on the website.
- **[APP_STORE_LAUNCH_GUIDE.md](APP_STORE_LAUNCH_GUIDE.md)** — how to get 8w/me onto Google Play and the App Store, in plain English, with where each step stands.
- **[CLAUDE.md](CLAUDE.md)** — the working rules for this repository, including the release rule (branch, beta stage, tests, production).
- **[supabase/RELEASING.md](supabase/RELEASING.md)** and **[supabase/ENVIRONMENTS.md](supabase/ENVIRONMENTS.md)** — how a database or app change reaches production, and what the two Supabase projects (production and the beta stage) are.
- **[supabase/SCHEMA_CURRENT.md](supabase/SCHEMA_CURRENT.md)** — the data model as it is today, and **[supabase/ops/](supabase/ops/)** — runbook, breach plan, data map and access policy.
