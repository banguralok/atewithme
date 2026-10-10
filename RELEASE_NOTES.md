# Release notes — 8w/me

Newest first. One entry for every deploy to https://atewithme.netlify.app (the Android app loads the same site, so it updates at the same moment). These are written for the people who use 8w/me; the technical record is in `ROADMAP.md`, and the older releases (v1.0 to v2.10) are in its version-history section. Entries are named by date.

---

## 2026-10-10 — Your whole journal loads, however big it grows

### What changed for you
- **Nothing you will notice today, and that is the point.** The app used to ask for your journal in one go, and the server quietly stops at 1,000 entries without saying so. Anyone past 1,000 would have seen a journal with the rest missing: no error, just gaps. The app now fetches your journal in pages of 500 until it has all of it. Nobody is near 1,000 yet; this is groundwork for the launch.
- The same fix covers three smaller lists that must be complete to be right: the check for a dish you or others already logged, the list of everything you have shared out, and the list of entries shared with you.
- Nothing about who can see what has changed. Entries still show newest edit first.
- If a load fails, the app behaves as it always did (an empty list and a note in the console); it now also retries a failed page once before giving up.

### Under the hood
- Limit: 20,000 entries per person. Past that the app keeps the first 20,000 and logs a warning, instead of loading without end.
- Not in this release: photos still load as before. Loading fewer photos in lists and remembering the journal briefly between pages is the next release.

### Database
- No database change.

### Known gaps, not changed in this release
- The journal is still downloaded in full on each page (now in pages). Making that lighter is the next release.
- Still to come from the scaling plan: loading fewer photos in lists, limits on AI requests, and sign-up email setup.

### How it was checked
- 21 new app tests (30 in all) that run the real loader against a fake server with the same 1,000-row limit: journals of 0, 1, 499, 500, 501, 999, 1,000, 1,001 and 2,500 entries come back complete with nothing doubled, edits made mid-load are neither skipped nor repeated, and a failed page is retried. 15 of them fail on the old loader.
- In the demo app, a journal of 1,361 entries showed 1,000 before and shows 1,361 now.
- On the test copy of the real database, a journal of 1,501 entries showed 1,000 with the old loader and shows 1,501 with the new one.
- A syntax check of all 51 scripts and the release guard's own tests.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). There is no database change to undo.

---

## 2026-10-10 — The pause and delete screens now say what really happens

### What changed for you
- **Pausing or deleting your account: clearer wording.** The profile page, the pause confirmation, and the paused and pending-deletion screens now say what actually happens: nobody can find you to share with, and **entries you've already shared stay with the people you shared them with.** Before, these screens said shared entries would be hidden, which was not true.
- What happens on deletion has not changed: you have 30 days to change your mind; after that, entries nobody else ever saw are erased, and entries you had shared become the other person's own.
- Nothing about who can see what has changed.

### Under the hood
- **Journals stay fast as more people join.** The database now finds your entries by index instead of reading everyone's. In a test with 12,000 entries the database work for loading a journal dropped from 13 ms to 0.25 ms. No change to who can see what.
- **A safer way to ship.** There is now a separate test copy of the database (with the personal details masked), automated tests that run on every change, and a rule that a database change must pass there before it touches the live database.
- The pause and delete wording has its own test that fails if the old promise ever returns.

### Database
- **Migration 023** (applied to the live database on 2026-10-09, before this code went out): 16 indexes, faster access rules, and one small helper function. Additive; the undo steps are in the migration file.

### Known gaps, not changed in this release
- The database does not block a **new** share to a paused account. The share picker already hides paused people, so this is low severity.
- Still to come from the scaling plan: loading fewer photos in lists, paging past 1,000 entries, limits on AI requests, and sign-up email setup.

### How it was checked
- 59 database access checks on the test copy (all pass; 1 known gap listed above), 9 app tests, a syntax check of all 51 scripts, and a look at every changed screen in the demo app.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). The database change is additive and does not need undoing for that.

---

## 2026-10-09 — Reactions, notifications that stay, a graph you can zoom *(backfilled from the roadmap)*

### What's new
- **Reactions.** On an entry someone shared with you, one tap sends ❤️ Loved it, 😋 Looks delicious or 🤤 Want to try, on the entry's page and straight from your feed. The person who wrote the entry is notified ("❤️ Priya loved your Tsukemen"). Only they and you can see your reaction.
- **You're told when something is shared with you.** A notification ("👥 Priya shared Butter Chicken with you") appears even if a text or WhatsApp message gets overlooked.
- **Notifications stay.** The last 30 days are kept, read or unread (read ones are dimmed, with **Mark as unread**); older ones move to a collapsed Archive. Before, a notification disappeared once opened.
- **Share cards carry a link** to the site, and the app now counts how often Share is tapped (what you share is never recorded).
- **The food graph zooms:** + and − buttons, trackpad pinch or Ctrl/⌘ + scroll, drag to pan, a Fit button, two-finger pinch on phones.
- **Replay works for a young journal** (it steps by week or day instead of waiting for three months of history), and there are **more levels** after Galaxy: Galaxy Cluster (200), Supercluster (400), Universe (800).
- **The entries list is paged** (20 per page) with a "Top" button.

### Fixed
- **A long sentence saved as a dish name** no longer overlaps the share card: the card lays out around the title, and there is a new optional "What made it so good?" field so the feeling and the dish are kept apart. A finished entry can't keep a sentence as its dish name.
- **The Android app's web address was stale** (it pointed at a site that no longer exists). The new build points at the live site; anyone who installed an earlier build needs to reinstall.

### Database
- Migrations 021 (reactions) and 022 (share notifications), applied before the code.

### Known
- Two-finger pinch on a real phone and node-dragging while zoomed have not been tried on a device; please try them.

---
