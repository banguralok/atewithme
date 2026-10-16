# 8w/me — Launch Readiness Audit

Oct 16, 2026 · @Alok

> **This file is a snapshot of a living Claude Docs artifact, not the source of truth.**
> The working copy — the one that gets edited as fixes land — is at
> https://claude.ai/code/artifact/319807cc-2328-4016-9a92-2f0f08f01c46. This file is a
> plain-text export of it, committed to the repo so the findings and the fix history
> survive outside that one link and travel with the code they describe. **Never edit this
> file directly** — edit the artifact, then re-export over this file, so the two never
> drift apart. This is an internal working document, not something for the public site:
> it names real, some still-open, security and privacy gaps. Blocked from the live site
> the same way `ROADMAP.md` is (see `_redirects`) — never remove that block.
>
> Sections 1–16 are the findings, ranked by severity; section 17 cross-checks an earlier
> planning doc; **section 18 is the running fix log — read that first for "what's actually
> been done"** rather than trusting a severity marker in 1–16 alone, since a fixed item's
> own entry is updated in place but the summary table at the top of "Start here" is only
> refreshed by hand from time to time.

## Start here

**8w/me is not ready to open sign-up to the public today.** The way it protects each person's data is strong, but sign-up email, legal pages, abuse controls and a few quick code holes are still open. Sixteen items below must be fixed first. **Updated 2026-10-16: three are already done** (items 1, 3, 4) **and a fourth is proven on beta, awaiting your go-ahead to apply to production** (item 2) — see section 18 for the full, dated log of every fix. Of what remains, most take hours, not days; two (items 7 and 16) take under an hour.

**How I checked.** I read the code, all 26 database migrations and your plans; ran read-only queries on both Supabase projects (live and beta stage); fetched the live site's files and headers; and looked at the landing page at phone size. I did not log in to the app, and I cannot see dashboard settings (email sender, rate limits, redirect list) from here. Anything I could not confirm is marked **(check)**.

**What is already solid.** Every one of the 14 database tables has row-level security, signed-out visitors are locked out, entries stay private unless shared, the AI helper has a size cap, a request allow-list, a 5-a-day limit per person and an off switch, and the migrations come with tests and release guards.

### How to read the tables

- **Severity:** Critical = can leak data, break the law or block launch. High = likely to hurt in the first weeks. Medium = real but survivable. Low = polish.
- **Effort:** XS = under 1 hour. S = a few hours. M = 1 to 2 days. L = 3 days or more, or waiting on someone outside.
- **Owner:** You = dashboard, money, decisions, sign-offs. Claude = code and database work, built on the beta stage, tested, then moved to production. Both = needs each of us. Lawyer = needs a qualified person to approve.
- **Order:** inside every table, most severe first; where severity ties, the quickest fix first. Each explanation is two lines or less.

### The 16 fixes before opening sign-up

| # | Fix first, and why in plain words | Severity | Effort | Owner | See |
| --- | --- | --- | --- | --- | --- |
| 1 | **Fix the attribute-injection hole in shared text.** A dish name, caption or place name with a quote mark in it can break out of an attribute and add live, working markup to the page — and dish names are exactly what gets shared between people. Demonstrated safely, never run against the live site. **✅ Fixed 2026-10-16** — see 18.2. | ✅ Fixed | M | Claude | 16.1 |
| 2 | **Close the invite-acceptance hole.** Two plain API calls currently let any signed-in stranger grant themselves a permanent, real share to one specific entry belonging to anyone else, with nothing for the victim to click and nothing to notice. Confirmed on the beta database, then rolled back. **⚠️ Fixed and proven on beta 2026-10-16, awaiting go-ahead to apply to production** — see 18.3. | ⚠️ On beta | S | Claude | 16.2 |
| 3 | **Close the sign-in link hole.** A crafted link can send a logged-in person to a hostile site or run a script as 8w/me and steal their session. One small code change stops it. **✅ Fixed 2026-10-16** — see 18.1. | ✅ Fixed | XS | Claude | 7.1 |
| 4 | **Stop publishing your internal files.** Your roadmap (a list of known gaps), feature notes and two old source archives can be downloaded by anyone at atewithme.netlify.app. **✅ Fixed 2026-10-16, committed, not yet pushed live** — see 18.4. | ✅ Fixed | XS | Claude | 7.2 |
| 5 | **Set up a real sign-up email sender.** Today only addresses on your Supabase team receive sign-up and password-reset emails, so a stranger is locked out. This is your own recorded launch blocker. | Critical | M | You | 6.1 |
| 6 | **Publish a privacy policy, terms and a contact page, and ask for consent at sign-up.** None exists, yet you store addresses, birthdays, children's names and photos, and send text and photos to Google. | Critical | M | You + Lawyer | 3.1, 10.1 |
| 7 | **Get backups.** The free plan has none; one bad change or a paused project could erase every journal permanently. Pro is about 25 US dollars a month. | Critical | XS | You | 4.1 |
| 8 | **Put a budget alert and a quota cap on the Gemini key.** One person with a script, or many fake accounts, could run up the AI bill. Also check Google's terms for the free tier. | High | XS | You | 5.1 |
| 9 | **Add bot protection to sign-up.** Nothing stops a script from creating thousands of accounts, each with its own 5 free AI calls a day. | High | S | Both | 9.1 |
| 10 | **Add Report, Block and Mute for shared entries.** Anyone can share an entry to anyone else, and the receiver cannot decline, hide the sender or report it. | High | M | Claude | 6.3 |
| 11 | **Limit what one account can upload or store.** The photo storage has no file-size or file-type rule and no per-person cap, so one script can fill the free storage. | High | S | Claude | 5.3, 5.4 |
| 12 | **Make account deletion automatic.** You promise deletion after 30 days, but today an admin must press a button by hand and no scheduler exists. | High | S | Claude | 4.2 |
| 13 | **Split your admin login from your personal login and add a second factor.** One account is both your journal and the power to delete anyone's account, with no second factor. | High | M | Both | 12 |
| 14 | **Add browser security headers and pin the outside scripts.** The site sends none of the standard protections and loads its main library from a CDN without a fingerprint check. | High | S | Claude | 7.3, 7.4 |
| 15 | **Add an uptime alert, an error alert and a launch-day runbook.** Right now you would hear about an outage from a user. | High | S | Both | 8.3 |
| 16 | **Dashboard clean-up.** Set password minimum to 10, delete the dead redirect link, remove the stub function, and turn on leaked-password protection (needs Pro). | Medium | XS | You | 7.9, 8.6 |

**Where things stand (updated 2026-10-16).** Items 1, 3 and 4 are fixed (1 and the attribute-injection fix behind item 1 are committed, not yet pushed; 3 is live on atewithme.netlify.app; 4 is committed, not yet pushed). Item 2 is fixed and proven on beta — applying it to production needs your go-ahead. Items 5 through 16 are still open, and three more real issues turned up beyond this original list along the way (16.1–16.3 and the new-owner notification gap under 4.8/18.10) — see sections 16 and 18. If launch cannot wait, open to a small invited group (team addresses only) and keep public sign-up closed until item 5 (the sign-up email) is done at minimum.

## 1. UI design

**The public pages look good on a phone, but the screens are missing the legal and help links stores expect, and accessibility has not been checked.** I saw only the public landing page (clean, no sideways scrolling at phone width); the signed-in screens need a login, so they are listed as untested.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 1.1 | **Landing-page promises do not match how the app behaves.** It says "Delete your account any time" and "Private by default". Deletion actually waits 30 days and shared entries stay with the people they were shared with. **✅ Fixed (Fix #18.5).** The two lines that overclaimed immediate deletion now say what actually happens, framed as a benefit rather than a caveat: "Delete any time — 30 days to change your mind." Putting the real behavior only in the Terms a person agrees to at sign-up would have been technically accurate but not true in the impression it gives — the kind of gap dark-pattern guidance (India's CCPA, the FTC's "net impression" standard) treats as deceptive even with a footnote, so the headline itself was fixed instead. "Private by default" was left untouched — it describes the default unshared state, which this does not contradict. | High | XS | You + Claude |
| 1.2 | **No footer links.** The footer is one line ("Made with love..."); there is no Privacy, Terms, Contact or Help link. Both app stores and most laws expect these on every page. | High | XS | Claude |
| 1.3 | **Signed-in screens not reviewed.** I could not log in, so about 27 pages were not checked at phone, tablet and desktop width. A screenshot pass on beta would find overlaps, cut-off text and empty states. | Medium | M | Both |
| 1.4 | **Accessibility not audited.** Only 3 pages have image descriptions in their markup (script-drawn images unchecked); I found no form labels in the login page's markup (they may be placeholders or hidden labels, check). Screen-reader users may not be able to sign up. | Medium | M | Claude |
| 1.5 | **A photo whose file is missing shows an empty box** on the entry page instead of a friendly message or retry. | Medium | S | Claude |
| 1.6 | **Small tap targets.** Four buttons or links on the landing page are smaller than the 44-pixel guideline for thumbs, and one of two landing images has no description. **✅ Fixed (Fix #18.7), with one correction.** The four undersized controls — the logo link, the theme toggle, "Sign in" and "Get started" — live in the shared header used on every page, so this is fixed site-wide, not just on the landing page. Root cause: a 44px touch-target rule already existed but was silently defeated by three separate, more specific CSS rules (confirmed on a real coarse-pointer emulation, not assumed). Fixed with three small, pointer-scoped overrides; all four now measure 44px on whichever side was short, and desktop/mouse sizing is provably unchanged (checked with touch emulation off). **Correction:** the "missing image description" half was a false positive from a crude check — the second image is a decorative dark-mode logo duplicate, correctly `alt="" aria-hidden="true"` so a screen reader never announces it twice. Already correct; nothing changed there. | Low | XS | Claude |
| 1.7 | **A "Powered by Netlify" badge floats over the bottom-right corner on a phone** and covers content. It appears to come from the hosting plan or a site setting (check). **📍 Confirmed, action needed from you — not something I can fix.** It's a real `<iframe id="nl-badge-frame" title="Powered by Netlify">` injected by Netlify's own edge (`/.netlify/scripts/hud`, carrying `data-account-tier="personal"`), not anything in this repo — zero matches for it anywhere in the source, and the raw server response only grows it after Netlify's CDN adds it. There's no file to edit; it's a Netlify dashboard setting I have no login to change. Netlify's current rule: public sites created on the Free plan on or after 2026-08-19 get it on by default; this site predates that, so it most likely got switched on by Netlify's gradual rollout reaching your project. **Fix (2 minutes):** Netlify project → Project configuration → General → "Powered by Netlify badge" → turn off → Save. Takes effect on the next request, no redeploy needed. **✅ Fixed (Fix #18.8), by you.** You switched the badge off in the Netlify dashboard. Confirmed live: the `nl-badge-frame` iframe and the `/.netlify/scripts/hud` script are both gone from the raw server HTML and from the rendered page — checked directly against atewithme.netlify.app just now. | Low | XS | You |
| 1.8 | **Inconsistent "no photo" look.** My Entries shows a plate emoji; the trip page shows an "Add a photo" tile. Pick one so the app looks consistent. **✅ Fixed (Fix #18.9), expanded at your direction.** One rule, applied everywhere: composing or editing an entry says "Add Photo"; looking at an entry anywhere it's only being displayed — My Entries, the trip page, the entry's own story page, Ranking, On This Day — says "No Photo". No cuisine-guessed or fallback emoji anywhere any more; one shared camera icon everywhere instead. The trip page's old shortcut-into-editing tile is gone, replaced by the exact same treatment every other list uses. One real layout bug found and fixed before shipping: the story-page hero's first version collided with the title overlay underneath it — caught visually, fixed by moving the label into the overlay's own badge row instead of fighting it for space. Verified live across all five surfaces; real photos untouched throughout. | Low | S | You decide, Claude builds |
| 1.9 | **Hero photo cannot be chosen or reordered.** The first photo is always the cover; parked at your request. | Low | M | Claude |
| 1.10 | **Graph pinch-zoom never tried on a real phone.** It works with a mouse in tests only. | Low | S | You |

## 2. Architecture

**The design (a static website talking straight to Supabase, with the privacy rules inside the database) is sound for this size, but production sits on free plans with one maintainer and no hosted test site.** Today's footprint is tiny: 29 people, 82 entries, 13 MB of database and about 2 MB of photos.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 2.1 | **Production runs on free plans.** Free Supabase has no backups, pauses a quiet project after about a week, and has the smallest database connection pool. One bad day takes the app down with no way back. | Critical | XS | You |
| 2.2 | **Admin tools live inside the public app and use your personal login.** If your personal session is hijacked, the attacker also holds admin powers. Details in section 12. | High | M | Both |
| 2.3 | **Account erasure has never been rehearsed.** The erasure function exists only on production (beta has no copy), and no scheduler is installed on either project, so nothing runs it automatically. | High | S | Claude |
| 2.4 | **There is no hosted beta website.** Beta means my laptop's test server pointed at the beta database; the live address is hard-coded in the code. The exact code that ships never runs in a staging copy. | High | M | Claude + You |
| 2.5 | **Thin automated testing.** Database rules have 57 checks, but page scripts are barely tested (a deleted function once slipped through), there is no end-to-end browser test, and the biggest load test was 1,500 entries for one person. | High | L | Claude |
| 2.6 | **Three outside services load while the app runs:** the main library from jsDelivr (any new 2.x release is picked up automatically), Google Fonts, and OpenStreetMap geocoding. If one fails or is compromised, the app breaks or is hijacked. | Medium | S | Claude |
| 2.7 | **A large "special permission" surface in the database.** 17 functions run with elevated rights and can be called by any signed-in user, plus one view that Supabase's own checker flags as an error. Each checks who is calling, by design, but every new one needs review. | Medium | M | Claude |
| 2.8 | **The Android app is a website in a wrapper.** Stores may reject thin wrappers, offline use is almost nil, and a changed web address needs a reinstall. The iOS app is not started and needs a paid developer account. | Medium | L | Both |
| 2.9 | **Server is in Ohio (us-east-2).** If most of your users are in India, every request adds roughly a quarter second, and pages make many requests. Moving regions means a new project and a data move. (check where your users are) | Medium | L | Both |
| 2.10 | **The whole journal is loaded into the browser,** and stats, patterns and the graph are computed there. Fine for hundreds of entries; slow and battery-hungry for heavy users. | Medium | L | Claude |
| 2.11 | **One person runs everything.** One Supabase owner, one admin, one maintainer; if you are unreachable, nobody can fix or recover anything. | Medium | S | You |
| 2.12 | **The safety net can be skipped.** The check that blocks bad code needs GitHub Pro to be enforced on a private repo, and the push guard can be bypassed with a flag. Production access is guarded by a local hook only. | Medium | S | You |

## 3. Privacy policy

**There is no privacy policy, and the app holds more sensitive data than most food apps.** Today's live data: 19 of 29 accounts have a home address, 8 a birthday, 4 a family list (which can include children's names and birthdays), and photos can show people. I am not a lawyer; the laws named here (India's DPDP Act, GDPR, CCPA, COPPA) need a qualified person to confirm which apply.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 3.1 | **No privacy policy exists.** The address returns "not found". Google Play and Apple will not review the app without a public link, and privacy laws require one. | Critical | M | You + Lawyer (Claude drafts) |
| 3.2 | **No consent or notice at sign-up.** There is no "I agree" step, no age check, and nothing is stored about what a person accepted or when. | Critical | S | Claude + You |
| 3.3 | **Children's data has no rules.** Family members (with birthdays) and photos of kids are stored, and nothing says accounts are adults-only. India's law treats under-18 data strictly (parental consent), and the US and EU have their own children's rules. | Critical | M | Lawyer + You |
| 3.4 | **The AI use is not disclosed.** Meal photos, typed text and family names and relationships are sent to Google Gemini. Free-tier content may be used to improve Google products; paid-tier terms differ (check Google's current terms). | High | S | You + Claude |
| 3.5 | **The list of outside companies is not published.** They are Supabase (database, files, sign-in; hosted on AWS in Ohio), Netlify (website; sees visitor IP addresses), Google (Gemini and Fonts), jsDelivr (loads code) and OpenStreetMap (receives exact coordinates when you look up a place). | High | S | Claude drafts, You approve |
| 3.6 | **The policy must say what the app really does.** Deletion is 30 days after the request and run by hand today; shared entries stay with recipients after you pause or delete; the admin sees per-person activity counts (name, entries, days active) but never content; page-view analytics are kept for every user. | High | S | Claude + You |
| 3.7 | **No way to exercise your rights.** No named contact or process for access, correction, deletion or complaints. The export covers entries and profile only, not trips, wishlist, place notes, reactions or photo files (check photos). | High | M | Claude + You |
| 3.8 | **Which laws apply is unconfirmed.** Your roadmap has said since 2026-09-10 that a lawyer must confirm this; the public launch trigger it named has already fired. | High | L | Lawyer |
| 3.9 | **Retention is undefined.** Page-view events are kept forever, backups do not exist, and nobody has decided how long anything is kept. | Medium | S | You decide, Claude builds |
| 3.10 | **More personal data than needed.** Home address and birthdays power small features (home-versus-restaurant detection, birthday suggestions). If you keep them, say why; if not, stop collecting. | Medium | S | You |
| 3.11 | **People who never signed up are stored.** Companion names and family details about non-users sit in entries. The terms should say the user confirms they may share them. | Medium | XS | Lawyer + You |
| 3.12 | **Browser storage is undisclosed.** The app uses browser storage for the sign-in session and theme only (no ad cookies), so no cookie banner is needed, but the policy should say so. | Low | XS | Claude |

## 4. Database design, structure and data model

**The access rules are well built (14 tables, all with row-level security, identical on beta and live), but there is no backup, no automatic deletion, no per-person caps, and little validation of what gets stored.** The tables are small today: entries 144 kB, page-view events 224 kB.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 4.1 | **No backups, and no tested restore.** The free plan keeps none. A bad migration, an accidental delete or a paused project would be permanent. | Critical | XS | You |
| 4.2 | **Account erasure is manual and incomplete.** Nothing runs it on a schedule (no scheduler is installed); an admin must press a button. It removes photo folders only for entries nobody was shared, and stored files have no database link, so a half-finished run leaves orphans. | High | S | Claude |
| 4.3 | **No per-person caps on rows.** Only the size of one event is limited. A signed-in script can insert unlimited events, entries, trips, wishlist items or invites and fill the free 500 MB database. | High | M | Claude |
| 4.4 | **Almost no data validation.** Entries have one value check; rating, status, meal type and cuisine accept any text or number, so a script can store a rating of 9999 and break the stats pages. | Medium | S | Claude |
| 4.5 | **Photos and videos are only a list of file paths inside each entry.** Deleting an entry does not delete its files automatically, and files cannot be counted or capped per person. | Medium | L | Claude |
| 4.6 | **Family members live in a text blob on the profile,** and entries refer to them by loose id lists with no database link. A removed family member leaves dangling references, and a child's data cannot be found or erased cleanly. | Medium | L | Claude |
| 4.7 | **Page-view events grow forever.** They will become the biggest table; nothing prunes or rolls them up (planned trigger: 500,000 rows). | Medium | S | Claude |
| 4.8 | **On deletion, entries shared with someone become that person's.** The first person it was shared with gets the full text, including companion names. This is a decision you already made; the policy and the delete screen must say it plainly. **✅ Fixed (Fix #18.10), plus a gap found while fixing it.** All three screens that mention this now name the first recipient and the full content plainly, instead of a vague "the other person." Also found and fixed along the way: the new owner was never told it happened — the transfer ran silently, so they'd only discover an unfamiliar entry in their own journal by chance. They now get a real in-app notification naming the dish, deployed to both beta and production. Verified the exact database operations in a rolled-back transaction on beta (couldn't drive the real HTTP function itself — no password-based beta login to call it through); the HTTP layer itself is still unverified for the same reason, tracked under 14.1. | Medium | XS | You |
| 4.9 | **There is no single current schema file or diagram.** schema.sql is only the starting point; the real structure is it plus 25 migrations. A lawyer, auditor or new helper cannot see the data model, which also blocks an honest privacy data map. | Low | S | Claude |
| 4.10 | **Recommendations are recomputed on every request** across all entries; slows beyond about 20,000 entries (planned trigger). | Low | M | Claude |

## 5. Limits: storage, AI, bandwidth, upload, download

**You are nowhere near any limit today, but nothing stops one abuser from reaching the storage and AI limits, and download bandwidth will probably be the first honest wall at a few hundred active users.** Allowances below are approximate and from memory; confirm them on supabase.com/pricing before deciding. "Today" figures come from the live project on 2026-10-16.

| Resource | Free plan (approx.) | Today (live) | What happens at the limit | Pro plan (approx.) |
| --- | --- | --- | --- | --- |
| Database size | 500 MB | 13 MB | Writes start failing | 8 GB |
| File storage | 1 GB | 10 files, about 2 MB | Uploads fail | 100 GB |
| Download bandwidth | 5 GB a month | Not measured | Service restricted or billed | 250 GB |
| Monthly active people | 50,000 | 29 accounts | Sign-in blocked | 100,000 |
| Database connections | About 60 (smallest size) | Refusals reproduced on 2026-10-11 | Requests refused (HTTP 429) | Bigger size available |
| Sign-up emails | Tiny hourly cap, team addresses only | Blocker | Emails never arrive | Your own sender, your own limits |
| AI calls | 5 per person per day (your code) | 1 usage row | Friendly "used today's 5" message | You choose |
| Quiet project | Paused after about a week | Live | App offline until restored | Never paused |

**My estimate:** one photo costs about 0.75 MB (original plus small copy), so 1 GB holds roughly 1,300 photos. If a photo-heavy page costs about 1 MB of download, 5 GB is only about 5,000 such page views a month.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 5.1 | **No budget alert or quota cap on the Gemini key.** One script or many fake accounts could run up the AI bill; this has been open since 2026-10-11. Worst case is people times 5 times 30 calls a month (1,000 people means 150,000 calls). | High | XS | You |
| 5.2 | **Free-tier Gemini has low rate limits and different data terms.** Meal photos go to it. Turn on billing for the key and read the paid-tier terms (check). | High | XS | You |
| 5.3 | **The photo storage has no file-size or file-type rule.** Anyone signed in can upload large or odd files straight to storage, bypassing the app's compression, and fill the 1 GB. | High | S | Claude |
| 5.4 | **No per-person storage or row quota.** One account, or 100 scripted accounts, can use everything. | High | M | Claude |
| 5.5 | **Netlify allowance not checked.** The whole repo is served, so bots can pull 900 KB of old archives and a 110 KB roadmap repeatedly. Check your plan's bandwidth and block those files. | Medium | XS | You + Claude |
| 5.6 | **Download bandwidth will likely be the first wall.** Photo links change every hour, so browsers cannot reuse cached images; reusing links and thumbnails helps, Pro raises the cap. | Medium | S | Both |
| 5.7 | **The 5-a-day AI allowance is blunt.** It is shared by every AI feature (one "Ask your journal" chat of six questions uses it up), a slot is taken before Gemini answers and never given back if Gemini fails, and the day resets at midnight UTC (5:30 am in India). | Medium | S | You + Claude |
| 5.8 | **The small connection pool shows under photo-heavy pages.** Storage answered "too many connections" on 2026-10-11; retries hide it for now, and a bigger compute size is the real fix if it persists. | Medium | S | Both |
| 5.9 | **The people directory is silently cut at 1,000.** The share picker and wishlist suggestions load everyone; past 1,000 accounts, people go missing. Search-as-you-type fixes it. | Medium | S | Claude |
| 5.10 | **OpenStreetMap geocoding has usage rules.** The free public service allows about one request a second and light use, and requires crediting OpenStreetMap; a busy launch could be blocked (check current policy). | Medium | S | Claude |
| 5.11 | **Import ("replace everything") deletes first, then loads.** If it fails halfway, the journal is lost. It needs size limits and an undo or pre-backup. | Medium | M | Claude |
| 5.12 | **Export is one big file built in the browser** and covers entries and profile only. A large journal can freeze the tab, and photo files are not included (check). | Low | M | Claude |

## 6. User experience

**A stranger cannot get in today, and once in, has no way to ask for help, decline a share or block someone.** I judged this from code and from the public pages, not from watching real people use the app; five first-time-user sessions would show more than I can.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 6.1 | **Sign-up and password-reset emails cannot reach outsiders.** The built-in sender delivers only to your own team's addresses, and email confirmation looks switched on (the 12 Oct sign-ups confirmed within seconds of clicking a link). A new person is locked out, and so is anyone who forgets a password. | Critical | M | You |
| 6.2 | **No help, contact or feedback path anywhere.** No support link, no "report a problem", no FAQ; the footer is one line. People will leave rather than write to you. | High | S | Claude + You |
| 6.3 | **Receivers cannot decline, hide, block or report.** Anyone can share an entry to anyone in the directory, and a notification arrives with no way to say no. This invites harassment and spam. | High | M | Claude |
| 6.4 | **The 15-minute idle sign-out is short for a phone.** Switching to the camera or messages to find a dinner photo can log someone out and make them retype a password. | Medium | XS | You decide, Claude builds |
| 6.5 | **The AI limit message uses UTC.** "Resets at midnight UTC" means nothing to most people; show their local time and what they can still do. | Medium | XS | Claude |
| 6.6 | **Password-only sign-in.** No Google or Apple sign-in, so more people give up at sign-up. If you ever add another social login on iOS, Apple requires Sign in with Apple too. | Medium | M | Claude + You |
| 6.7 | **Weak offline use.** Only 6 of 30 pages are saved ahead for offline use, and there is no queue for entries logged with no signal, which is common in restaurants. | Medium | L | Claude |
| 6.8 | **Notifications live only inside the app.** No email or push, so the "someone shared with you" loop depends on a person opening the app. Email needs the sender from 6.1. | Medium | L | Claude |
| 6.9 | **Entry creation is spread over many screens** (when, where, who, why, made by, ingredients, loved, photos, plus quick log and smart entry). Whether this is friction is unknown until real people try it. | Medium | M | You |
| 6.10 | **English only.** Fine for launch; a barrier if your audience is not English-first. | Low | L | Claude |

## 7. Security of data and user information

**The database layer protects data well; the weak points are in the browser layer and the hosting setup, and one of them (7.1) is a real hole.** Items 7.1, 7.2, 7.3 and 7.4 are small changes I can build and prove on beta first.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 7.1 | **Sign-in link hole.** The login page sends a signed-in person to whatever the link's "redirect" says, unchecked (js/login.js). A crafted link can send them to a hostile site or run a script as 8w/me and steal their session. Fix: accept only 8w/me's own page names. **✅ Fixed (Fix #18.1).** `js/login.js` now only accepts a plain, same-site page name for the post-sign-in redirect (like `entries.html`); a full web address, a `//host` trick or a `javascript:` link is ignored and the person goes to their journal instead. Verified against 11 attack-shaped inputs (all blocked) and 4 normal ones (all allowed), then loaded the real sign-in page with an attack link with no errors. | Critical | XS | Claude |
| 7.2 | **Internal files are public.** ROADMAP.md (a list of known gaps), FEATURES.md, README.md, VISION.md, APP\_STORE\_LAUNCH\_GUIDE.md, RELEASE\_NOTES.md, package.json and capacitor.config.json all return 200 on the live site, as do two old source archives (\_bb5.tar.gz, \_bb5b.tar.gz). I scanned both archives and found no keys. **✅ Fixed (Fix #18.4).** `_redirects` now blocks ROADMAP.md, FEATURES.md, VISION.md, README.md, the App Store guide, both npm lock files, the Capacitor config, and the two old archives, the same proven pattern already used for `/supabase/*` and `/dev/*`. `RELEASE_NOTES.md` stays public on purpose — it is written for the people who use the app. Nothing in the running app references any of the newly blocked files, so nothing else changes. | High | XS | Claude |
| 7.3 | **No browser security headers.** Only HSTS is sent. There is no Content-Security-Policy (limits what a hostile script can do), no anti-framing rule (another site can wrap 8w/me), and no Referrer or Permissions policy. | High | S | Claude |
| 7.4 | **Outside code is loaded with no fingerprint check.** The main library comes from jsDelivr as "any 2.x"; a bad release or a hijacked CDN would run in every user's session. Pin the exact version and self-host or add an integrity hash. | High | S | Claude |
| 7.5 | **One login is both your journal and the admin of everyone.** No second factor, no audit trail, and the admin page can start account erasure. See section 12. | High | M | Both |
| 7.6 | **Anyone who signs up can list everybody.** Every signed-in person can read the name, avatar and id of every active account. With open sign-up that is a free directory of your users. Planned fix: share by invite or search-only. | High | M | Claude |
| 7.7 | **A missed escape could run one person's code in another's session.** About 175 places build page content from user text (dish names, notes, display names) that other people see through sharing. The ones I read are escaped correctly; no one has checked all 27 files. | High | M | Claude |
| 7.8 | **Invite links work for whoever opens them first,** not only the invited email, so a forwarded link grants access to the shared entry. | Medium | S | Claude |
| 7.9 | **Password rules need the server to agree.** The app asks for 10 characters, but the Supabase minimum and the leaked-password check (needs Pro) are dashboard settings and both projects report the check as off. | Medium | XS | You |
| 7.10 | **Elevated-rights functions need a review every release.** The 17 "special permission" functions and the one flagged view are by design, but they are where a future mistake would leak data. | Medium | M | Claude |
| 7.11 | **No audit trail and no sign-in alerts.** Nothing records admin actions, and users are not told about a new sign-in. | Medium | M | Claude |
| 7.12 | **No second factor for ordinary users.** If someone's email is hijacked, so is their journal. Offer an authenticator-app option, required first for admins. | Medium | M | Claude |
| 7.13 | **Photo links are valid for one hour** and not tied to a person; anyone holding a link can view the photo in that hour. A sensible trade-off; shorter is stricter. | Low | XS | Claude |
| 7.14 | **The Gemini key travels in the web address** of each call to Google. Google also accepts it in a header, which keeps it out of logs. | Low | XS | Claude |

**Checked and found fine.** All traffic is HTTPS with HSTS; the Gemini key lives only in server secrets; the public Supabase key is public by design; signed-out visitors have no table or function access; the Android signing key and the local beta settings are git-ignored; and sign-in sessions end after 15 idle minutes.

## 8. Throttling, fetching, code and Supabase

**The app already retries safely and pages its data well; what is missing is any limit on how fast one person can write, any alarm when something breaks, and any test at real scale.** Reads retry up to three times with random pauses, writes are repeated only where safe, and the journal loads in pages of 500, which removed a silent 1,000-row cut-off.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 8.1 | **No per-person speed limit on writes.** Supabase does not cap one account. A script can fire hundreds of shares an hour, each sending a notification to a victim, or flood events and entries. Add per-hour caps in the database. | High | M | Claude |
| 8.2 | **Sign-up and sign-in rate limits are defaults.** They must be set on purpose when the custom email sender is added, or the sender's quota or Supabase's limit will be hit on launch day (check). | High | XS | You |
| 8.3 | **No alarms.** There is no uptime monitor, no error alert and no launch-day runbook, so you would learn of an outage from a user. Planned: an error beacon in the app and a free uptime check. | High | S | Both |
| 8.4 | **Never tested at scale.** The largest test was 1,500 entries for one person; the plan calls for about 100,000 entries and 5,000 people. The true ceiling is unknown. | High | M | Claude |
| 8.5 | **The AI model name is hard-coded.** If Google retires it, every AI feature fails with no fallback or warning. Move it to a setting and show a graceful "AI is unavailable" message. | Medium | XS | Claude |
| 8.6 | **Dashboard clean-up is outstanding.** Delete the stub function "clever-service", remove the dead "atewithme3" redirect link, add any new domain to the redirect list, and set the password minimum to 10. | Medium | XS | You |
| 8.7 | **The deletion sweep handles every account in one request.** With many accounts due it will time out partway; it should run daily in small batches. | Medium | S | Claude |
| 8.8 | **Each action reloads the whole journal** (adding a meal to a trip, each question in Ask, the first header search). Fine today, slow for 500-plus-entry journals. | Medium | M | Claude |
| 8.9 | **The automatic beta check uses a test kit installed by hand on beta,** not the one in the repo; an edit can be forgotten there and pass falsely. | Low | XS | Claude |
| 8.10 | **Local work in flight.** 31 pages carry uncommitted header-comment edits (181 added lines, no behaviour change) and one docs-only commit is not pushed. Commit them so the picture of "what is live" stays clean. | Low | XS | Claude |

## 9. Bots and hackers

**Open sign-up with no bot check is the main door for abuse; every fake account arrives with its own AI allowance, directory access and email quota use.** The layers behind it (row-level security, the AI allow-list and cap) are good, so the goal is to make the front door and the admin account harder.

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 9.1 | **No bot protection on sign-up.** A script can create thousands of accounts. Each gets 5 free AI calls a day (1,000 fake accounts means 5,000 calls a day), burns confirmation emails and can read the directory. Add Cloudflare Turnstile through Supabase Auth. | High | S | Both |
| 9.2 | **Admin account is the prime target.** One login, no second factor, can erase accounts and change roles. See section 12. | High | M | Both |
| 9.3 | **Share and notification spam is unlimited** (see 8.1). It is the easiest way for a bad actor to harass someone. | High | M | Claude |
| 9.4 | **Directory harvesting** (see 7.6): a new account can copy every name and avatar. | High | M | Claude |
| 9.5 | **Login guessing relies on Supabase defaults.** There is no lockout alert, and the leaked-password check is off. | Medium | XS | You |
| 9.6 | **Throwaway email addresses are accepted.** Turnstile reduces it; a blocklist of disposable domains finishes the job. | Medium | S | Claude |
| 9.7 | **No abuse detection.** Nothing flags one account sharing 100 entries in an hour or one person creating many accounts, and no one is alerted. | Medium | M | Claude |
| 9.8 | **Bots can hammer the static site.** Netlify's free plan has no firewall; a free Cloudflare layer in front (needs your own domain) adds one. | Medium | M | You + Claude |
| 9.9 | **No independent security test.** Only our own testing so far. Run an automated scan (such as OWASP ZAP) against beta and consider a one-off paid review before wide launch. | Medium | M | Both |
| 9.10 | **robots.txt blocks every search engine.** Good during beta, but the public landing page will not be found on Google at launch. It is not a security control either. Decide when to open it. | Medium | XS | You |
| 9.11 | **No security contact.** Researchers have nowhere to report a hole; publish a security.txt and a security@ address. | Low | XS | Claude + You |
| 9.12 | **Android release signing key is not created yet.** Lose it and you can never update the Play Store app; it must be generated once and backed up offline. | Low | S | You |

## 10. Missing policy documents

**None of the 21 documents below exists today; I found no privacy, terms, contact or deletion page in the app or on the live site.** I can write plain-English first drafts of all of them from what the code really does, so they match reality; a qualified lawyer should approve at least 10.1 to 10.3 and 10.10 before launch.

| # | Document | Why you need it, in plain words | Severity | Effort | Owner |
| --- | --- | --- | --- | --- | --- |
| 10.1 | **Privacy Policy** | Says what you collect, why, who sees it and how to delete it. Stores and privacy laws will not proceed without it. | Critical | M | You + Lawyer; Claude drafts |
| 10.2 | **Terms of Service** | The rules between you and users: who may sign up, what you may do with shared content, limits on your liability, how accounts end. | Critical | M | You + Lawyer; Claude drafts |
| 10.3 | **Children and age rules** | States accounts are for adults only and children appear only as content an adult enters. Covers India, US and EU children's rules. | Critical | S | Lawyer |
| 10.4 | **Contact and "who we are" page** | A named person or entity, an email and a postal address. Stores, laws and trust all expect it; support emails are in section 13. | High | XS | You |
| 10.5 | **Acceptable use rules** | What people may not post or share (harassment, illegal content, photos of others without consent) and what happens if they do. | High | S | Claude drafts |
| 10.6 | **Report and takedown procedure** | How someone reports abuse or a copyright problem, who reads it, and how fast you act. India expects a named grievance officer for services like this (check with a lawyer). | High | S | You + Claude |
| 10.7 | **AI use disclosure** | Tells people their photos and text go to Google Gemini, what the on/off switch does, and that answers can be wrong. | High | S | Claude drafts; You verify Google's terms |
| 10.8 | **Data retention and deletion policy** | How long each kind of data is kept, the 30-day wait, what happens to shared entries, and what is in backups. | High | S | You decide; Claude drafts |
| 10.9 | **List of outside companies (sub-processors)** | Names Supabase, Netlify, Google, jsDelivr and OpenStreetMap, what each receives and where it is hosted. | High | XS | Claude |
| 10.10 | **Data-rights request procedure** | How a person asks for their data, a correction or deletion, who answers, and in how many days. | High | S | You + Lawyer |
| 10.11 | **Data-breach response plan** | Who decides, who is told and how fast if data leaks. Deadlines exist (for example 72 hours under GDPR; India's CERT-In expects very fast reports, check the current rules). | High | S | You; Claude drafts template |
| 10.12 | **Public account-deletion page** | Google Play requires a web link where people can request deletion, even without the app installed. | High | S | Claude |
| 10.13 | **App store forms** | Google Play Data Safety, Apple App Privacy labels and age-rating questionnaires; they must match the privacy policy exactly. | High | S | You, with Claude's data map |
| 10.14 | **Signed data-processing terms with vendors** | Accept the standard data-processing agreement in the Supabase, Netlify and Google accounts; privacy laws expect it. | Medium | XS | You |
| 10.15 | **Disclaimers** | Restaurant recommendations may be wrong, and nothing in the app is medical, allergy or dietary advice. | Medium | XS | Lawyer + Claude |
| 10.16 | **Third-party notices and map credit** | Open-source licences for the libraries used, and the required "OpenStreetMap contributors" credit. | Medium | XS | Claude |
| 10.17 | **Security disclosure policy** | A security.txt file and a security@ address so researchers can report problems privately. | Medium | XS | Claude + You |
| 10.18 | **Internal access and backup policy** | A one-page rule for who holds which login, how admin access is granted and removed, and when a restore is tested. | Medium | S | You; Claude drafts |
| 10.19 | **Browser-storage notice** | The app stores only a sign-in session and theme in the browser, with no ad cookies; say so, and no banner is needed. | Low | XS | Claude |
| 10.20 | **Paid-plan terms** | Needed only if the recorded "Power" (paid) tier ever goes live: prices, refunds, cancellation, tax. | Low | S | Lawyer |
| 10.21 | **Accessibility statement** | A short note on what is supported and how to report a problem; optional but builds trust. | Low | XS | You |

## 11. Risks if we miss any of this, and how we reduce them

**The three risks that could end the project are permanent data loss, a legal or store block, and an admin or session takeover; each has a cheap fix that is already in the lists above.** Ordered by how much damage they would do, likelihood and impact are my judgement, not measurements.

| # | Risk if missed, in plain words | Likelihood | Impact | Mitigation | Items |
| --- | --- | --- | --- | --- | --- |
| 11.1 | **Every journal is lost.** A bad change, accidental delete or paused project with no backup is permanent. | Low to medium | Severe | Move to Pro for daily backups; take a manual dump before every production change; restore once on beta to prove it works. | 4.1, 2.1 |
| 11.2 | **Strangers cannot sign up or reset passwords,** so launch day produces only locked-out people and bad first impressions. | Certain without a fix | High | Custom email sender with SPF, DKIM and DMARC records; test from an outside address; fall back to invite-only for team addresses. | 6.1, 8.2 |
| 11.3 | **Legal complaint, regulator action or store rejection** over missing policies, children's data or undisclosed AI use. | Medium | High | Publish the policy set, adults-only rule, consent at sign-up; lawyer review; start with a small invited group. | 3.x, 10.x |
| 11.4 | **The admin account is taken over,** allowing mass deletion or exposure of everyone's activity. | Low to medium | Severe | Separate admin login with an authenticator app, audit log, erasure moved off the browser. | 12, 7.5 |
| 11.5 | **A session is stolen** through the sign-in link hole or a missed escape, giving access to someone's journal. | Medium | High | Fix the redirect, add security headers, pin outside scripts, audit all page builders, add a test that fails on unescaped text. | 7.1, 7.3, 7.4, 7.7 |
| 11.6 | **The AI bill runs away** through fake accounts or a leaked key. | Medium without bot checks | High | Budget alert and quota cap, Turnstile on sign-up, daily limit, the off switch (AI\_ENABLED=false). | 5.1, 9.1 |
| 11.7 | **Abusive content or harassment** through sharing leads to harmed users, store takedown or legal exposure. | Medium | High | Report, block and mute; acceptable-use rules; takedown procedure; an admin way to suspend an account; share-rate caps. | 6.3, 8.1, 10.5, 10.6 |
| 11.8 | **The deletion promise is broken,** because erasure waits for a person to press a button. | High once people ask | High | Schedule the sweep daily with pg\_cron, add a monthly check and an audit log, rehearse on beta first. | 4.2, 2.3 |
| 11.9 | **One user, or a script, fills the free limits** (storage, database) and stops the app for everyone. | Medium | High | Bucket size and type limits, per-person quotas, alerts at 70 percent, Pro plan. | 5.3, 5.4, 4.3 |
| 11.10 | **A quiet outage goes unnoticed** (a paused project, a full pool, a failed deploy). | Medium | Medium | Uptime and error alerts, Pro (no pausing), a written runbook with the sign-up and AI off switches. | 8.3, 2.1 |
| 11.11 | **"It worked on beta" but breaks on live,** because settings, data or code drift. | Medium | Medium | Keep the migration trail; run the structure comparison before each release (done today, all equal); add a hosted beta site and a side-by-side settings checklist. | 14 |
| 11.12 | **A one-person bottleneck:** if you are unreachable, nothing can be fixed or recovered. | Medium | High | Second trusted owner on Supabase, Netlify, GitHub and the domain; password manager; recovery codes; written runbook. | 2.11 |
| 11.13 | **An outside service fails or is compromised** (CDN, fonts, geocoder, Gemini model retired). | Low to medium | Medium | Self-host or pin libraries, move the model name to a setting, show a graceful "unavailable" message. | 2.6, 7.4, 8.5 |
| 11.14 | **The first busy day overwhelms the system** (about 60 connections, 5 GB downloads). | Medium | Medium | Load test on beta, Pro plan, reuse photo links, a way to pause new sign-ups quickly. | 8.4, 5.6, 5.8 |
| 11.15 | **A children's-data incident** (names, birthdays, photos of kids exposed or kept after deletion). | Low | Severe | Adults-only rule, data minimisation, clean erasure path, no analytics on family fields. | 3.3, 4.6 |
| 11.16 | **Landing-page promises become a misrepresentation claim** ("delete any time", "private by default"). | Medium | Medium | Make the wording match what the app really does; link to the policy. | 1.1, 3.6 |
| 11.17 | **The domain is taken or never set up,** so branded email and store listings stall. Your roadmap lists registering "atewithme" as still to do (check if done). | Medium | Medium | Register the domain today; add two-factor on the registrar. | 13 |

## 12. Separating your admin account from your user account

**Right now one login is both your personal journal and the control panel for everyone's accounts; the fix is a separate admin login with a second factor, built and proven on beta before it touches live.** Your personal account then becomes an ordinary user.

**What exists today (checked on live, 2026-10-16):**

- One admin, and that same account owns 4 personal entries.
- Admin powers: the Insights reports (name, entry counts, days active; never entry content), changing a person's role, and starting account erasure from the Insights page in the same browser session.
- No second factor, no audit log, no lower "support" level, and the admin screens share the web address of the public app.

**Steps, in build order** (the severity is that of the gap each step closes):

| # | Step | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 12.1 | **Create a dedicated admin login** (for example admin@ your domain) that has no journal and is never used for anything else, and make it an admin. | High | XS | Both |
| 12.2 | **Require an authenticator-app code for admin.** Turn on multi-factor sign-in in Supabase and make the admin check also demand the second-factor session, so a stolen password alone does nothing. | High | M | Claude builds, You enrol |
| 12.3 | **Add staff levels:** owner (roles, deletions, settings), support (look up an account's status, send a password reset, suspend; cannot read entries or photos) and analyst (Insights counts only). | High | M | Claude |
| 12.4 | **Write an audit log** of every admin action (who, what, whom it affected, when) that nobody can edit. | Medium | S | Claude |
| 12.5 | **Take account erasure off the browser.** Run it daily with pg\_cron and pg\_net using a stored key; the admin sees a queue and a report, not a button. Neither tool is installed today. | High | S to M | Claude |
| 12.6 | **Remove admin rights from your personal account** once the new one works, keeping a written way back. | High | XS | You |
| 12.7 | **Protect everything around the app:** two-factor on Supabase, Netlify, GitHub, Google Cloud (Gemini), the domain registrar and email; a password manager; a second trusted owner for recovery. Role-based dashboard access may need a paid team plan (check). | High | S | You |
| 12.8 | **Later: serve admin screens from their own web address** with stricter browser rules and no outside scripts, so a flaw in the public app cannot reach them. | Medium | M to L | Claude |
| 12.9 | **Test it all on beta first:** add checks that a non-admin cannot call admin functions, an admin without the second factor cannot, support cannot read entries, and every admin action leaves an audit row. Beta needs its own admin, support and normal logins with real passwords (its masked accounts have none). | High | S | Claude |

**How it ships.** This follows your release rule: write the migration, apply it to beta, run the access tests, record the proof, tell you the plan, apply the same file to live, then compare structure and counts. Steps 12.2 to 12.5 become one migration; 12.1 and 12.6 are small data changes that need your yes.

## 13. Support and contact accounts

**You need a domain first, then about ten email addresses (most of them just forwards to one shared inbox) and four kinds of app login that are not your own.** Your roadmap says the "atewithme" domain was found free on 2026-10-03 and registering it is still on the to-do list (check if done). Everything below is owned by you; I can write the replies, wording and checks.

### Email addresses

| # | Address | What it is for | Public | Who reads it |
| --- | --- | --- | --- | --- |
| 13.1 | **noreply@** | The sender of sign-up, reset and notification emails, sent through Resend, Postmark or Brevo with SPF, DKIM and DMARC set up so mail does not land in spam. Not a real mailbox. | Seen on every email | Nobody |
| 13.2 | **support@** | Help requests and bug reports. Aim to reply within two working days. | Yes | Shared inbox |
| 13.3 | **hello@** (or contact@) | General questions, press and partners; can forward to support@ at first. | Yes | Shared inbox |
| 13.4 | **privacy@** | Data requests (access, correction, deletion) and the privacy contact named in the policy. Laws set reply deadlines, so it must be watched. | Yes | You |
| 13.5 | **grievance@** (or the same as privacy@) | The named grievance officer India expects for services like this (check with a lawyer). | Yes | You |
| 13.6 | **abuse@** | Reports of harassment, illegal content or spam; a standard address that mail systems and authorities look for. | Yes | You, daily |
| 13.7 | **legal@** | Takedown notices and legal letters. | Yes | You |
| 13.8 | **security@** | Vulnerability reports, listed in a security.txt file. | Yes | You |
| 13.9 | **admin@** | The email of the separate admin login (section 12). Never published, never forwarded. | No | You only |
| 13.10 | **postmaster@** | Required by mail standards; forwards to you. | No | You |

**Setting it up (S, You).** Options in rising cost: a free forwarding service (such as Cloudflare Email Routing) with "send as" in your Gmail; a free or cheap hosted mailbox plan; or Google Workspace. Prices change, so check each. Whichever you pick, every address above forwards to one shared inbox so a single person can answer, and a help-desk tool can come later.

### Logins inside the app (all separate from your personal one)

| # | Account | What it is for | Severity | Effort | Owner |
| --- | --- | --- | --- | --- | --- |
| 13.11 | **Admin login** | Reports, roles and settings. Second factor required. See section 12. | High | S | Both |
| 13.12 | **Support agent login** | Looks up an account's status by email, sends a password reset, pauses or suspends an account; cannot read entries or photos; every action is logged. Needs the staff levels from 12.3. | High | M | Claude builds, You staff it |
| 13.13 | **App-store review login** | Apple and Google reviewers need a working account on live: confirmed email, sample entries, not admin. Put it in the review notes and rotate the password afterwards. | High | XS | You |
| 13.14 | **Test logins on beta** | Two normal users, one admin, one support, all with real passwords, so every release can be tried safely. Never created on live, per your rule. | Medium | XS | You + Claude |

**What support also needs.** Short saved replies for password reset, deletion request, data export and abuse report; a rule to verify identity only by replying from the registered email; a place to escalate to you; and a Help or Contact link in the footer and profile page (6.2).

## 14. Are beta and live in sync?

**Yes for everything that decides who can see what; no for app hosting, one edge function, the data, and dashboard settings I cannot read.** On 2026-10-16 I compared the two Supabase projects with read-only queries (structure fingerprints and function code), as your release rule allows on live.

| What I compared | Result | What it means |
| --- | --- | --- |
| Tables, columns, constraints | Same | Fingerprints match exactly. |
| Security rules (all rules on 14 tables and storage) | Same | Who can see or change what is identical. |
| Indexes, table permissions, triggers (11), views (2), extensions (5) | Same | Neither project has pg\_cron or pg\_net, so nothing can run on a schedule. |
| Database functions (22 live, 21 beta) | Same logic | 12 differ only in comments and spacing; live also has Supabase's own rls\_auto\_enable() helper. |
| Photo storage bucket | Same | Private on both; no size or type limit on either. |
| Supabase security checker | Same | One error and 17 warnings, all by design, plus leaked-password check off on both; beta shows 6 extra warnings for its test kit. |
| Migration records | Same content | Live lists 015 to 026 with 024 recorded last; beta lists 001 to 026 in chunks with 023 twice. Labels only. |
| AI function (gemini-proxy) | Same | Source compared file by file. |
| Account-erasure function | **Live only** | Never rehearsed on beta. |
| Stub function clever-service | **Live only** | Answers "gone"; you still need to delete it. |
| Data | **Differs by design** | Live: 29 people, 82 entries, 10 shares, about 2 MB of files. Beta: 28 masked people, 1,583 entries (about 1,500 load-test), 7 shares, one confirmed login. |
| Plan | Same | Both on the free plan. |
| Dashboard settings and secrets | **Unknown** | I cannot read the email sender, rate limits, password minimum, leaked-password switch, redirect list, confirm-email switch or the Gemini key and AI switch. Compare by eye. |
| App code | **Differs in hosting** | Live is the multiuser-edition branch on Netlify. The local copy is one docs-only commit ahead plus 31 pages with comment-only edits. Beta has no website: it is a test server on this computer, and the live database address is hard-coded. |

| # | Action | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 14.1 | **Rehearse account erasure on beta.** Deploy the erasure function there and run it against masked accounts before anyone relies on it on live. | High | S | Claude |
| 14.2 | **Give beta a real website.** A Netlify branch deploy that switches to the beta database by web address, so the exact code that ships is tried on a copy first. | High | M | Claude + You |
| 14.3 | **Compare the dashboard settings side by side** (sender, limits, password rules, redirects, confirm-email, secrets) and write the answer down. | Medium | XS | You |
| 14.4 | **Turn today's comparison into a script** and run it before every release. | Medium | S | Claude |
| 14.5 | **Refresh beta from a fresh masked copy of live** before the final test round, or keep the load-test data on purpose; I will ask before wiping anything. | Medium | S | Claude |
| 14.6 | **Give beta its own Gemini key** with a tiny budget so AI can be tested end to end. | Low | XS | You |

## 15. Suggested order of work, and what I could not check

**Do the quick, high-severity items today, the abuse and legal items this week, and open to the public only when every Critical item is closed.** Nothing in this document has been changed yet in code or in either database; every fix will be built on beta, tested, then moved to live under your release rule.

| Phase | What | Items | Who |
| --- | --- | --- | --- |
| Today (hours) | Fix the sign-in link hole, block the public internal files, add security headers, pin the outside library. | 7.1, 7.2, 7.3, 7.4 | Claude, on beta first |
| Today (hours) | Upgrade to Pro and take a manual backup; set the Gemini budget alert and quota cap; register the domain; clear the dashboard to-do list; start the email sender and the lawyer conversation. | 4.1, 5.1, 5.2, 8.6, 6.1, 3.8 | You |
| This week | Email sender working from an outside address; policy set drafted and reviewed; Turnstile; upload, storage and write caps; Report, Block and Mute; scheduled deletion; admin separation with a second factor; alarms and runbook; hosted beta site. | 6.1, 3.x, 10.x, 9.1, 5.3, 5.4, 4.3, 8.1, 6.3, 4.2, 12, 8.3, 14.2 | Both |
| Go / no-go gate | Every Critical item closed; every High item closed or accepted in writing; policies live and linked in the footer; load-test numbers recorded; rollback rehearsed once; a two-account end-to-end test on beta passes. | All Critical and High | Both |
| After launch | Region, offline use, email and push notifications, social sign-in, journal paging on the server, language options, admin on its own address. | 2.9, 6.7, 6.8, 6.6, 2.10, 6.10, 12.8 | Both |

### What I could not check

- **Signed-in screens.** I had no login, so their look, empty states and flows are untested (1.3).
- **Dashboard settings and secrets.** Email sender, rate limits, password minimum, redirect list, the confirm-email switch, the Gemini key and the AI switch. I inferred that email confirmation is on from sign-up timing only.
- **Plan allowances and prices.** Supabase figures are from memory and Netlify's plan was not checked; confirm both on their pricing pages.
- **Your users and the law.** Where most users live (region, language) and which privacy laws apply are for you and a lawyer to confirm.
- **Whether the domain is registered,** and what the Gemini calls cost in practice.
- **Export contents.** I saw it writes entries and profile; I did not confirm whether photo files are included.
- **Page-by-page code review.** I read the sign-in, storage, AI, admin, deletion and entry-view code and sampled the rest; the full escape audit (7.7) is a task, not something already done.

## 16. A deeper pass: vulnerabilities not in the first list

**I went back in and actively tried to break the two things that matter most — who can read someone else's entries, and whether one person's text can run as code in someone else's browser — instead of only reading the code. Both attempts worked.** The first lets any signed-in stranger grant themselves permanent read access to one specific entry belonging to anyone else, confirmed on the beta database and immediately rolled back (no data was changed; the beta project's row counts are unchanged). The second is a gap in how shared text is placed into the page, demonstrated only in an isolated, non-executing parser — never run against the live site or anyone's account. Both are graver than anything in sections 1 to 15, so they are Critical and belong at the very top of the priority list in Start Here.

Grouped under the same categories as before; only categories with a genuinely new finding appear below.

### Security of data and user information

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 16.1 | **A shared dish name can run as code in the other person's browser.** About 94 places across roughly 15 files build an HTML attribute (a button's label, a tooltip, a form field's value) by pasting escaped text straight into a quoted attribute, for example a card's "announce to a screen reader" text or a caption field's value. The escaping helper used everywhere (`escapeHtml`, `escapeHtmlView`, and the dozen page-specific copies of it) only protects plain text between tags — it does not encode a quote mark. So a dish name, a place name, a caption, or a family member's name that contains a quote mark can close that attribute early and add a new, live one of its own, right inside a real element in the other person's page. I proved the mechanism in an inert, non-executing parser (never run against the live site or any account): a crafted entry title that passes straight through the existing escaping still broke out of the attribute it was placed in. Because dish names and captions are exactly what gets shared between people (an owner shares an entry with a recipient; a trip's entries are visible to everyone on the trip), this reaches another person's real, live screen — not just your own. Whoever views it next, including an admin checking Insights, has that code run with their own sign-in. **✅ Fixed (Fix #18.2).** All 20 of the app's text-cleaning helpers now also encode quote marks — the same fix two files (`js/graph-view.js`, `js/graph-nudge.js`) already had. Verified two ways: a crafted title run through the real, loaded function produced zero extra attributes on the resulting element, and ordinary text with an apostrophe, brackets and an ampersand came out byte-for-byte identical to before (nothing visible changed for normal content). | Critical | M | Claude |
| 16.2 | **Any signed-in stranger can grant themselves permanent read access to one specific entry belonging to anyone else — no sharing, no connection, no admin involved.** The "accept an invite" database function creates the share record directly, bypassing the normal "only the entry's owner may share it" rule, and the table that holds pending invites never checks that the person logging the invite actually owns the entry it points to. Put together: write one invite row naming any entry id (ids are not secret — they are exposed through the duplicate-detection feature to anyone you have ever shared anything with, and are otherwise guessable in sequence by nobody today only because the app itself never prints them for strangers), then accept that invite as yourself, and the database hands you a permanent share to that entry — two plain API calls, no UI involved, nothing to click, nothing the victim would notice. I confirmed this against the beta database inside a transaction that was rolled back immediately afterward; the beta project's entry, share and profile counts are unchanged, confirmed by count before and after. **✅ Fixed (Fix #18.3).** Migration 027: logging an invite now requires owning the entry it names, and the function that accepts an invite re-checks that ownership again, independently, right before granting the share. Proven on the beta database first (102 checks passed, 0 failed, including five new tests built for this fix), then applied to production and verified there — fingerprints identical to the tested beta result, row counts unchanged. | Critical | S | Claude |
| 16.3 | **The same "invite" mechanism can also be used to message a stranger.** The database function behind "possible duplicate" notifications lets any signed-in person send any other signed-in person a notification containing text of their own choosing, with no requirement that the two have ever shared anything. Confirmed on the beta database (rolled back): a free-text message addressed to a stranger landed in their notifications table and would count toward their unread badge. Today's notifications page happens not to display this particular combination because a secondary check fails first — that is incidental, not a designed protection, and a future change to that page could start showing it. Paired with 7.6 (any signed-in person can list every other person's name and id), this is a ready-made spam or phishing channel with no rate limit. | High | S | Claude |

**Fixing 16.1 and 16.2 first changes the order in Start Here:** both are quicker to build than most of the original list (16.2 is one migration; 16.1's worst spots — the shared-entry list and trip pages — are a day's work), and both are worse than the original #1 and #2. I recommend fixing 16.2, then 16.1's highest-risk pages, before the sign-in link fix and the public-files fix — all four together are still well under a day.

### Database design and architecture

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 16.4 | **The two AI and invite-related database functions accept calls as fast as a script can send them.** Nothing in the database or the edge functions limits how often `claim_pending_invites` or `report_possible_duplicate` can be called by one signed-in account (separate from the per-row insert limits already listed in 4.3 and 8.1, since these are function calls, not table writes). This is what makes 16.2 and 16.3 practical to run against many entries or many people quickly, not just once. Fixing 16.2's root cause removes the main danger either way; a per-minute cap on both functions is good practice regardless. | Medium | S | Claude |
| 16.5 | **Both edge functions answer any website, not just this one.** `gemini-proxy` and `run-scheduled-deletions` send `Access-Control-Allow-Origin: *`, so a page on any other domain can call them from a visitor's browser. Today this is low risk because the app authenticates with a bearer token read from this site's own storage, which another site's script cannot reach — there is no cookie to ride along automatically. Still, it is wider than it needs to be; narrowing it to the app's own address costs nothing and removes the risk entirely if the login method ever changes. | Low | XS | Claude |

### Limits: storage, AI, bandwidth

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 16.6 | **Photo and video uploads are never re-checked or re-encoded on the way in.** The app resizes and compresses on the user's own device before uploading, but nothing on the server confirms an uploaded file is really an image or video, or strips the metadata a camera photo carries (exact GPS location, device details). A script that calls the upload API directly, bypassing the app, can store any file type under the "photos" path (see also 5.3), and anyone who receives a shared photo gets whatever metadata was in the original file. | Medium | S | Claude |

### What I checked and found to be fine, this pass

Git history has never carried a real secret, a signing key or an environment file (checked across the full commit history, not just the current files). `npm audit` reports no known vulnerabilities in the project's dependencies. The CI workflow cannot reach production. The Android app requests only the Internet permission, and the images it would ship with carry no cleartext-traffic exception. The import feature parses untrusted JSON safely (it is mapped field by field, not merged wholesale, so a crafted backup file cannot inject extra properties). Session sign-out clears the one local flag it uses; the app otherwise keeps no personal data in browser storage. Reactions correctly require that you can already see the entry you are reacting to. The duplicate-resolution function's own "accept a share" step is gated behind a real notification row, so it is not independently exploitable — but it inherits the risk from 16.3 above and should be re-tested once 16.3 is fixed.

## 17. Checked against supabase/LAUNCH\_SCALING\_PLAN.md

**Every open item in that plan is represented somewhere in sections 1 to 16, except two.** I re-read the plan in full and searched this document for each of its still-open bullets (`A1` through the "Found along the way" list) by its exact wording. The sign-up email blocker (A1), backups (A6), dashboard hygiene (A7), the people directory (B1), alarms and a runbook (B2/B3), the bigger load test (B4), the per-action journal reloads, reusing photo links, the missing-photo fallback, the plate-vs-tile inconsistency, the hero-photo control, pause/delete wording, blocking the public internal docs, thin test coverage, the graph pinch-zoom check, keeping or clearing the beta load-test data, and the GitHub production environment are all in the document above, in most cases with more detail than the plan itself had room for.

**Two items from the plan's "Found along the way" list were not carried over. Both are added here now:**

| # | Issue and what it means | Severity | Effort | Owner |
| --- | --- | --- | --- | --- |
| 17.1 | **A new share to a paused account is not blocked at the database level.** Pausing stops someone appearing in the share picker, and pausing is checked before a share is first created — but the plan itself names a narrower gap: if a share is attempted by id directly rather than through the picker, the database does not independently refuse it for a paused account. The plan already recorded this as low severity, and the picker UI covers the ordinary case. | Low | S | Claude |
| 17.2 | **The load-test numbers in the release notes were never confirmed against the real API.** They come from a simulated server that replays each page's loading calls by hand; the plan notes the actual beta panel table (signed-link counts, "ready ms" timing) was never pasted back to confirm it. Not a vulnerability, but worth closing out before the real load test in item 8.4/15, since both would otherwise be measuring on top of an unconfirmed baseline. | Low | XS | You + Claude |

Everything else in the plan's "Findings and decisions" and "Resume here" sections is either a decision already made (load optimisations must be invisible; hero photo parked; shared entries survive pause/delete) or a tool/process note (the dev-server probe panel, the measurement script) rather than an open issue, so neither needed a row here.

## 18. Fixes applied

**A running log, one entry per fixed item, newest first. Each row in the priority table and the matching numbered item gets a checkmark and a link down here.**

| # | What was fixed | Date | Where |
| --- | --- | --- | --- |
| 18.1 | **Sign-in link hole (was item 1 / 7.1).** The `redirect` URL param, taken straight from the address bar, was handed to the browser's "go to this page" call with no check — so a crafted link could send a signed-in visitor straight to another site the moment they finished signing in. Fixed with a new check that only allows a plain, same-site page name (like `entries.html` or `entry.html?id=123`); anything else — a full web address, a sneaky `//site.com` shortcut, or a `javascript:` link — is ignored and the person goes to their journal as normal instead. Tested with 11 attack-shaped inputs (all correctly blocked) and 4 normal ones (all correctly allowed), then loaded the real sign-in page with an attack link in the address bar and confirmed nothing broke. One file changed (`js/login.js`). | 2026-10-16 | `js/login.js` |
| 18.2 | **Attribute-injection hole (was item 1 / 16.1).** 20 page scripts each had their own copy of the same text-cleaning helper. It was built to be safe for ordinary page text, but not for the handful of places that reuse the same cleaned text inside an HTML attribute (a button's screen-reader label, a saved caption's value) — a quote mark in a shared dish name or caption could close that attribute early and add a new, live one of its own to the real page, right in someone else's browser, the moment they viewed a card containing it. Every one of the 20 helpers now also encodes quote marks, the exact same fix two other files (`js/graph-view.js`, `js/graph-nudge.js`) already had. Proven two ways: a crafted title run through the real, loaded function in the browser produced zero extra attributes on the resulting element (the breakout no longer works), and ordinary text with an apostrophe, brackets and an ampersand came out byte-for-byte identical to before (nothing visible changed for normal content). 20 files changed. | 2026-10-16 | 20 files across `js/` |
| 18.3 | **Invite-acceptance privilege escalation (was item 2 / 16.2).** The "invite someone to an entry" feature had two gaps stacked on each other: logging an invite never checked that the inviter actually owned the entry it pointed at, and accepting an invite created the share without checking either — so any signed-in stranger could write one invite naming any entry at all and grant themselves permanent access to it, with two plain requests and nothing for the real owner to see. Closed with two independent checks (migration 027): logging an invite now requires owning the entry it names, and accepting one re-checks that ownership again right before granting access — belt and braces, so a mistake in either place alone can't reopen the hole. Proven on beta first (102 checks passed, 0 failed, including five new tests built for this fix), then applied to production and verified there — fingerprints identical to the tested beta result, row counts unchanged. | 2026-10-16 | `supabase/migrations/027_invites_cannot_grant_unowned_shares.sql` |
| 18.4 | **Internal files were public (was item 2 / 7.2).** The roadmap (which doubles as a list of this app's own known gaps), the feature notes, the App Store launch guide, the project vision and README, the two npm lock files, the Capacitor native-app config, and two old source-tree archives (scanned for secrets — none found) could all be downloaded by anyone at atewithme.netlify.app, simply because Netlify publishes the whole repository and nothing stopped it. None of these files is read by the running app or the Android build, so blocking them changes nothing about how the site works. `RELEASE_NOTES.md` is deliberately left public — it is written for the people who use the app, on purpose. | 2026-10-16 | `_redirects` |
| 18.5 | **Landing-page claim did not match app behavior (was item 1.1).** "Delete your account any time" implied immediate, unconditional erasure; the real behavior is a 30-day window (so a change of mind undoes it) and that an already-shared entry stays with its recipient. Rather than leave that gap to be explained only in the Terms a person agrees to at sign-up — technically accurate, not true in the impression it gives — the two landing-page lines now say it plainly: "Delete any time — 30 days to change your mind," framed as a benefit (an undo window), not a hedge. "Private by default" was left as-is; it describes the default unshared state and isn't contradicted by this. Verified: the page still renders cleanly on mobile and desktop, no console errors. | 2026-10-16 | index.html |
| 18.6 | **"No ads" claim removed (not from the audit — you asked for this one directly).** True today, but a promise the moment it's public: if ads ever become a revenue source later (with an ad-free tier as the paid option, as you described), this line would turn false and need a public retraction. Removed from both places it appeared on the landing page (the top pill badge and the "Free, with nothing to sell" tile) rather than left to go stale. Nothing else in either sentence changed; verified no console errors. | 2026-10-16 | index.html |
| 18.7 | **Small tap targets (was item 1.6).** The logo link, theme toggle, “Sign in” and “Get started” measured under 44px on a real touchscreen emulation, even though a 44px touch-target rule already existed in the CSS. Root cause, confirmed by reading computed styles live, not assumed: three separate, more specific rules silently defeated it — .btn-sm’s own --btn-h (equal specificity, later in the file, so it won); .icon-btn’s width had no floor at all (only height did); .brand wasn’t in the floor’s selector list, so its height was just the logo image’s, which a narrower-viewport rule shrinks. Fixed with three small, touch-only overrides in css/style.css. All four elements live in the shared header (js/partials.js), so the fix applies site-wide, not only the landing page. Verified: all four now measure exactly 44px on the short side under touch emulation; the same check with touch emulation off shows every one back to its original, deliberately compact desktop size — nothing changes for a mouse. The audit’s second half (a landing image with no description) turned out to be a false positive: the image is a decorative logo duplicate, correctly \`alt="" aria-hidden="true"\`. | 2026-10-16 | css/style.css |
| 18.8 | **"Powered by Netlify" badge (was item 1.7) — fixed by you, not me.** Confirmed it was a real Netlify-injected iframe (\`nl-badge-frame\`, served from \`/.netlify/scripts/hud\`), not anything in this repo — no file to edit, a dashboard setting only the account owner can reach. You turned it off at Project configuration → General → "Powered by Netlify badge." Verified live: the iframe and its script are gone from both the raw server HTML and the rendered page. | 2026-10-16 | Netlify dashboard (no file) |
| 18.9 | **No-photo placeholder made consistent everywhere (was item 1.8, expanded at your direction).** You asked for one rule instead of the original two-page fix: “Add Photo” wherever an entry is being made or edited (capture.js — covers new entries, resumed drafts, and re-opening a saved entry to edit, since all three go through the same screen), “No Photo” wherever an entry is only being looked at (My Entries, the trip page, the entry's own story page, Ranking, On This Day). Removed the cuisine-guessing emoji logic from all five of those surfaces and replaced it with one shared camera icon (js/icons.js) plus the fixed wording — no random emoji left anywhere. The two 56px micro-thumbnails (Ranking, On This Day) show the icon alone, since there isn't room for the words and the surrounding text already says what's needed; everywhere else the words are real, read-aloud content, not decoration. The trip page's old tile (a shortcut straight into editing, found nowhere else) was removed in favor of matching every other list exactly — the card still opens the entry the same way. Caught and fixed before shipping: the first version of the story-page hero placed the label where it visually collided with the title overlay underneath it on a real screenshot; moved into the overlay's own badge row instead, which cannot collide regardless of hero height. Verified live on all five surfaces; real photos render exactly as before throughout. | 2026-10-16 | css/style.css + 5 js files |
| 18.10 | **Delete-screen wording named the wrong amount of detail, and the new owner was never told (was item 4.8, plus a gap found while fixing it).** profile.html, account-paused.html and js/account-paused.js all already said a shared entry survives deletion, added back on 2026-10-10, but vaguely (“becomes the other person’s own” — which person, and does only access move or the content itself?). All three now say it precisely: it transfers in full — text, photos, any companion names in it — to the first person it was shared with, matching exactly what the code does. Found along the way: that transfer has always run completely silently from the new owner’s side — supabase/functions/run-scheduled-deletions reassigns ownership with no notification at all, so someone could end up owning an entry, including the companion names in it, with no idea it had happened until they happened to notice it in their own journal. Fixed with a real in-app notification (same notifications table and rendering every other notification already uses), deployed to both beta and production — identical code on both. Verified the exact transfer-plus-notify database operations in a rolled-back transaction on beta (correct ownership change, correct notification content, correct RLS visibility to the right person only); the edge function’s own HTTP layer remains unverified for the same reason item 14.1 already named — no password-based login exists on beta to call it through. | 2026-10-16 | 3 copy files + run-scheduled-deletions |
