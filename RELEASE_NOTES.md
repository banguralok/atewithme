# Release notes — 8w/me

Newest first. One entry for every deploy to https://atewithme.com (the older atewithme.netlify.app address serves the same site, and the Android app loads it too, so it updates at the same moment). These are written for the people who use 8w/me; the technical record is in `ROADMAP.md`, and the older releases (v1.0 to v2.10) are in its version-history section. Entries are named by date.

---

## 2026-12-19 (thirty-second release) — the homepage no longer says what the app costs

Web only; no new iPhone build is needed. (Status 2026-12-19: built and tested; waiting for the push.)

### What changed for you
- On the homepage the start button now reads "Start my journal", the badge under the headline reads "Open to everyone · Private by default", and the short description search engines show says "a private food journal". Nothing else on the page changed.

### Under the hood
- Three strings in `index.html`; no script, style, database or server change.

### How it was checked
- The full Node suite and a search of every page, script and test for the old wording (nothing else pinned it).

### If something looks wrong
- On Netlify pick the earlier deploy and Publish deploy.

---

## 2026-12-19 (thirty-first release) — "Find meals in my photos" is paused

Web changes reach every phone the next time the app opens. The same push also carries the twenty-ninth release (the page error reporter for the owner's alerts) and the thirtieth (Top loggers), both already written below. The iPhone app 1.0.2 (build 3) is a separate upload to the App Store, done in Xcode by the owner. (Status 2026-12-19: built and tested; waiting for the push.)

### What changed for you
- **Find meals in my photos is switched off for everyone.** It did not spot every meal (photos with people in them were skipped, and a meal it missed could not be added by hand from that screen). The "From your photos" card no longer shows on the journal page, and the page itself says it is paused. Adding photos to an entry yourself works exactly as before; nothing already saved is touched, and nobody's photos were ever sent anywhere by this feature until they picked them.
- The homepage's privacy tile now reads "Pause or delete any time" (it no longer says anything about plans or payment).

### Under the hood
- One switch, `PAUSED` at the top of `js/food-photos.js`, set to `true`. `isSupported()` is false while it is on, so the card, the page and the scan all stay off, on the web and in both phone apps. To bring the feature back, set it to `false` and deploy the web files; the phone apps load them from the website, so no store review is needed.
- `photo-finds.html` shows a short "paused" message in place of the intro when someone opens it directly (an old bookmark, an old link).
- The date-and-place read from a photo you add yourself (`PHOTO_META_ON`) is a different feature and stays on.

### iPhone app 1.0.2 (build 3), uploaded separately
- New name `Ate With Me: Food Journal`, subtitle `Meal diary & want-to-try list` and keywords so the app can be found in App Store search, plus a sturdier contacts picker for "Share with" (single and multiple choice are separate, a stale picker is cleared).

### Known gaps, not changed in this release
- Until a replacement is chosen, meals in the photo library are found only by the person adding photos to an entry by hand.
- Installed phone apps keep the old card until they next open the app online (the web files are fetched first), so for a few hours some phones may still show it.

### How it was checked
- In Node: a new test runs the shipped file (paused: nothing offered even on a phone with the plugin, and the page text is the paused one) and the same phone with the switch off (offered); switching `PAUSED` to `false` makes 14 of the file's 20 tests fail on purpose, so the test cannot pass by accident.
- In the offline demo browser: `photo-finds.html` shows only the paused message.

### If something looks wrong
- Set `PAUSED` back to `false` in `js/food-photos.js` and deploy, or on Netlify pick the earlier deploy and Publish deploy.

---

## 2026-12-16 (thirtieth release) — the owner can see who logged the most entries between two dates

Admin only. Nobody else sees a difference. Web only; no new iPhone build is needed. (Status 2026-12-19: the database change was applied to production on 2026-12-19, ahead of this deploy.)

### What changed for you
- Nothing you will see. The owner has a new **Top loggers** tab on the Insights page, to decide who to reward for using the app most.

### Under the hood
- **Top loggers** (Insights, between People and Usage): pick a period (or use Last 7 days, Last 30 days, This month, Last month, All time) and how many to show (10, 25, 50 or 100). Each row shows the rank, the person's name and account state, entries, the days they logged on, how many different dishes, how many entries have a photo, first and last day, when they joined, and the account ID.
- What counts, decided so that a reward is not settled by accident: only **complete** entries (drafts do not count); admins are never listed; a day is a UTC day and both end days are included; the day is when the entry was started in the app, not the day it was eaten, so logging old meals in bulk does not move anyone up for an earlier period; people with the same number of entries and the same number of days **share a rank** and the page says so, because the tie is the owner's to break; someone whose account is paused or being deleted is still listed, with that shown.
- The page shows counts, a name and an account ID, never an entry, a photo, a place or an e-mail address. The Privacy Policy already says the admin screens show names, counts and activity, so its wording and the Terms version are unchanged.

### Database
- **069_admin_top_loggers:** one read-only function for admins, `admin_top_loggers(from, to, limit)`. Applied to the beta stage on 2026-12-16 (1302 checks passed, 0 failed, 1 known and documented) and to production on 2026-12-19 with the same SQL. It creates no table and changes no data.

### Known gaps, not changed in this release
- It counts entries, not quality: a person can pad the count with trivial entries. The "different dishes" and "with a photo" columns are there so the owner can judge that.
- The cap of 100 rows cannot be proven on the beta stage, which has fewer than 100 people. The page never asks for more than 100.
- To reach a person, the owner looks the account ID up in the Supabase dashboard; the page shows no e-mail address on purpose.

### How it was checked
- On the beta stage: the full database test matrix (1302 passed, 0 failed), including 19 new checks (ranking, ties, both ends of the period, the first and last second, open-ended periods, drafts, admins, account states, limits, who may call it, and that nothing but counts, a name and an id comes back); 19 deliberate breaks of the function, all caught.
- In Node: 8 new tests for the page (the shortcut dates, the form's checks, ties, escaping, the summary and clearing a stale list; 12 of 12 deliberate breaks caught).
- In the offline demo browser: the tab on a desktop and a phone-sized window, each shortcut, a backwards period (refused with a message and the old list cleared), one day, and a list of 100.

### If something looks wrong
- The tab is read-only. To go back: Netlify, Deploys, pick the earlier one, Publish deploy. The migration's undo step is `drop function if exists public.admin_top_loggers(date, date, integer);`.

---

## 2026-12-16 (twenty-ninth release) — the owner hears about new sign-ups, errors and server problems

Web only for people; reaches the installed apps on their next open. No new iPhone build is needed. (Status 2026-12-16: the database part and the `notify-admin` function are live on production; the page reporter ships with this deploy. No e-mail is sent until the owner sets the mail key.)

### What changed for you
- Nothing you will see. If the app runs into an error it cannot handle while you are signed in, it can now send a short note so the bug can be found and fixed: which page (never anything after the page name), which file and line, and the error's own message with addresses, e-mails, codes, long numbers and anything in double quotes blanked, and whether it was the website or the app. A note carries no name, e-mail address or account number, only the admin reads it, and it is deleted 30 days after the error last happened. The Privacy Policy lists it under "What we collect".

### Under the hood
- **Alerts to the admin mailbox**, as plain e-mail from the 8w/me alerts address (addresses, codes, numbers and quoted text are blanked before anything is stored):
  - **New sign-ups:** "N new accounts since the last sign-up alert", looked at every five minutes, one minute behind, admins not counted. The first goes out at once; after that at most one every two hours, which counts everyone who signed up meanwhile. It is a scheduled look, not a trigger on the sign-up, so it can never get in the way of anyone signing up.
  - **Errors people hit:** a digest of up to ten recent errors, with how many times each was seen; the first goes out at once, then at most one every two hours. The same error is mailed again only after a day and ten more times.
  - **Server problems:** a scheduled job that failed, a daily job that reported failure, a push the app gave up on, or a call from the database to a function that failed; at most one such e-mail every 30 minutes. Read only from the database's own records. A problem inside a function the app calls itself (the AI helper, the place look-up) is not covered; those logs are in Supabase. The mail function's own "e-mail not sent" answer is not turned into a new alert (a broken mailbox cannot be reported by mail); look at `last_error` in `admin_alerts` (RUNBOOK section 7).
  - **At most ten e-mails a day**, counted in the database, because alerts share the mail account that sends sign-up e-mails. Sign-up and error alerts may use only the first seven; the last three are kept for server problems. Alerts older than three days are not sent.
  - A project with no mail key sends nothing and keeps the alerts waiting; a failed send is tried again (up to four times) and is not counted as a sent e-mail.
- `js/error-report.js` is loaded straight after the Supabase settings on every page that has them (not the confirm page). It listens for the browser's last-resort error events, is silent when nobody is signed in or the phone is offline, sends each error once per visit and at most five per page load, ignores browser extensions, "Script error.", dropped networks and cancelled requests, and cannot raise an error of its own. The offline cache is `atewithme-v13`.
- A new server function, `notify-admin`, and `supabase/ops/RUNBOOK.md` section 7 (what the e-mails mean, the switches, and the steps for the outside uptime monitor).

### Database
- **068_admin_alerts:** applied to the beta stage on 2026-12-13 (1283 checks passed, 0 failed, 1 known and documented) and to production on 2026-12-16 (the nine functions are byte-identical to beta, the four new tables are closed to everyone signed in or out, five scheduler jobs, no existing data changed).
- It adds four closed tables (the alert queue, the day's mail count, the scheduler's bookmarks and the error log), one signed-in-only function that takes an error report, and five scheduler jobs. Nothing in it reads or changes anyone's entries.

### Known gaps, not changed in this release
- The first real e-mail has not been sent: it needs the owner's mail key on the function, which is the owner's step. The plan is to try it on the beta stage first.
- The uptime monitor is outside the code and is the owner's step (RUNBOOK section 7).
- The App Store Connect privacy answers need one new line (Diagnostics > Other Diagnostic Data, not linked to the user, not used for tracking) before this goes live; it needs no new build.
- Problems inside the AI helper and the place look-up are not alerted.
- The Privacy Policy's date and the Terms version are unchanged; whether to bump them is the owner's call.

### How it was checked
- On the beta stage: the full database test matrix (1283 passed, 0 failed), including 69 new checks; deliberate breaks of the migration (18 of 19 caught; the one missed is a check that the grant already enforces); the database called the deployed function end to end (it answered "not configured" and left the alert untouched); the function refuses a missing or wrong secret, a GET and a call with no key.
- In Node: 8 tests for the function and 10 for the reporter (12 of 12 deliberate breaks of the reporter caught); the pages, the offline cache and the security rules are pinned.
- In the offline demo browser: a thrown error and a rejected promise each produced one report, with the e-mail address blanked and only the page name sent.

### If something looks wrong
- Alerts too many or wrong: delete the mail key secret on the `notify-admin` function (nothing is sent and alerts wait), or run the `cron.unschedule` line in RUNBOOK section 2.
- Reporter misbehaving in the browser: Netlify > Deploys > pick the earlier deploy > Publish deploy. The migration's undo steps are in its header.

---

## 2026-12-13 (twenty-eighth release) — the iPhone app stays signed in

Web only; it reaches the installed iPhone app on its next open. No new iPhone build is needed.

### What changed for you
- **The iPhone app no longer signs you out.** Before, the app signed you out after 15 minutes without a touch, so opening it after lunch meant typing your password again. Now, inside the iPhone (and later Android) app, you stay signed in until you choose **Sign out**.
- **Nothing changed on the website.** On a computer, or in a phone's web browser (Safari, Chrome, the saved home-screen icon), the 15-minute sign-out is the same as before, and it still saves what you were typing as a draft first.
- **We did not store your password.** Staying signed in uses the sign-in your phone already keeps for the app; no password is saved anywhere new. If your phone offers to fill in your password at the sign-in screen, that is your phone's own Passwords, and it works with 8w/me.

### Under the hood
- `js/idle-timeout.js`: `start()` returns at once when Capacitor reports a store app (`window.Capacitor.isNativePlatform()`), so no timer, no activity listeners and no sign-out. Everything else is as it was.

### Database
- No database change in this release.

### Known gaps, not changed in this release
- Not tried on a real iPhone: I checked the script itself, not the app.
- The sign-in can still end for other reasons: tapping Sign out, deleting the account, or a session limit set in the Supabase dashboard (Authentication > Sessions). If the app still asks for a password, that setting is the next thing to look at.
- The 15 minutes still apply to a phone's web browser. Say if those should stay signed in too.

### How it was checked
- `tests/idle-signout-keeps-work.test.mjs` runs the real script: 4 new checks (a reopen after three days is not signed out in the app; nothing is watched or saved there; a browser and a Capacitor page that is not a store app are still signed out after 15 minutes; a broken Capacitor object never stops the website from signing out). I broke the rule two ways on purpose (removed the app check; made every page count as the app) and both were caught. The full suite: 924 tests, 923 pass, 0 fail, 1 skipped.

### If something looks wrong
- Netlify: Deploys, pick the earlier one, Publish deploy. There is no database change to undo.

---

## 2026-12-12 (twenty-seventh release) — photos you pick by hand are grouped into meals, and the food graph opens each meal

Web only; reaches the installed apps on their next open. No new iPhone build is needed.

### What changed for you
- **Choose photos myself** (Find meals in my photos): photos you pick are now grouped into meals the same way the automatic scan does it. Photos taken within 90 minutes of each other (and within 300 m, when the photos know where they were taken) become one draft, up to five photos; photos from different meals or different days become separate drafts. Before, your picks were cut into batches of five in the order taken, so photos from different days could end up in one draft.

- **The food graph** (Stats), from the owner's feedback on the phone:
  - **Not cramped.** The picture is now wider than the screen when there are many things in it, and starts centred on You. Slide it sideways with a finger (up and down still scrolls the page). A **Centre** button brings you back. On a wide computer screen with a normal journal nothing changes.
  - **Each meal is kept whole.** Behind the picture, every meal is one record that joins its people, dish, place and occasion, so "Dal Makhani at Mehfil was with Yash, for a birthday" and "Dal Makhani at EROS was with Pankaj, at an office party" stay two different meals. Before, the links only said which things showed up together, so Yash could look tied to EROS.
  - **Tap a thing and its meals open.** The newest six meals of the thing you tapped open around it as small diamonds, each with a line to every part of that meal. Tap a diamond, or a meal in the list, to pick one meal out: its names (with, of, at, for) and date show and everything else fades.
  - **Occasion is a kind of thing now** (birthday, anniversary, or what you typed), with its own colour and switch. A dish also shows its cuisine ("Dish · Indian").
  - **Tapping no longer hides what you tapped.** On a phone the details sheet is shorter, and the picture lifts so the thing you tapped, and its meals, sit above the sheet. Closing the sheet lets the picture settle back.
  - The bright line from You to every thing stays.

### Under the hood
- `js/food-photos.js` gains `groupPicked` (it reuses `groupIntoMeals`); `js/photo-finds.js` uses it in place of the batches of five. Tests: one new grouping test (broken on purpose and caught) and one changed page check.
- `js/graph.js` (`?v=3` on Stats, `?v=2` on Entries): a node type `occasion` (from `reason`, "everyday" is none), per-entry `meals`, `mealsFor`, `describe().meals`, the dish cuisine tag. Meals are not nodes: the counts, levels, "new since you last looked" and insights are unchanged. No database change, and nothing from the parked knowledge-graph work.
- `js/graph-view.js` (`?v=4`): picture size separated from box size (`sizeWorld`, `canPan`, `lift`), one-finger slide at 1x with the pointer captured only once the finger has dragged (so a tap still lands on its node), `revealNode`, meal hubs (`drawMeals`, `paintMeals`, `setMealFocus`). `css/style.css`: occasion colour, meal hub and meal list styles, sheet `max-block-size` 42%.
- Tests: `tests/graph-meals.test.mjs` (18; the owner's Yash and Pankaj example is the fixture and fails on the old model; 12 of 13 deliberate breaks caught, the other is a redundant guard). Node size follows the box on screen (so the wider picture gives room instead of bigger nodes); `css/style.css` is `?v=24` on every page. Five HTML-writing reviews in `tests/html-sinks-reviewed.json` were re-read and re-recorded because the functions around them changed.

### Database
- No database change in this release.

---

## 2026-12-12 (twenty-sixth release) — the first outside user's feedback: Explore, photos, the graph, searching a place, and links that open the app

Web changes reach the installed apps on their next open. The new iPhone version (1.0.1, build 2) is needed for the location permission, the contacts picker and links that open the app.

### What changed for you
- **Explore** now opens from the bottom bar on a phone, on a solid background, and the page behind it stays still while it is open. (Before, it opened at the top of the screen over a page that kept scrolling underneath, which looked like one animation sitting on top of another.)
- **Finding meals in your photos** (iPhone and Android apps):
  - photos with people in them are offered now (the food-or-not cut-off was too strict for a table full of people);
  - there is always a way forward: **Choose photos myself** picks any photos from your library into drafts, and **Look again at all my photos** goes back through everything, including photos you left out earlier (photos that already became a draft are not offered twice).
- **The graph:** a bright line now runs from You to everything shown, whichever kinds you switch on (food, places, people, taste). Lines from You are the colour of You, no longer faint grey.
- **Search maps** in the Where sheet: type a place or an address, tap Search maps, and pick the right match from Apple Maps (Apple devices) or Google Maps. It fills in the name, address, city and position. One search counts as one place look-up (20 an hour, 60 a day), and nothing is sent while you type.
- **Share with** (iPhone app, version 1.0.1): a button to choose a person from your contacts. It uses the iPhone's own contact picker, so 8w/me never sees your address book, only the person you tap.
- **Sign-up and sign-in links can open the app** (iPhone app 1.0.1, and the emails changed by the owner, see `supabase/EMAIL_TEMPLATES.md`).
- **The home page says the iPhone app is on the App Store**, with a link and, on a computer, a QR code.
- **Here (finding where you are)** in the iPhone app: version 1.0 never asked for permission to use your location, so Here waited 20 seconds and failed. The old version now says at once that an update is coming; version 1.0.1 asks for permission properly.

### Under the hood
- Web: `css/style.css` (`?v=23`), `js/capture.js` (`?v=7`), `js/geo.js` (`?v=6`), `js/graph-view.js` (`?v=3`), `js/photo-finds.js`, `js/food-photos.js` (`MIN_SCORE` 0.3; state now keeps which photos became drafts), `js/contacts.js`, new `confirm.html`, `js/confirm.js`, `js/app-links.js` (each link is followed once per app session; iOS keeps reporting the launch link), `js/index-gate.js` (`?v=4`), `icons/app-store-qr.svg`, `.well-known/apple-app-site-association` (served as `application/json`, covering only `/confirm` and `/confirm.html`), `netlify.toml` (generated), `privacy.html` (typed-search wording; the "Last updated" date and the legal version are unchanged, the owner decides about a bump).
- Function: `supabase/functions/place-lookup` gains a typed search (`{query, lat?, lon?, provider?}`, 3 to 80 characters, up to five places, same allowance and same failure behaviour as the Here look-up). It must be deployed before the web part is used; the app treats any failure as "just type the place".
- iPhone: `ContactsPickerPlugin.swift` (iOS's own picker, no permission string, only name, first phone number and first email are read), registered in `MainViewController.swift`; `App.entitlements` gains `applinks:atewithme.com`; `Info.plist` has `NSLocationWhenInUseUsageDescription`; version 1.0.1, build 2. Android: location permissions in the manifest; the native contacts picker is not built yet.
- Tests: 901 (new: app-feedback-fixes, app-link-confirm, contacts-picker, and additions to the photo, graph and place-lookup tests); each new behaviour was broken on purpose and caught.

### Database
- No database change in this release.

### Known gaps, not changed in this release
- **Nothing here has been seen on a real iPhone.** The Explore lock, the graph lines and Search maps were checked in Chrome and the offline demo only; the contacts picker and app links compile but need the new build on TestFlight.
- **Search maps has not talked to Apple or Google yet** (their keys are on production only, and the Google key is not set, so Android devices search through Apple Maps until it is).
- **The sign-up link needs the owner's change to the production email templates** (`supabase/EMAIL_TEMPLATES.md`); until then the emails behave as before.
- **The contacts picker is iPhone only**; the Android app needs its own native part.
- **Storing and showing Apple and Google place names** is still waiting for the lawyer's read (audit 3.8); the Privacy Policy has a sentence on typed searches.
- Everything listed under the twenty-fifth release's known gaps still stands.

---

## 2026-12-11 (twenty-fifth release) — notifications can now be switched on in a browser

### What changed for you
- **Push notifications in a browser are available.** The Notifications section of Profile now offers "switch on push on this device" in a browser (Android Chrome, a desktop browser, or an iPhone once 8w/me is on its Home Screen). What you get, and which kinds you choose, is as described in the twenty-fourth release. Nothing is switched on for anyone unless they choose it.
- **The iPhone app still needs its new build** from the App Store before it can receive notifications; the web version on a phone has what is here.

### Under the hood
- `js/push-config.js` now holds the public half of the browser key pair (a public key by design; the private half is only a secret on the `send-push` function, set by the owner in the Supabase dashboard). The `send-push` Edge Function (three files) was deployed to production, with JWT verification on; it answers 401 to a call without the scheduler's secret and 405 to anything but POST, which also shows that the browser push library loads with the keys. The `push_url` vault entry exists on both projects (the beta one had been set to the production address by mistake and was corrected before anything was queued).
- `tests/push-notifications.test.mjs`: the key check now accepts an empty key or a well-formed public key, and refuses anything else.

### Database
- No database change in this release.

### Known gaps, not changed in this release
- **No push has been delivered to a real device yet.** The first one will come from a person switching it on in a browser; whether the browser push library delivers from Supabase's runtime is proven only up to its loading.
- iPhone and Android app pushes need their own keys and builds (Apple key set up by the owner; Android needs a Firebase project).
- Everything listed under the twenty-fourth release's known gaps still stands.

---

## 2026-12-10 (twenty-fourth release) — a reminder day on Want to Try, "Plan it" fills one in, notifications on your phone, shared cards say atewithme.com, and the photo controls line up

### What changed for you
- **A reminder day on Want to Try.** When you add a dish or a place to your Want to Try list you can now pick a day ("Remind me on"). Each item on the list also has a bell to set, change or clear that day later. On that day, from 9 in the morning your time, 8w/me puts a note in your bell ("Today is the day: … is on your Want to Try list") once, and, if you have turned on phone notifications, sends a push. The item stays on your list until you mark it tried.
- **"Plan it" now does something.** On a birthday or anniversary card, "Plan it" opens Want to Try with the title filled in ("Anniversary dinner", "Birthday meal") and the day set to the occasion. Nothing is saved until you press "Add to the List", and you can change either one first. It used to open a blank entry.
- **Notifications on your phone and in your browser (you choose).** Profile has a new Notifications section: switch on push on this device, and choose what you hear about (Activity, which covers shares, reactions and your Want to Try reminders; gentle nudges; "on this day" memories), with quiet hours (21:00 to 08:00 by default). A push never names a dish or a person: it says "Someone reacted to your entry" and you open 8w/me to see who. Nothing is sent until you switch it on on a device.
- **The cards you share now say atewithme.com.** The picture you send from an entry, a trip or a year used to print the older address, atewithme.netlify.app, in the bottom corner and in the text that goes with it. Both now say atewithme.com. Cards you shared before keep the old address in the picture; both addresses open the same site.
- **Photo controls line up on a phone.** In the Photos & video sheet of an entry with two or more photos, the first photo's "Cover" label was shorter than the "Make cover" buttons beside it, so its arrows and caption box sat a little higher than the others. The Cover label now has the same height as the buttons, so the arrows and captions of every photo are in a straight row.
- **The iPhone app can now receive notifications** (it needs a new build from the App Store; see "iPhone app" below). The web version of the app on the phone picks up everything above without a new build.
- **Nothing was removed from your journal.** The Privacy Policy gained one line naming the push services of browsers and phones (see Known gaps).

### Under the hood
- Migration **054** (push: `push_devices`, `notification_prefs`, `push_outbox`, the queue trigger, the hourly nudge and memory generators and the `push-send` job) and migration **067** (below). The `send-push` Edge Function (`supabase/functions/send-push`) signs and sends the pushes; its keys (VAPID for browsers, an Apple APNs key for iPhone) are set by the owner as function secrets, never in the repository. Setup steps: `supabase/PUSH_SETUP.md`.
- Migration **067**: `wishlist.remind_on` (a date, 2000 to 2100) and `remind_sent_at`; a trigger so only the scheduler can say a reminder was sent (a person's write cannot set it, and a new date makes the item due again); the notification kind `wish_due` and its push text (activity category, no item name in the push); `generate_wish_reminders()` run at 17 minutes past every hour for open items due today in the person's own time zone from 09:00, once, not for a paused account or one waiting to be deleted; not callable by anyone signed in.
- App: `js/storage.js` (`remindOn`, `setWishReminder`), `wishlist.html` and `js/wishlist.js` (date field, bell editor, reminder tag, `?plan=&on=` prefill), `js/occasions.js` ("Plan it"), `js/notifications.js` (a card for `wish_due`), `profile.html` (push settings; Activity wording). Shell cache `atewithme-v12`, stylesheet 22, storage.js 16, wishlist.js 4, notifications.js 4, occasions.js 4.
- `js/share-card.js`: the address constants (pages ask for `share-card.js?v=4`). `css/style.css`: `.photo-cover-badge` is centred with the same 44-pixel floor as a button on a touch screen; measured in the demo at phone size: arrows at 413 pixels in all three columns (413, 413 and 395 with the fix taken away).
- iPhone app (`ios/`): the `@capacitor/push-notifications` plugin, `App.entitlements` with `aps-environment`, iPhone only (no iPad build), `ITSAppUsesNonExemptEncryption` false, the new icons and start-up screens, and the camera sentence the photo picker needs. Builds for the simulator. Android is unchanged and does not get the push plugin until its Firebase file exists.
- Tests: 864 in all; 861 pass, one is skipped, and the one that does not pass yet is the release-gate test, which waits for migrations 054 and 067 to be on production (`tests/wish-reminders.test.mjs` has 15 for the reminder feature; each was checked by breaking the code and seeing the test fail). Three older tests were brought up to date: the allowed outside addresses include atewithme.com, the photo-date test builds its fixed "today" inside the reader's own realm, and the iPhone promise test now allows the camera text while still forbidding location, contacts, and any camera use by the photo search.

### Database
- Migrations **054** and **067**, applied to the beta stage first and proven there with the 1,214-check run (none failed; one known, a knowledge-graph owner decision), then to production on 2026-12-10 after the plan was stated (054 first, then 067). Production's structure matched the beta stage afterwards (only the parked knowledge-graph objects differ), the counts of people, entries, shares and notifications were unchanged, and the new tables are empty. Nothing is sent until the push keys and the `push_url` secret exist. Undo steps are in each migration's header.

### Known gaps, not changed in this release
- **Nothing has been pushed to a real phone yet.** Push needs the keys the owner sets (see `supabase/PUSH_SETUP.md`); until they are set the switch does nothing, and reminders appear only in the bell.
- The Privacy Policy now names push services, but whether the Terms version should change for this has not been decided; nobody was asked to agree again.
- "Plan it" only adds to the list. Booking a table, by the person or by an AI agent, is a later feature that will attach to the same item.
- The Privacy Policy still says it applies at atewithme.netlify.app and atewithme.com; that wording is true while both addresses work.
- Everything listed under the twenty-third release's known gaps still stands.

---

## 2026-12-06 (twenty-third release) — Apple Maps and Google Maps name the restaurant, your photo's own date and place fill in, and Insights load a page at a time

### What changed for you
- **"Here" now names the restaurant with Apple Maps or Google Maps.** On an iPhone or iPad (and a Mac) 8w/me asks Apple Maps for the nearest food place within about 100 metres; on Android and everything else it asks Google Maps. If neither knows a place there, you get the street address as before. If a maps service cannot be reached, OpenStreetMap is used as before, so "Here" keeps working. At most 20 look-ups an hour and 60 a day per person (a meal uses one).
- **A photo's own date and place now fill in by themselves.** When you add a photo, 8w/me reads the date and place stored inside it, on your phone, and fills in the day of a new entry and the place of an entry that has none, with an **Undo** note. Where it would replace something you already chose or typed, it only offers "Use this date" / "Use this place". The hidden data itself is never uploaded; only the coordinates go to the place look-up above.
- **You will be asked to agree to the Terms and Privacy Policy again** (version December 6, 2026). The Privacy Policy now says plainly where a position is sent to name a place (Apple Maps, Google, or OpenStreetMap). It is the same two tick boxes as before, once.
- **For the admin:** Insights read a page at a time. People, the audit record and reports show 25 rows with "Show more", there is a search by name, the weekly table shows the last 12 weeks, and the Overview shows "Needs a look" counts.
- **Nothing was removed from your journal, and no other setting changed.**

### Under the hood
- A new function, `place-lookup`, holds the Apple and Google keys on the server; the app never sees them. It counts each look-up against the signed-in person (migration 066) so a script cannot spend the shared key, answers only with the nearest food place within 100 metres, and never passes a provider's own error text back.
- `js/geo.js` tries our function first and falls back to the OpenStreetMap chain of the previous release when the function is paused, has no keys yet, or cannot be reached. The look-up limit is on the admin's Rate limits page and cannot be switched off.
- Apple Maps and Google Maps data is shown to you and saved into your own entry as the place name and address. Their terms on storing place data are noted for the lawyer in `supabase/ops/DATA_MAP.md`; the function has a one-switch pause (`PLACES_ENABLED`) that sends everyone back to OpenStreetMap.
- Stylesheet version 21 on every page; the app shell cache is `atewithme-v11`.

### Database
- Migrations **064** (five read-only paged admin functions), **066** (the place look-up limit and its counter function) and **065** (the Terms version, which is what sends everyone to agree again): each proven on the beta stage first (1,123 checks, none failed), then applied to production before the app was pushed. 065 was applied last, straight before the push, because the live sign-up page of the previous app version is refused between the two.

### Known gaps, not changed in this release
- Apple Maps and Google Maps are used only once their keys are set on the server; until then "Here" uses OpenStreetMap exactly as in the previous release. Neither provider has been tried yet on a real phone at a real restaurant.
- Apple and Google both limit how long place data may be stored; saving a restaurant's name into your own journal is the use under review (see the note above). OpenStreetMap is the safe fall-back if that review says no.
- Reading a photo's place needs the photo to still carry its location; iPhone Safari often removes it, in which case only the date is used.
- AI photo reading can still be slow and sometimes answers "took too long"; the server-side fix is next.
- There is no backup of the production database.

### How it was checked
- 816 automated tests pass, including 23 for the place look-up function (provider order, limit, timeouts, no key or error text in any answer, Apple token signing with a real generated key) and 11 for the app side; deliberate breakages were each caught.
- The look-up function was deployed to the beta stage and answers correctly with no keys set ("not configured", bad input refused, signed-out refused). The paged admin lists and the limit were checked by the 1,123-check beta test run.
- Not checked: Apple Maps and Google Maps answers for a real restaurant (the keys are set by the owner after the deploy), and a real phone.

### If something looks wrong
- Netlify: Deploys, pick the earlier deploy (the twenty-second release), Publish deploy. To stop all place look-ups at once without a deploy, set the function secret `PLACES_ENABLED` to `false`. The migrations' undo steps are in their headers (065 undo puts the old Terms version back).

## 2026-12-06 (twenty-second release) — HEIC photos from newer iPhones open on a computer, "Here" names the restaurant, and Sign out on Profile

### What changed for you
- **HEIC photos copied from a newer iPhone now open on a Mac or PC.** Before, a photo from an iPhone 16 Pro that you copied to your computer was refused with "format not supported" (the same photo picked on the phone itself worked). It now converts. Photos picked on a phone behave as before.
- **The "Here" button names the place, not just the street.** It now asks for the nearest named place first (the restaurant, not the building), and falls back to the street address only if no name is known. If your phone does not share its position, or takes too long, the Where sheet now says so and says what to do (on an iPhone: Settings, Privacy & Security, Location Services, Safari Websites, While Using). Before, those messages were out of sight and "Here" just stayed as it was. The phone now gets 20 seconds to find your position instead of 10.
- **Profile has a Sign out button.** On a phone in the browser the sign-out icon in the top bar is hidden; it is now also on the Profile page.
- **Nothing was removed from your journal, and no setting changed.**

### Under the hood
- `js/labels.js`: after a "not supported" answer from the HEIC converter, the file is converted once more from a copy of its bytes in which the two link types the old converter cannot read (`auxl`, `cdsc`) are renamed; your original file is never changed.
- `js/geo.js`: the place lookup takes an option for the nearest named place (OpenStreetMap `layer=poi`), keeps the same one-request-a-second and stop-when-refused rules, and falls back to the ordinary address. Other pages keep their single ordinary request.
- `js/capture.js`: one shared function fills a place from a position for the Here button and the Where sheet.
- The code that reads a photo's own date and place (`js/photo-meta.js`) ships **switched off**: nothing is read and nothing is filled in. It goes on in a later release, together with the Privacy Policy sentence and a new Terms version that everyone agrees to again. The switch is one constant (`PHOTO_META_ON`) and a test refuses it being on without the Privacy Policy sentence.

### Database
- None.

### Known gaps, not changed in this release
- Reading the date and place from a photo is built but off (see above).
- "Here" uses OpenStreetMap's place data, which is thin for restaurants in some places and may name a neighbouring shop when your position is a few metres off. A better place source (Apple Maps) is being looked at.
- Not tried on a real phone: the HEIC fix only matters on a computer; "Here" needs your phone's location permission for the browser.
- AI photo reading can still be slow and sometimes answers "took too long"; the server-side fix is next.
- There is no backup of the production database.

### How it was checked
- 779 automated tests pass (1 skipped as before): 10 new ones for the HEIC retry (damaged files never throw, the retry happens once and only after "not supported"), 10 for the named-place lookup and the Here messages, and 26 for the photo reader. Deliberate breakages of the new code were each caught by a test.
- Four real HEIC files from an iPhone 16 Pro all converted in Chrome (1 to 4 seconds each) and the result was upright with the right colours. In the demo build, each Here message (refused, timed out, success with a name, success with no name) showed in the Where sheet.
- Not checked: a real phone, and OpenStreetMap's live answer for your own restaurant.

### If something looks wrong
- Netlify: Deploys, pick the earlier deploy (the twenty-first release), Publish deploy. Nothing in the database needs undoing.

## 2026-12-06 (twenty-first release) — Pure white and black, a calmer Stats page, and circle meals on Where should we eat

### What changed for you
- **The colours are now pure white in light mode and pure black in dark mode.** Before, light was a warm off-white and dark was a deep brown. Text and lines are neutral greys to match; the orange accents, the graph and your photos are unchanged.
- **Where should we eat:** tap a place to open it and see every meal your circle had there: the dish, the stars, who had it and why they liked it. The best dishes show on the closed card, and every card says where the suggestion came from. Dishes from people outside your circle are not shown yet.
- **Your patterns:** the month names now line up with the squares, and the squares no longer run past the end of the months.
- **"Who made it"** now says "Someone else" instead of "Something else".
- **Clean-up:** Skip and Merge take you back to My entries when nothing is left, and the "review clean-ups" badge goes away by itself once you have handled everything.
- **Food graph:** on a phone you can now drag the graph from a dot as well as from empty space, and the dots stay where they are (they used to slide around). The duplicate "AI insights" block on the Stats page is gone; "What your graph noticed" stays.
- **Smaller fixes:** the "what made it so good" box shows two lines so its hint wraps properly, the confirm-password hint is shorter, and AI error messages no longer name the AI provider.
- **For the admin:** Insights opens one section at a time (Overview, Growth, People, Usage, Safety, Accounts, Audit) and loads a section only when it is opened. Long lists show 25 rows at a time with a "Show more" button.
- **Nothing was removed from your journal, and no setting changed.**

### Under the hood
- Insights: each section fetches only its own numbers and keeps them for a minute (the Refresh button always asks again); signing in as admin now costs one overview call and the AI model status instead of about a dozen calls.
- One stylesheet change for the colours (all colour tokens in `css/style.css`, the page theme colour, the app shell background) and the stylesheet version moved to 18 on every page.

### Database
- None.

### Known gaps, not changed in this release
- AI photo reading can still be slow and sometimes answers "took too long"; the server-side fix is next.
- A HEIC photo copied from an iPhone to a Mac may be refused; I need an example file to reproduce it.
- Half-star ratings, reading the date and place from a photo, splitting dishes like "Gulab Jamun Muffin", and dishes from people outside your circle in Where should we eat are not built yet.
- The heat-map colours (orange and brown) are unchanged; alternatives are being chosen.
- Insights lists are still returned whole by the database and shown 25 at a time; database-side paging is the next step.
- There is no backup of the production database.

### How it was checked
- 730 automated tests pass (1 skipped as before), including 6 new ones for the Insights sections. In Chrome on the demo build the Insights sections each fetched only their own numbers, switching back within a minute fetched nothing, a 60-row list paged 25, 50, 60, and both colour themes were looked at on the Stats and Insights pages. Not seen on a real phone.

### If something looks wrong
- Netlify: Deploys, pick the earlier deploy (the twentieth release), Publish deploy. Nothing in the database needs undoing.

---

## 2026-11-21 (twentieth release) — The page no longer sits under the phone's clock

### What changed for you
- **In the iPhone and Android apps, the top bar and the page now start below the clock, the notch and the Dynamic Island.** Before, the logo and the "Get started" button were drawn underneath them. A soft frosted strip now sits behind the clock, so the page no longer slides under it when you scroll.
- **Nothing changes in a web browser or on a computer.** The new spacing is exactly zero wherever there is no status bar to clear, and every page was measured to confirm it.

### Under the hood
- One stylesheet change (`css/style.css`): a single "room for the status bar" value, used by the page, the top bar, the Explore menu and the side column of the entry page. It reads the phone's own value, and also the value the Android app supplies, because the Android web view reports its status bar that way.

### Database
- None.

### Known gaps, not changed in this release
- Checked in the iPhone simulator (the app pointed at a local copy) and in Chrome with a simulated notch on 6 pages; not yet seen on a real iPhone or on any Android phone or emulator.
- The space above the bottom tab bar on Android is not changed here.
- There is no backup of the production database.

### How it was checked
- 724 automated tests pass (1 skipped as before). In Chrome, with a simulated 59-pixel status bar, the top bar moved from 8 to 67 pixels and stayed below the bar while scrolling; with no status bar nothing moved. Six pages (entries, profile, new entry, where should we eat, agreement, help) all start below the bar. In the iPhone simulator the landing page and a scrolled page were compared before and after the change.

### If something looks wrong
- Netlify: Deploys, pick the earlier deploy (the nineteenth release), Publish deploy. Nothing in the database needs undoing.

---

## 2026-11-21 (nineteenth release) — A new logo

### What changed for you
- **8w/me has a new logo.** The wordmark on the sign-in page, the landing page and the headers, the small "8" mark (used on the memory graph), and the icon you get when you add 8w/me to a phone's home screen are the new artwork, in light and dark.
- **Nothing else changes.** Every picture is the same size on screen as before, so no page moves. Your journal, entries, photos and settings are untouched.
- **If you already added 8w/me to your home screen**, the old icon may stay until you remove it and add it again; your phone decides when it refreshes.

### Under the hood
- Nine image files replaced, with the same pixel sizes as the old ones; no code, database or setting changed.

### Database
- None.

### Known gaps, not changed in this release
- The Android and iPhone apps still carry their old icons and start-up screens; they are rebuilt separately.
- There is no backup of the production database.

### How it was checked
- Every new file has the same pixel width and height as the file it replaces. The sign-in page was opened in light and dark in Chrome and the new wordmark showed in both. The automated tests run by the push gate pass.

### If something looks wrong
- Netlify: Deploys, pick the 2026-11-16 deploy, Publish deploy. Nothing in the database needs undoing.

---

## 2026-11-16 (eighteenth release) — Every stored photo and file is now checked, and a picture's hidden details are removed

### What changed for you
- **Nothing you use changes.** Your photos look exactly the same, in the same place, at the same size on screen. Photos you add in the app were already redrawn on your phone before they were sent, which drops the camera's hidden details; that is unchanged.
- **Every stored file is now checked by what it really is.** Every ten minutes the server looks at the first bytes of files that have not been checked yet. A file that is not a picture, PDF, Word file or plain text, whatever label it was uploaded under, is removed. The app can never produce such a file, so no one using the app is affected.
- **Hidden details are cut out of pictures that still carry them.** A JPEG or PNG with a camera's Exif block (which can hold the exact GPS position and the device), IPTC, XMP, comments or text chunks is rewritten without them. The picture's own data is copied untouched, so it looks identical, and a photo's rotation is kept so it does not turn sideways.
- **What this found on our own files:** of the 22 files already stored, 15 were pictures that still carried Exif and IPTC details. They were cleaned in the first two runs. Nothing was removed.

### Under the hood
- The check never deletes over a doubt: a picture it cannot read to the end is left as it is and written to the log. A run that would remove more than five files stops and flags itself. A file replaced later is looked at again.
- The log of what was found in each file cannot be read or changed from the app, and goes with the person when an account is erased.

### Database
- Migration 057, applied to production on 2026-11-16 before this release: the check log, the list of files waiting, and a job that runs every ten minutes. It reuses the settings of the daily deletion job, so nothing new was set. The new `check-uploads` function was deployed to the same project just before it. Additive; undo steps are in the migration file.

### Known gaps, not changed in this release
- **HEIC pictures are checked but not cleaned** (the app never makes HEIC). Two such files from September are stored, and their hidden details stay for now.
- Plain text and Word files are checked only loosely (no binary content; the Word signature).
- A file is judged within about ten minutes of upload, not at the moment it arrives.
- There is no backup of the production database.

### How it was checked
- 35 byte-level tests of the checker, with 10 deliberate breaks of it, each caught. The beta database passed 879 access checks with 0 failures (32 new for this), with 8 deliberate breaks of the migration caught.
- On the test copy through the real storage service, as a throwaway test user: a web page uploaded as a JPEG was removed, a raw photo lost its GPS, a PNG lost its text, a clean photo and a PDF were left byte for byte, and a cut-off picture was kept. In Chrome a cleaned photo had the same size and identical pixels as the original.
- On production, after the migration and the function: the five function bodies equal beta's, the table is closed to the app, the functions are callable only by the service, and people, meals, shares and files are unchanged. The first three scheduled runs went through all 22 files: 5 already clean, 15 cleaned (read again by the next run and found clean, so nothing is rewritten twice), 2 HEIC noted, 0 removed, 0 errors; nothing is waiting any more.

### If something looks wrong
- The site itself did not change in this release, so there is nothing to roll back in Netlify. To stop the check: undo steps at the top of migration 057 (the first line unschedules the job). A cleaned picture cannot be turned back into its original, by design.

---

## 2026-11-11 (seventeenth release) — The admin work moves to its own account

### What changed for you
- **Nothing you use changes.** Your journal, entries, photos, sharing and settings work exactly as before.
- **The admin pages now belong to a separate admin-only account.** That account has no journal: it cannot add an entry, a photo, a trip, a wishlist item, a reaction or a block, cannot share or be shared with, cannot invite or be invited, and cannot use the AI helper. After signing in it lands on the admin pages only, and every other page sends it back there.
- **The owner's own journal account is an ordinary account again.** It no longer has any admin power.

### Under the hood
- The rule lives in the database, so no older copy of the app and no direct call to the service can get around it. It reads the admin list itself, so even an admin who has typed only the password (when the second step is switched on) is refused.
- The demo site now opens as an ordinary person; adding `?demo=admin` to a link shows the admin account.

### Database
- Migration 055, applied to production on 2026-11-11 before the app: the guard on nine tables, two rules on the photo store, and the new admin account added to the admin list.
- Migration 056, applied the same day right after: every other admin removed, only while the new account is on the list. Production has exactly one admin; 30 people and 82 meals are unchanged.

### Known gaps, not changed in this release
- The admin statistics still count the admin account as one person.
- An account that already holds content can still be made an admin; nothing is deleted, it just cannot add more.
- There is no backup of the production database.

### How it was checked
- The beta database passed 915 access checks with 0 failures, including 28 new ones (the same action is accepted for an ordinary person as a control, the half-signed-in admin is refused, and both data steps were run as written and rolled back); three deliberate breaks of the migration were each caught.
- Automated tests and 26 browser walk-throughs pass, including a new admin-account walk-through.
- On production, after the migrations: the trigger, function and photo-rule fingerprints equal beta's; the guard function cannot be called by anyone outside; people and meals unchanged.

### If something looks wrong
- Netlify: Deploys, pick the earlier one, Publish deploy. The migrations' undo steps are in their headers (056's puts the owner's account back on the admin list).

---

## 2026-11-10 (sixteenth release) — Your profile no longer asks for a home address, family names, or the year of a birthday

### What changed for you
- **The profile asks for less.** For a birthday and an anniversary it asks only for the **month and the day**, never the year. It no longer asks for a **home address**, and it no longer asks for the **names or dates of a spouse, children or other family**. If you want a spouse or a child in a meal, add them like anyone else: type a name on that meal, pick a contact, or share the meal with them.
- **What was saved before is gone.** Today every saved home address and its place on the map, every family list, and the year of every birthday and anniversary were removed from our database. This cannot be undone. The names you typed on individual meals under “who you ate with” are kept, and the month and day of your birthday and anniversary are kept.
- **Quick Log no longer guesses “home”** for a meal.
- **A meal that was linked to a saved family member** no longer shows that link. The names typed on the meal stay.
- **The Privacy Policy, the profile page and the help text now say the same thing.** The policy and its date are unchanged: this change only collects less.

### Under the hood
- The database itself keeps to the rule, so an older copy of the app that is still open in someone’s browser cannot bring any of this back: a birthday or anniversary is always saved with the placeholder year 2000, and the home address, its position and the family list are never kept.
- The separate family table is removed, together with the functions behind it.

### Database
- Migration 051, applied to production on 2026-11-10, before the app. It was built and tested on 2026-10-29 and held back until now. It removed the saved data once (19 home addresses, 4 family lists, 8 birth years, 5 anniversary years and 2 meal links) and keeps the rule from now on.

### Known gaps, not changed in this release
- The now-unused columns still exist in the database, always empty. They will be dropped in a later step once this version of the app is live everywhere.
- A copy of the app that is still open in a browser may show an empty family list and address until it is reloaded.
- There is no backup of the production database, so the removed data cannot be brought back from anywhere. A lawyer’s read of the Terms and the Privacy Policy is still to come.

### How it was checked
- 682 automated tests pass (1 skipped, 0 fail) and 25 browser walk-throughs, including 24 new database checks for this change. The beta database passed 817 access checks after the migration.
- On production, after the migration: 0 home addresses, 0 family lists, 0 birth or anniversary years and 0 meal links remain; the month and day of all 8 saved birthdays are kept; the number of people (29) and meals (82) did not change; the two rules are identical to the ones tested on beta.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). The data that was removed cannot be restored; the undo steps at the top of migration 051 only switch the rule off.

---

## 2026-11-07 (fifteenth release) — Updated Terms (you will be asked to agree once), where 8w/me is offered, and Sign in with Google (built, not switched on yet)

### What changed for you
- **You will be asked to agree to the Terms again, once.** The Terms and the Privacy Policy were updated (they are dated November 7, 2026). The next time you open 8w/me you will see “Before you continue”: tick that you are 18 or older and that you agree, and carry on. Nothing in your journal changes.
- **What the update says.** 8w/me is offered in some countries only, and you confirm you are not in a place under United States sanctions. Where the age of adulthood is higher than 18, you must be at least that age. The Privacy Policy now names the authority you can complain to in the United Kingdom and Switzerland, and covers Canada, Australia, Singapore, Malaysia and the United Arab Emirates.
- **Where 8w/me is offered for now:** the United States, Canada, the United Kingdom, Australia, Switzerland, India, Singapore, Malaysia and the United Arab Emirates. From anywhere else the home page and the app show a short “not available in your country yet” page. The Terms, the Privacy Policy, the Contact page and the page about deleting your account stay open to everyone, and you can always write to us to export or delete your data. Your country is worked out from your internet address, so a VPN can change what you see.
- **Sign in with Google is built, but not switched on yet.** You will not see a button until it is. When it is on, you tap “Continue with Google”, Google checks who you are, and you answer the same “Before you continue” question. No password and no confirmation email.
- **The iPhone app: “Find meals in my photos” now starts properly.** The website is unchanged.

### Under the hood
- A small check at the edge of the website sends visitors from countries we are not offered in to one plain page. If it cannot tell where a visitor is, or anything in it goes wrong, the visitor is let in; there is an off switch.
- Sign in with Google uses the phone’s own browser in the apps and a one-time code with a proof key, so a link caught by other software is useless to it. The button appears only when the project has Google switched on.
- The iPhone and Android apps carry two small extra Capacitor plugins and a link of their own for coming back from Google.

### Database
- Migration 052, applied to production on 2026-11-07 before the app: lets an account made through Google (or Apple, later) pass the sign-up check; the person confirms their age and the Terms right after.
- Migration 053, applied to production on 2026-11-07, just before the app: moves the Terms version to November 7, 2026. For about a minute between this step and the app going live, creating a new account by email could have failed; trying again worked.

### Known gaps, not changed in this release
- Sign in with Google is not switched on in production yet (it needs a Google client and two settings in Supabase). Apple sign-in is not built, and needs the Apple developer account.
- The country check goes by internet address, so it can be got around, and it covers the website and the apps’ pages, not the database itself. The app stores’ country lists are set separately in each store.
- The iPhone and Android apps have been tried in the simulator and built, not on a phone, and nothing has run against a real Google sign-in yet.
- The database does not yet stop an account that has never agreed from saving things (the app always asks first). A lawyer’s read of the Terms and the Privacy Policy is still to come.

### How it was checked
- 668 automated tests pass (1 skipped, 0 fail), including 33 new ones for the country check, Google sign-in and the Terms version, and 25 browser walk-throughs. Each of the new checks was shown to fail when the code it guards is deliberately broken.
- The country check was run in Netlify’s own local runtime with the country set to China (the app pages show the “not available” page; Terms, Privacy and Contact open) and to India (everything opens).
- The beta database passed 828 access checks after both migrations, and a real sign-up on the beta stage was refused with an old Terms version and accepted with the new one. The Google sign-in flow was walked through in the iPhone simulator with a stand-in for Google.

### If something looks wrong
- A person who should be let in sees the “not available” page: in Netlify’s site settings set the environment variable COUNTRY_GATE to off and redeploy, or restore the previous deploy (Deploys, pick the earlier one, Publish deploy).
- To go back to the old Terms version: restore the previous deploy and run the undo step at the top of migration 053 (it puts the old date back).

---

## 2026-11-06 (fourteenth release) — "Find meals in my photos" is ready for the iPhone app too (the website looks and works as before)

### What changed for you
- **On the website and the installed web app, nothing you will notice.** The "Find meals in my photos" page and card only appear inside the phone apps.
- **The same feature, now also for the iPhone app (test builds only; there is no App Store version yet).** Your iPhone asks for access to your photos only when you tap the button, and you can share all of them, only some, or none. 8w/me looks through your recent photos on your phone with the food recognition built into iOS, groups the ones that look like food into meals, and shows them to you. Only the photos you tick are added, each meal as a draft with the date, the time of day, the meal type and, if the photo has one, the place.
- **Nothing is sent anywhere while it looks,** and no AI service is used for it. Photos that live only in iCloud are skipped while looking.
- **The page now speaks to both phones:** where to change the photo access later is named in the words of your phone (the iPhone Settings app, or Android settings).
- **The Privacy Policy says iPhone as well as Android** in the one sentence about this. It is wording only: the "Last updated" date and the version did not change, so nobody is asked to agree again.

### Under the hood
- The iPhone project was added to the repository. It is not published anywhere and changes nothing on the live site.
- The page remembers which photos it has dealt with using text ids on iPhone (numbers on Android).

### Database
- None. No migration in this release.

### Known gaps, not changed in this release
- The iPhone version has been built for the simulator only: it has not been tried on a phone, and how well it spots food in real photos is not measured. The same holds for the Android version.
- The iPhone app has no icon of its own yet, is not signed, and is not in TestFlight or the App Store.
- Google Play may ask for the system photo picker instead of the broad photo permission; that fallback is not built.

### How it was checked
- 635 automated tests pass (1 skipped, 0 fail), including new ones that check the iPhone code has no network or AI code, uses the food recognition on the phone and is registered. The iPhone app compiles for the simulator.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). No database change needs undoing.

---

## 2026-11-06 (thirteenth release) — Android app: find meals in your photos (the website looks and works as before)

### What changed for you
- **On the website and the installed web app, nothing you will notice.** The new page and the card on the journal page only appear inside the Android app.
- **In the Android app (test builds only; it is not in the Play Store yet), a new "Find meals in my photos" card** on the journal page. Android asks for access to your photos only when you tap the button, and you can share all of them, only some, or none. 8w/me looks through your recent photos on your phone, groups the ones that look like food into meals, and shows them to you. Only the photos you tick are added, each meal as a draft with the date, the time of day, the meal type and, if the photo has one, the place. Photos you leave unticked are not offered again.
- **Nothing is sent anywhere while it looks,** and no AI service is used for it. The recognition model is part of the app and works with no internet.
- **The Privacy Policy has one more sentence about this.** It is wording only: the "Last updated" date and the version did not change, so nobody is asked to agree again.
- **The Android app now opens https://atewithme.com** (it used to open the older atewithme.netlify.app address; both show the same site).

### Under the hood
- The offline file list moved to version 8 (the new page and its two scripts), and the page-security rules were regenerated for the new page.
- Tools for a hosted test copy of the site were added to the repository. They are not used and change nothing on the live site.

### Database
- None. No migration in this release.

### Known gaps, not changed in this release
- The photo feature has not yet been tried on a real phone, and how well it spots food in real photos is not measured.
- Google Play may ask for the system photo picker instead of the broad photo permission; that fallback is not built.
- The iPhone app does not exist yet. Nothing else in the Android app changed.

### How it was checked
- 633 automated tests pass (1 skipped, 0 fail), including 13 new ones that check the photo rules and that the looking has no network or AI code. The Android test build compiles.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). No database change needs undoing.

---

## 2026-10-27 (twelfth release) — atewithme.com, sign-up and password-reset emails that reach everyone, and a contact address that is not a personal inbox

### What changed for you
- **8w/me now has its own address, https://atewithme.com.** The older atewithme.netlify.app address opens the same app.
- **Sign-up confirmation and password-reset emails now reach anyone,** from noreply@atewithme.com. Before today they reached only the owner's own team, so a new person could not confirm an account and nobody could reset a forgotten password. The reset link opens the "Set a New Password" page.
- **The contact address is hello@atewithme.com** on the Privacy Policy, the Terms, the Contact page, the "Delete your account" page and the security contact file. This is wording only: the Terms' "Last updated" date and version did not change, so nobody is asked to agree again.
- **The sign-up page no longer asks the database whether an address may be used before it tries.** A throw-away address is still refused, with the same sentence, by the sign-up service itself.
- Everything else looks and works as before.

### Under the hood
- Email: the domain's records are on Cloudflare, outgoing mail goes through Resend with the domain verified (SPF, DKIM and a DMARC record that only monitors for now), and mail sent to any address at the domain is forwarded to one inbox. These were settings changes made on 2026-10-27, not part of the code deploy.
- Two old site archives were removed from the code repository (the live site already refused to serve them), and a test now fails if an archive or a database dump is ever added again.

### Database
- **Migration 050**, tried on the beta stage first and applied to production on 2026-10-27, before this app change. It removes one function (`email_domain_allowed`) that anyone could call without signing in to ask whether an email domain is blocked. Production's rules, functions, triggers and grants matched the beta stage afterwards, and the counts of people, entries, shares, invitations, notifications and trips were unchanged.

### Known gaps, not changed in this release
- No backups yet (free plan), no bot protection on sign-up, and an administrator still uses the same login as the owner's journal.
- The email sending limits are not yet set for a busy day: the free sending plan allows 100 emails a day.
- A real sign-up confirmation email has not yet been tried by a person; the password-reset email has.

### How it was checked
- 806 access checks pass on the beta stage (0 fail); putting the removed function back in four different ways was caught each time. 607 automated tests pass.
- A password-reset email was sent to a real inbox on the beta stage and again on production: it arrived from noreply@atewithme.com and its link opened the "Set a New Password" page.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). Migration 050's undo (it recreates the function) is in its header; the old app version works with or without the function.

---

## 2026-10-22 (eleventh release) — Adults-only sign-up with your agreement on record, help and deletion pages, safer deleting, and checks that grow with the app

### What changed for you
- **New accounts say they are 18 or older and agree to the Terms and Privacy Policy.** Two boxes at sign-up, unticked; people who already have an account see a short agreement page once. The Privacy Policy, the Terms and a Contact page are linked from every page.
- **A Help page, a public "Delete your account" page and a security contact** (`.well-known/security.txt`). Deleting still starts a 30-day countdown; the instructions now say exactly what to press to cancel.
- **Deleting an account now leaves nothing of you behind:** the invitations you sent or accepted, photos left over from entries you had deleted earlier, and the notifications other people received with your name are removed. Photos of an entry you delete are removed within a week.
- **An invitation sent to an email address now works only for that address.** (An invitation sent to a phone number still works for whoever opens the link, because a text message cannot be tied to an account.) If you open one meant for another address you are told so.
- **Sharing with someone who has paused their account is refused**, as it was always meant to be.
- **Throw-away email services are not accepted at sign-up.**
- **The app opens with no connection after the first visit** (all your pages are saved on the phone, not just a few), and the app no longer depends on an outside network for its main library (it is served from the app's own address).
- **Easier to use with a screen reader and on small screens:** every text box is named, headings follow the outline, and small links and buttons have a larger touch area (nothing moved).
- **Importing a backup only adds and updates; it never deletes**, refuses very large or broken files, and says what it skipped.
- **Map lookups follow OpenStreetMap's usage rules** (one a second, remembered, and a pause if it asks us to slow down).
- **Pages open faster and use less data.** Moving between pages used to download your whole journal again each time. Now your phone or browser keeps a temporary copy while you are signed in and downloads again only when something changed; photo links asked for on one page are reused on the next, so pictures you have already seen come from the phone. The copy stays on your device and is removed when you sign out or after about half an hour without use. What the pages show is exactly the same.
- **Removing a family member now removes them from your meals too.** Before, the meals that listed them kept an invisible reference; now the reference goes with the person you remove, and a meal can only list your own family members. Nothing you see changes, and meals do not move in your journal.
- **A second step for the admin login.** The admin can set up an authenticator app from Insights and then switch on a requirement: with it on, the admin screens, the admin functions and the manual account-deletion run all need a sign-in that has given the six-digit code, so a stolen password alone does nothing. It is off until the admin switches it on, and it cannot be switched on without an authenticator set up. Everyone else signs in exactly as before.
- **A warning when the AI model is gone.** If Google retires the AI model the app asks for, Insights shows a red line (since when, and whether a fallback model is covering) instead of the owner hearing about it from a person; it clears itself once the model answers again.
- **An AI request that Google could not answer no longer uses up one of your five a day.** If Google is down, over its own limit or no longer has the model, the request is given back; a request that timed out or was refused as a bad request is still counted.
- **For the admin:** Insights shows "Signs of abuse" (bursts of shares, invitations or entries, waves of new accounts from one email domain, people reported or blocked by several others) and "What admins did", a record that cannot be edited.
- Everything else looks and works as before.

### Under the hood
- The daily clean-up also removes photo files that no entry points to (never newer than 3 days, and it refuses to run if the list looks wrong).
- The AI key is sent to Google in a header instead of the web address; the AI model name can be changed from a setting without a deploy, with an optional fallback model; the two server functions answer only the app's own addresses.
- The admin "Did they come back?" report no longer slows down as people join (it took 19 seconds at 1,500 people; now 0.05), and finding your connections and look-alike meals no longer depends on how many people the whole app has (500 ms at 3,000 people; now 2 ms). The database was tested at 5,000 people and 100,000 entries with every measured screen inside its time budget.
- Family members have a real table behind the profile (a link to the person, erased with them); the app reads and writes the list exactly as before.
- One small database question (`journal_digest`) tells a page whether the saved copy of the journal is still current (15 ms for an ordinary person, 0.4 s for someone with 15,000 meals).
- An append-only record of admin actions; a list of every database function a signed-in person can call is pinned by the tests.

### Database
- **Migrations 038 to 049**, each tried on the beta stage first and applied to production on 2026-10-22, in order, before this app change. Production's rules, functions, triggers and grants matched the beta stage afterwards, and the counts of people, entries, shares, invitations and notifications were unchanged. 038 makes the database refuse a sign-up without the age and Terms confirmation: the app change must follow straight after.
- The two server functions (`run-scheduled-deletions`, `gemini-proxy`) are redeployed with their new files.

### Known gaps, not changed in this release
- No backups yet (free plan), no bot protection on sign-up, sign-up and password-reset emails reach only your own team until a sender is set up, and an administrator still uses the same login as the owner's journal.
- The export covers entries and profile only; photo files are not in it.
- Sign-in alerts are not built, and a second factor for ordinary people is not offered: it would need the same insistence on every table and function, not only a screen.
- A person with many thousands of entries still has the whole journal loaded in the browser on each page; it is now downloaded only when it changed, but a very large journal can still be slow on an old phone.

### How it was checked
- 805 access checks pass on the beta stage (0 fail); breaking the new rules on purpose in many ways was caught every time. 604 automated tests pass, and 24 browser flows were driven in a real browser. A probe of the real beta service signed in as a stranger, an ordinary person and an admin and tried to reach what they must not (all refused). A real browser looked at every page at phone, tablet and desktop width.
- The real sign-up service refused two throw-away addresses on the beta stage; the daily clean-up was run against real stored photos there.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). The migrations' undo steps are in their headers (undo 049 first, down to 038); 038's undo also needs the app rolled back first, or sign-ups break.

---

## 2026-10-20 (tenth release) — A clear message when a photo can't be shown, invitations and unanswered shares expire, and a limit on how fast anyone can go

### What changed for you
- **A photo that can't be shown now says so, and you can try again.** If a photo's file is missing or its link stops working, the entry page shows "This photo can't be shown right now" with a **Try again** button where the picture would be (the big photo and each one under More photos), instead of an empty box. If the file really is gone it says "This photo is no longer available". When you edit an entry, such a photo shows as a tile you can remove. In lists, rankings, trips and your year it looks like an entry with no photo. A video or recipe file that can't be opened is named instead of offered as a download that goes nowhere. Photos that work look exactly as before.
- **Invitations now expire after 30 days, and a shared entry nobody has answered is removed after 60 days.** If you open an invitation link that has expired, you are told so and can ask for a new one. A request in your bell that has expired or been withdrawn says "This request is no longer available" instead of "Something went wrong". The person who sent a request is not told when it expires, and can share again; your invitation list shows "expired — send a new request". Entries someone has accepted never expire.
- **There is now a limit on how fast one person can go.** It is far above anything done by hand (for example 1,000 new entries an hour, 60 reactions an hour, 20 new people a day) and exists to stop scripts and spam. If you ever reach it you will see "You're going a little fast. Wait a few minutes and try again." Importing a journal that reaches the limit stops cleanly, says how far it got, and importing the same file again skips what is already in.
- **For the admin:** a new **Rate limits** page (from Insights) shows every limit and the two expiry times, lets you change, switch off or reset each one, and keeps a log of who changed what.
- Everything else looks and works as before.

### Under the hood
- **The date a share, invitation or report was made is now set by the database,** not by the app, so back-dating one can no longer dodge the daily limits.
- **A signed-in person can no longer write notifications of any kind or any text.** They can write only their own reminders, and afterwards change only whether one is read. This closed a hole found while testing the limits: someone who already knew the id of another person's private entry could have written a forged notice for themselves and been handed that entry, and any signed-in person could put a notice into another person's bell. Entry ids are random, so it needed an id to have leaked; a check of production found no sign it was ever used.
- A nightly clean-up (03:37 UTC) removes expired waiting shares and marks expired invitations.

### Database
- **Migrations 035, 036 and 037**, each tried on the beta stage first (492 checks pass, 0 fail, 1 already-known) and applied to production on 2026-10-20, in that order, before this app change. Production's rules and functions matched the beta stage afterwards, and the counts of people, entries, shares, invitations and notifications were unchanged. The closed notification hole and the date stamping have been live since then; the limits have been enforced since then at the starting numbers.

### Known gaps, not changed in this release
- The limits count in fixed hours and days, so a person can do up to twice the number across the boundary. They count per account, so many fake accounts each staying under them needs sign-up bot protection, which is not in place yet.
- Photo uploads are limited by size, not by number of files.
- The nightly clean-up runs once a day, so the card of an expired request can stay in the bell for up to a day (it can no longer be accepted).
- Nothing removes dead photo references by itself (an owner removes them in the editor), and a trip's "meals with no photo" note still counts an entry with a dead photo as having one.
- The other items from the launch-readiness review (sign-up email, privacy policy and terms, backups, bot protection and more) are still open.

### How it was checked
- 492 access checks pass on the beta stage; breaking each protection on purpose in 23 ways was caught every time.
- 383 automated tests pass. The entry page was driven against demo data in four photo situations (every file gone, one of three gone, a link that fails at first and then works, a picture that will not load); seven pages with working photos were compared with the previous version: the same markup and the same layout.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy); the previous version works with the new database. The migrations' undo steps are in their headers (undo 037 first, then 036, then 035).

---

## 2026-10-20 (ninth release) — Only your connections can see you, sign-out that keeps your work, and stricter pages

### What changed for you
- **Nobody can browse a list of the people on 8w/me any more.** You see yourself and your connections only: people you have an accepted share with (either way), someone waiting for your answer, and people you blocked, muted or always accept (so you can still undo it). Everyone else is simply absent.
- **Sharing with someone new is a request to connect.** In the share picker, choose **Share with someone new**: pick a person from your phone's contacts (where the browser allows it) or type a phone number or email, and the invitation is the request. When they follow the link, or later sign in with that email, it arrives in their bell like any other share, with **Accept**, **Always accept**, **Decline** and **Decline and block**; nothing is readable until they accept. Someone who already always-accepts you gets it accepted straight away; a blocked or muted pair gets nothing. You can invite at most 20 new people a day (5 in a brand-new account's first day).
- **Being signed out after 15 minutes away no longer loses your work.** The limit is unchanged, but the entry you were typing is saved as a draft first, and after you sign in again you land on the same page.
- **After signing in you go to the page you came from,** not always the journal.
- **The AI limit message now says when your allowance comes back in your own time** (for example "8:00 PM today") and what still works meanwhile.
- **The fonts now come from 8w/me itself.** Nothing looks different; your browser no longer contacts Google to draw the page.
- Everything else looks and works as before. People you already share with are still connected, so the share picker still lists them.

### Under the hood
- **Text people type is shown strictly as text on every page.** There is now one shared helper for it, and an automatic check that reads every page script and fails if any value is put into a page without being made safe (it found and closed a few answers, such as cuisine, type of place and what you liked, that were not). The look of 17 pages was compared before and after on demo data: identical.
- **Browser protections on every page:** the page may only run its own scripts and the two libraries it loads (each now pinned to an exact version with an integrity check), may not be framed by other sites, and may use the camera, microphone and location only for itself.
- **The database check that runs before changes now uses the test kit kept in the repository**, not a hand-installed copy.

### Database
- **Migration 034**, tried on the beta stage first (341 checks pass, 0 fail, 1 already-known) and applied to production on 2026-10-20 before this app change: the people directory shows only you and your connections; an invitation creates an offer instead of granting access; only a confirmed email address collects invitations sent to it; a daily limit on invitations. Existing shares stayed accepted, and the counts of people, entries, shares and notifications are unchanged.

### Known gaps, not changed in this release
- The contacts picker works only where the browser offers it (Chrome on Android today); elsewhere you type the number or email.
- There is no published contact address yet for appeals or for reports made outside the app.
- The other items from the launch-readiness review (sign-up email, privacy policy and terms, backups, bot protection and more) are still open.

### How it was checked
- 341 access checks pass on the beta stage, including that a stranger sees nothing of anyone else in any table or view a signed-in person can read. After the migration, production's rules and functions matched the beta stage.
- 330 automated tests pass. Every page was driven against demo data with attack text in every free-text field: nothing was drawn as page markup. With the browser protections on, all 30 pages loaded with no blocked request, and a real iPhone-format photo was converted.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). If the directory change itself must be undone, the undo steps are in the header of migration 034, and the previous app version must be restored first.

---

## 2026-10-17 (eighth release) — You decide who can share with you, and a leak of where and when people eat is closed

### What changed for you
- **A share from someone new is now a request, not a surprise.** If a person you have not accepted before shares a meal with you, the bell shows "*Name* wants to share a meal with you" (their name only, never the dish) with four choices: **Accept**, **Always accept from them**, **Decline**, or **Decline and block**. Until you accept, they can read nothing of yours and you can read nothing of theirs. Declining is silent: they are never told, and sharing the same entry again does nothing.
- **People you already share with are set to "Always accept", so nothing changes for them.** Your profile page lists them, with a button to go back to "ask me each time".
- **Changed your mind later?** On a shared entry you can **Hide** it, **Mute** the sender (their shares disappear and stop notifying you, without them knowing) or **Block** them (everything a mute does, plus every share between you is removed, they cannot share with you again and cannot find you in search). You can also **Report** someone with a reason and an optional note. Blocked, muted and always-accept people are listed on your profile page, each with an undo.
- **A limit on new people.** One account can start sharing with at most 20 different people a day (5 in its first day). Sharing more entries with someone you already shared with today does not count.
- **Finding people to share with is a search.** Type two or more letters of a name and up to 20 matches appear; the picker no longer loads everyone.
- **Entries must make sense.** A rating is 1 to 5, dates are real, and text fields have generous but fixed lengths (for example a dish name up to 500 characters), so a stray value can no longer break the stats pages. Anything you could normally type still saves.
- **Deleting your account now really happens on time.** Thirty days after you ask, a daily job at 00:00 UTC (the admin button remains as a backup) erases the account, and an entry you shared passes to the first person who had accepted it.
- Everything else looks and works as before.

### Under the hood
- **A privacy leak is closed.** The helper that spots "the same meal logged twice" used to show the place, date and map position of *every* entry a person had, to anyone they had shared even one meal with (and the other way round), whether or not they had accepted it. It now shows another person's entry only when it looks like one of your own (same place, within a day), and never across a block or a mute. Duplicate warnings for genuine matches work exactly as before.
- Photos are also unreadable until a share is accepted, and a block removes the "loved it" reactions between the two people.
- Reports go to a queue only an admin can read, where an admin can dismiss one or pause the reported person's sharing.

### Database
- **Migrations 029 to 033**, each tried on the beta stage first, then applied to production on 2026-10-17 before this app change: the daily deletion job and its run log (029); allowed values and length limits (030, applied earlier the same day); block, mute, report and the daily limit on new people (031); accept-first sharing (032); the narrower duplicate helper (033). Existing shares stayed accepted, and the entries, people and photos are unchanged.

### Known gaps, not changed in this release
- There is no published contact address yet for appeals or for reports made outside the app.
- Anyone signed in can still look a person up by typing their name; whether to narrow that is a separate decision.
- The first automatic deletion run is tonight; nobody is due, so it will simply log that it found nothing.
- The other items from the launch-readiness review (sign-up email, privacy policy, backups and more) are still open.

### How it was checked
- 288 access checks pass on the beta stage (0 failed, 1 already-known), covering every rule above, including that a pending offer shows nothing, that a one-request bulk share cannot slip past the daily limit, and that the duplicate helper hides entries that do not look like yours. After each migration, production's rules and functions matched the beta stage and the counts of entries, people, shares and photos were unchanged.
- The place-matching rule in the database was compared with the app's own on 38 names and 1,444 pairs: identical.
- 289 automated tests pass; the whole flow was driven in the app against a fake server, and the deletion job was run end to end on the beta stage.

### If something looks wrong
- The previous app version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). Each migration's undo steps are in its header.

---

## 2026-10-16 (seventh release) — Photo rules, a consistent "no photo" look, and clearer delete screens

### What changed for you
- **Photos: JPEG, PNG or HEIC only, five per entry** (it was six). If you pick another kind of file, the app now says so instead of quietly ignoring it. Photos you already added are untouched.
- **Videos can no longer be uploaded, only linked.** Paste a link to a video instead. Videos that were already uploaded still play.
- **One "no photo" look everywhere.** While you are making or editing an entry the empty spot says "Add Photo"; anywhere you are only looking at an entry (My Entries, trips, the entry page, Ranking, On This Day) it says "No Photo". The guessed food emoji are gone.
- **Delete screens say exactly what happens.** If you delete your account, an entry you shared passes in full (text, photos and any companion names) to the first person you shared it with. The profile and paused-account screens now say that plainly, and that person gets a notification that the entry is now theirs.
- **The landing page is more careful.** It says "Delete any time — 30 days to change your mind", no longer promises "no ads", and its small buttons are bigger on touchscreens.
- Everything else looks and works as before. Nothing about who can see what has changed.

### Under the hood
- **Photo storage now has rules of its own, not just the app's.** Each stored file may be at most 2 MB and only the kinds above (plus PDF, Word and text for the "attach a file" box) are accepted; each person's photos are capped at 250 MB in total. Before this, only the app held back oversized or odd files, so anything bypassing the app was unchecked.
- **A file the browser cannot name** (some Word and HEIC files) is now labelled from its extension so the new rules do not wrongly turn it away.
- **Internal working documents and two old source archives are no longer downloadable from the site.**

### Database
- **Migration 028** (applied to the beta stage first, then to production on 2026-10-16, before this app change): the photo storage limits above. Deleting or viewing photos is unchanged, and someone at the 250 MB cap can still delete to make room.

### Known gaps, not changed in this release
- On the beta stage the storage service's own refusal of an oversize or wrong-type file could not be watched happening over the web (no password login exists there), so that part is a checked setting rather than an observed behaviour.
- A person who reaches the 250 MB cap would see a general "couldn't save" message rather than "storage full". Nobody is near it (production holds about 2 MB in total).
- The other items from the launch-readiness review (sign-up email, privacy policy, backups and more) are still open.

### How it was checked
- Migration 028: 111 access checks passed on the beta stage (0 failed, 1 already-known), including 9 new ones for the cap. After applying it to production, the settings and rules there matched the beta stage exactly, and the number of entries, people and stored photos was unchanged.
- 189 automated tests pass, 14 of them new (including one that fails if the app's list of allowed files and the server's ever disagree).
- The entry editor was driven in a browser: wrong kinds refused with a message, a sixth photo refused, attachment rules, no video-upload button.

### If something looks wrong
- The previous app version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). Migration 028's undo steps are in its header.

---

## 2026-10-16 (sixth release) — Three security fixes, found in a launch-readiness review

### What changed for you
- Nothing looks different. This release is three fixes found while reviewing the app for the public launch, closing real gaps before they could be used against anyone. No feature, screen or wording changed.

### Under the hood
- **A crafted sign-in link could send a signed-in visitor to another site.** The link that brings someone back to a particular page after signing in (used by the invite flow) was trusted as-is. It now only accepts a plain page name of this app's own; anything else — a full web address, a `//other-site` trick, a `javascript:` link — is ignored and the person goes to their journal instead.
- **A shared dish name, caption or place name containing a quote mark could add working markup to another person's page.** Every page's text-cleaning helper protected plain text correctly, but not the handful of places that reuse the same text inside an HTML attribute (a button's screen-reader label, a saved caption's value). Since a dish name and a caption are exactly what travels between people through sharing, this could reach someone else's real screen, not only your own. All 20 of the app's text-cleaning helpers now also encode quote marks; two files already did this correctly and were untouched.
- **Accepting an invite could be used to grant access to an entry that was never actually shared.** Logging an invite never checked that it named an entry the inviter owned, and accepting one wrote the share without checking either. Both checks are now in place, independently of each other.

### Database
- **Migration 027** (applied to the beta stage first, then to production on 2026-10-16): the invite table's insert rule now requires owning the entry it names, and the function that accepts an invite re-checks that ownership again before granting access. Adds no column and changes no existing data.

### Known gaps, not changed in this release
- This release closes what a focused security review found; it is not a claim that nothing else remains. The sign-up email blocker, the missing privacy policy and the other items from the launch-readiness review are still open.

### How it was checked
- The sign-in link fix: 11 crafted inputs (full addresses, `//host` tricks, `javascript:` links) all fell back safely, 4 ordinary ones passed through unchanged, and the real sign-in page was loaded with an attack link with no errors.
- The attribute fix: a crafted title run through the real, loaded function produced no extra attributes on the resulting element, and ordinary text with an apostrophe, brackets and an ampersand came out identical to before, in both plain-text and attribute use.
- Migration 027: 102 access checks passed on the beta stage (0 failed), including five new tests built for this fix — the attack is blocked, and a real invite from a real owner, or one with no entry attached, still works exactly as before. Production's policy and function were then compared with the tested beta result (identical), with profiles, entries and shares row counts unchanged.

### If something looks wrong
- The previous app version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). Migration 027's undo steps are in its header.

---

## 2026-10-11 (fifth release) — The AI features get a daily allowance and a guard

### What changed for you
- **Each person can now make 5 AI requests a day.** That counts across everything that uses AI: smart entry, Ask your journal, insights, smart search, duplicate clean-up, menu lookup and web recommendations. The count resets at midnight UTC. When you reach it, the app says so plainly ("You've used today's 5 AI requests") and everything else keeps working. Before this there was no limit at all.
- **A busy AI is retried once.** If Google's AI answers "too busy", the app now waits a moment and asks once more before giving up.
- **A paused AI says so.** If the AI features are ever switched off for everyone (a kill switch exists for emergencies), you see "paused for a short while", not a vague error.
- Everything else looks and works as before. Nothing about who can see what has changed.

### Under the hood
- The AI helper that sits between the app and Google now (1) refuses any request shape the app never sends, so a script with a valid login can't use the shared key for anything else, (2) refuses bodies over 4 MB (photos travel with a request, so normal ones are far below), (3) gives up on a Google call that takes more than 55 seconds, (4) counts the call against the signed-in person before anything is sent to Google, and (5) can be paused for everyone with one setting (`AI_ENABLED=false`).
- The limit is a number in the helper's code (`DAILY_AI_LIMIT`, currently 5), not a setting in a screen: changing it means editing that number and redeploying the helper. An admin screen for it is planned for later.
- The count is kept per person per day in the database and checked and increased in one step, so two requests at the same instant can't both take the last one. Nobody can read or change another person's count; a person can read only their own.
- A size guard on the usage analytics: one event can carry at most 2,000 bytes (the largest today is 60).
- A stray second copy of the AI helper that was on the server (an old unprotected copy that used the same Google key and could have been used to get around the limit) has been replaced by a stub that answers "retired" and never touches the key. The app never called it. It still needs to be deleted in the Supabase dashboard.

### Database
- **Migration 024** (applied to the test copy first, then to production on 2026-10-11): the usage table, the function that takes one request from the allowance, and the analytics size guard. It only adds things; it changes no existing data. It was applied to production **without a separate full backup** (the Free plan has none; a manual backup procedure is agreed for future migrations). Undo: `alter table public.events drop constraint if exists events_props_size_chk; drop function if exists public.ai_take_slot(integer); drop table if exists public.ai_usage;`

### Known gaps, not changed in this release
- Changing the limit needs a code change and a redeploy of the helper until the admin screen exists.
- A request that Google then fails (or that finds the AI key missing) still uses one of the 5; the count is simple, not a strict fairness meter.
- A budget alert and quota cap on the Google AI key (in Google's console) are still to be set by the owner; this release limits how much each person can use, not what Google charges.
- The stray helper copy is stubbed, not deleted, until the owner removes it in the dashboard.
- Still to come from the scaling plan: people search, and sign-up email setup.

### How it was checked
- 170 app tests (151 at the last release): the helper's rules (shape, size, kill switch, timeout, the cap holding across a run of calls, the secret that used to set the limit being ignored) and the app's messages and retry, run against the real helper code with a fake database and a fake Google. Every request the app builds is checked against the allow-list, so a new AI feature that sends a new shape fails a test instead of failing for people.
- On the test copy, with the real service: calls 1 to 5 went through the allowance and the 6th was refused naming the limit; an unusual request shape and a 4.3 MB and a 9 MB body were refused (the last two exposed a hang, fixed before release); a person calling the database function directly with a bigger limit gained nothing. 74 access checks passed for migration 024.
- On production after the change (read-only, no test data): the new table, function, permissions, policy and analytics guard are identical to the test copy's, with all row counts unchanged; the live helper refuses an odd request shape, refuses a request without a login before reaching Google, answers a 4.3 MB body immediately, and the retired copy answers "retired".

### If something looks wrong
- The previous app version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). To switch the AI off for everyone at once, set the secret `AI_ENABLED` to `false` in the Supabase dashboard (Edge Functions, Secrets). To change the daily number, edit `DAILY_AI_LIMIT` in `supabase/functions/gemini-proxy/core.mjs` and redeploy the function. The database undo is above.

---

## 2026-10-11 (fourth release) — Older photos get their small copy, and reporting a duplicate can't double up

### What changed for you
- **Your older photos now get a small copy too, quietly.** The last release made small copies for new photos only. Now, a few seconds after you open My Entries, the app works through your own older photos in the background (the first photo of each meal, up to three per visit): it downloads the original, shrinks it here, saves the small copy next to it, and from then on that meal's card loads the light version. Nothing on screen changes except that cards get lighter. It uses a few hundred kilobytes of data per visit until your older photos are done.
- **Nothing about your meals changes while it does this.** It only records where the small copy is; it never changes a meal's date or edit time, so your journal keeps its order. If you happen to edit that meal at the same moment, your edit wins and the app simply tries that photo again on a later visit.
- **Reporting a "possible duplicate" can no longer create the notifications twice.** If the first request went through but its reply was lost, the app's automatic retry used to be able to create a second pair of notifications. The database now keeps just one pending notification per person for the same pair of meals, so a repeat adds nothing.
- Everything else looks and works as before. Nothing about who can see what has changed; the small copies sit in the same private folder as their photos.

### Under the hood
- The backfill works only on your own entries, only the first photo of each, three per visit, one at a time. It re-reads the meal first, merges the small copy's location into the meal's current photo list, and writes only if the meal has not changed since (its edit time must still match), so a photo you add at the same moment is kept. The small copy is saved before it is recorded, so a meal can never point at a file that is not there.
- A photo that cannot be shrunk, or whose file is gone, is left alone after a few visits on that device, so one broken meal cannot hold up the ones behind it. Photos that are already small are skipped.
- The duplicate-report database function skips an insert when a pending notification for the same person, kind and pair of meals already exists, enforced by a unique index so two requests at the same instant cannot both insert. After a notification is dismissed or answered, a later report of the same pair creates a fresh one, as before. The app now repeats that request after a lost reply.

### Database
- **Migration 026** (applied to the test copy first, then to production on 2026-10-11): the unique index and the updated function. It changes no data and refuses to run if pending duplicates already exist; production had none. The signed-out still cannot call the function.

### Known gaps, not changed in this release
- The backfill only runs when the owner opens My Entries. Photos of someone who never opens it stay full-size until they do. Photos shared with you are made light by their owner's visits, not yours.
- Only each meal's first photo gets a small copy (it is the only one a card shows); the other photos on a meal's own page stay full-size, as intended.
- Removing your own duplicate and accepting an invite are still not repeated automatically (a repeat could remove or claim twice).
- Still to come from the scaling plan: limits on AI requests (built, waiting for its database step), people search, and sign-up email setup.

### How it was checked
- 151 app tests (133 at the last release): 14 new for the backfill, 4 new for the duplicate report. The backfill tests all fail on the previous code, and three deliberate breakages (dropping the "meal unchanged" check, overwriting the whole photo list, skipping the stored-first check) are each caught by a test.
- On the test copy of the database, with the real service, on a 1,503-entry journal: one My Entries visit gave three older photos their small copy (for example a 418 KB photo got a 39 KB copy); the edit time of every meal was identical before and after, and meal and photo counts did not change. A duplicate report whose reply was dropped on purpose was sent twice and stored once for each person.
- Migration 026: 97 access checks passed on the test copy (14 new), then the same SQL on production, whose function text, settings, permissions and index were then compared with the test copy's (identical), with all row counts unchanged.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). The small copies already made stay in storage, harmlessly. To undo the migration: `drop index if exists public.notifications_pending_pair_uniq;` and restore the function from migration 016.

---

## 2026-10-11 (third release) — Small thumbnails: card-sized pictures stop downloading full-size photos

### What changed for you
- **New photos now also get a small copy, and lists use it.** When you add a photo, the app makes a small version (about 480 pixels wide) next to the full-size one. The pictures on the cards in My Entries, Ranking, Trips, a trip's meals, the year page and "on this day" use the small copy, so those pages load much faster and use far less mobile data. They look the same at card size.
- **Nothing else changes where you see photos.** The meal's own page still shows the full-size photo, and share cards (the trip story and the year in review) still use the full-size photo so they stay sharp.
- **Photos you already added keep working exactly as before.** They have no small copy, so lists keep showing them full-size until a future clean-up makes small copies for them.
- **Pages with lots of photos no longer pile up requests.** If the photo service is overloaded, a page used to ask for every photo one by one, which made things worse (one test page sent 334 requests). It now backs off. A photo whose file no longer exists used to cost a request of its own; now it costs none.
- Everything else looks and works as before. Nothing about who can see what has changed: the small copy sits in the same private folder as its photo, so exactly the same people can see it, and deleting a meal or an account removes it too.

### Under the hood
- The small copy is a 480 pixel, quality 0.7 JPEG made in the browser from the same decoded image as the full-size photo, uploaded beside it (`…-thumb.jpg`) with a one-year cache. If it cannot be made or uploaded, the photo saves without one and the next save tries again.
- Where it is stored: a `thumbPath` next to the photo's path in the entry's own photo record, so no database change was needed.
- Pages ask for one link per cover, and the small copy's link when there is one, with the original as the fallback.
- Photo links: a batch that is still refused after its retries is not turned into one request per photo; and the service's wording for a missing file ("Either the object does not exist or you do not have access to it") is recognised as an answer.

### Database
- No database change.

### Known gaps, not changed in this release
- Photos added before this release have no small copy. A one-off clean-up could make them (production has only a handful); until then lists use their full-size files.
- Ranking still prepares a link for every cover up front (to avoid pictures appearing late while you scroll or search). With small copies that is about 24 MB instead of 163 MB for a very large journal, but loading only what is on screen is still a separate decision.
- Still to come from the scaling plan: limits on AI requests (built, waiting for its database step), people search, and sign-up email setup.

### How it was checked
- 133 app tests (114 at the last release): 14 for thumbnail creation and saving, plus the page-by-page checks that each list picture uses the small copy, share cards request the full-size photo, and the entry page never uses the small copy. The new signing tests fail on the previous code.
- A simulated journal of a heavy user (photos saved with small copies): the first 20 cards 3.8 MB to 0.6 MB, Ranking 163 MB to 24 MB, the year page's strip 1.6 MB to 0.2 MB. Photos without small copies are unchanged. These numbers come from a simulation (`scripts/measure-page-loads.mjs`), not from real devices.
- On the test copy of the database, with the real service: a large photo saved through the app's own code stored both files, My Entries loaded the small copy (25 KB instead of the 80 KB original) and the meal's page loaded the original. My Entries on a 1,503-entry journal went from 108 photo-link requests and 14 seconds to 1 request and 1 second once the missing-file fix was in.
- Not tried yet: a real phone photo (for example its rotation).

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). There is no database change to undo; small copies already made stay in storage, unused.

---

## 2026-10-11 (second release) — Saving is safe to repeat, and a share can't be doubled

### What changed for you
- **Saving no longer fails just because the server blinked.** If the server is overloaded or the connection drops for a moment while you save a meal, share it, react to it, add it to a trip, or upload a photo, the app now tries again by itself (up to three more times, about 3.5 seconds in all) instead of reporting a failure straight away.
- **A repeat can never save something twice or overwrite something newer.** Each kind of save was checked for what a repeat would do. Where the first try may already have gone through (the reply was lost), the app first looks at what is stored: if it is already there it stops; if something newer was saved meanwhile (from another device, say) it leaves that alone; only if nothing is stored does it save again. Saves of the same meal also run one at a time, in the order you made them.
- **You can share one meal with as many people as you like, but only once with each person.** Sharing the same meal with the same person again no longer creates a second copy of the share; the app simply tells you it is already shared. Un-sharing and sharing again still works, and people you share with can still only read.
- Everything else looks and works as before. Nothing about who can see what has changed.

### Under the hood
- A new small helper (`js/write-retry.js`) decides whether a failed write may be repeated: a refused request (the server was too busy to run it) is always safe to repeat; a request whose outcome is unknown (timeout, lost reply) is repeated only if repeating gives the same stored result or the stored copy was checked first; anything else (a rule said no, bad data) is reported at once.
- New things made by the app (shares, reactions, invites, trips, wishes) now carry their own id from the start, so a repeat meets the row the first try stored instead of adding another. Photo uploads reuse the same file path on a repeat.
- Deliberately not repeated: the "you haven't logged in a while" nudges and usage analytics (a duplicate is worse than a missed one), the two duplicate-meal database functions, sign-in and password changes, and the "replace everything" import (it deletes first, so it isn't safe to repeat blind). A test fails if a new write is added without being classified.

### Database
- **Migration 025** (applied to the test copy first, then to production on 2026-10-11): one meal (or trip) can be shared with a given person only once, enforced by the database. It changes no data and refuses to run if duplicates already exist; production had 7 shares and none were duplicates.

### Known gaps, not changed in this release
- Two devices editing the same meal at the same moment still means the last save wins, as before; the retry only avoids making that worse.
- The duplicate-meal reports (a database function that creates two notifications) are not repeated yet; making them safe to repeat needs a database change.
- A save that still fails after the retries is reported as before, and a photo uploaded for a save that then failed stays in storage unused (cleanup is still to come).
- "Replace everything" import is still delete-then-add, so a failure part-way can leave a partly imported journal.
- Still to come from the scaling plan: limits on AI requests, thumbnails, people search, and sign-up email setup.

### How it was checked
- 114 app tests (82 at the last release). 32 are new and 22 of them fail on the previous code. They run the real app code against a strict fake database that can commit a write and then lose the reply: exactly one row is stored, a newer edit is never overwritten, saves of one meal never overlap, and every share, trip, wish, invite, reaction and photo upload comes out as one.
- On the test copy of the database, with the real service: a share, a trip and entry saves whose replies were dropped on purpose each ended with exactly one row; sharing the same meal with the same person twice left one row; a newer edit made between a lost reply and the repeat survived untouched; a write refused twice was saved on the third try. The test data was removed afterwards.
- Migration 025: 83 access checks passed on the test copy (9 new ones for sharing), then the same SQL on production, whose share indexes were then compared with the test copy's (identical), with all row counts unchanged.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). The migration only adds two indexes; to undo it: `drop index if exists public.shares_entry_recipient_uniq, public.shares_trip_recipient_uniq;`

---

## 2026-10-11 — Pictures stop going missing when the server is busy

### What changed for you
- **A photo that sometimes did not show now shows.** Some trips (for example the cover of an older trip) could come up without their picture, and it would only appear after you opened the trip and came back. The cause was the photo service refusing a burst of requests for a moment ("too many connections") and the app giving up silently. The app now waits a fraction of a second and asks again, and reloads a picture that failed to load. When everything works first time, nothing is different and nothing waits.
- **Lists and pages that read from the server retry too.** If the server is briefly overloaded or the connection hiccups, a page now repeats the read (up to three more times, about 3.5 seconds in all) instead of showing an empty list straight away.
- **Saving is not touched.** Nothing that changes your data (saving a meal, sharing, reacting, uploading) is ever repeated automatically. That needs its own safety check, so it is a separate piece of work.
- Everything else looks and works as before. Nothing about who can see what has changed.

### Under the hood
- One retrying request function now sits under every call to the database: only reads (GET, HEAD, and the 10 database functions that only read) are repeated, on a refusal (429, 502, 503, 504) or a network failure, with short random waits (0.3, 0.8 and 1.8 seconds), a short `Retry-After` honoured, and a cancelled request never repeated. A test makes any newly added database function say whether it reads or writes before it can be repeated.
- Photo links: a refused signing request is repeated; a file reported as missing is no longer asked for a second time; and the one-by-one fallback runs three at a time instead of all at once (with hundreds of paths that burst was itself what made the service refuse).
- A signed photo that fails to load is reloaded up to three times, after 0.6, 2 and 5 seconds.
- The test copy of the app now runs the exact database setup that ships, with only the project address and key swapped.

### Database
- No database change.

### Known gaps, not changed in this release
- If the failure lasts longer than about 3.5 seconds, the page still shows what it showed before (an empty list, or a missing picture, which the picture reload may still recover).
- Writes are not retried yet. Planned: retry only when it cannot apply a change twice or overwrite a newer edit.
- A page that is offline now shows its error about 3.5 seconds later than before, because it tries a few times first.
- The photo service's connection limit is a real capacity limit on the current plan. If it keeps showing at launch volume, the fix is more capacity, not more retries. Small thumbnails (still to come) also cut the number of requests.
- Still to come from the scaling plan: limits on AI requests, thumbnails, people search, and sign-up email setup.

### How it was checked
- 82 app tests (63 at the last release). The new ones fail on the previous code: 8 for photo links and picture reload, 11 for the read retry (reads repeated, writes never, every database function classified).
- On the test copy of the database: reads refused twice on purpose came back after about 1.6 seconds; a write refused once was attempted once and reported at once. The missing-picture problem was reproduced there (the photo service refused 16 of 40 simultaneous requests) and no longer produced a missing picture in later runs, though it is intermittent so this is not proof it can never recur.
- A syntax check of all scripts.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). There is no database change to undo.

---

## 2026-10-10 — Trips are easier to build, and pages ask for far fewer photo links

### What changed for you
- **Trip pages now show a picture on every meal.** A meal with a photo shows its cover. A meal without one shows a dashed **"Add a photo"** tile that opens that meal's photos, and a short note above the list says how many meals in the trip have no photo yet (with different wording when none do). Before, the cards had no picture at all.
- **Adding meals to a trip is much easier with a long journal.** The "Add entries" list used to be one very long wall of meals that pushed the trip's own meals thousands of pixels down the page. It is now a box about 300 pixels tall that scrolls on its own, has a **search** (by dish or place), and shows the 200 most recent meals at a time with a count of the rest.
- **The meals you add appear right where you pick them.** They collect in a **"Just added to this trip"** box directly above the picker, newest closest to it, and the page keeps the picker where it was under your finger. The trip's own meals now sit above the picker. Tapping "Add Entries" scrolls the picker into view.
- Everything else looks and works as before. Nothing about who can see what has changed.

### Under the hood
- **Pages load only the photo links they show.** Pages that only read text (Ask, Patterns, Recommend, Wishlist, Log a meal, the trip page, the header search, duplicate checks) no longer ask for any photo links. My Entries and Ranking ask for one per photo (the cover), Trips for three per trip, the year page for six, and the trip share card for four. The entry page still loads everything it shows. In a test journal of 1,500 entries (about 1,700 photo, video and file links before), that is 0 links for text pages and about 600 for My Entries and Ranking, instead of about 1,700 on every page. These counts come from a simulated server; the page-by-page numbers are in `scripts/measure-page-loads.mjs`.
- **People are looked up only when needed.** My Entries and Ask now fetch just the people whose meals are in your journal (for "Shared by ..."), and an entry shared with you fetches only its owner, instead of everyone. The owner's "Share with..." picker still lists everyone.
- A small tool shows what each page asks the server for, and can compare the live scripts with the next version on the same data. It exists only on the test copy of the database, not in the app.

### Database
- No database change.

### Known gaps, not changed in this release
- My Entries and Ranking still prepare a link for every photo cover up front (to avoid a picture appearing late while you search or page). Small thumbnails made at upload time are the real fix and are still to come.
- The "Share with..." list and the Wishlist suggestions still download every person, and the server returns at most 1,000 of them. Search-as-you-type is still to come.
- Adding a meal to a trip still reloads the whole journal each time; that is fine today and slow for a very large journal.
- Still to come from the scaling plan: limits on AI requests, sign-up email setup, and a launch-day runbook.

### How it was checked
- 63 app tests (30 at the last release), including a check that no page reads a photo link it did not ask for, and tests that run the real trip page script against a fake page (drawing, the 200 limit, search, adding, removing, keeping the picker still).
- Every page's loading replayed against the old and new code: the pictures and names drawn are identical, except the trip page, which now draws covers on purpose.
- The changed pages looked at in the demo app on desktop and phone size; the trip pages tried by hand on the test copy of the database with a 1,500-entry journal, 60 trip meals, meals with and without photos.
- A syntax check of all 51 scripts.

### If something looks wrong
- The previous version can be restored from Netlify (Deploys, pick the earlier one, Publish deploy). There is no database change to undo.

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
