# What data we hold, why, who else touches it, and how it ends

Draft written 2026-10-22 (audit item 10.13) to answer the Apple "App Privacy" questions and the Google Play "Data safety" form, and to
back the Privacy Policy. Every row comes from the code and the database (supabase/SCHEMA_CURRENT.md), not from memory. **You must read
it before pasting anything into a store form**: the rows marked "decide" are judgement calls only you or your lawyer can make.

## 1. The data, by what a person did

| Data | Where it is kept | Why | Linked to the person | Who else sees it |
|---|---|---|---|---|
| Email address, password (a one-way hash), sign-in times | Supabase Auth | sign-in, password reset | yes | Supabase (host); the email sender once one is set up |
| Only if the person turns notifications on: the push address or device token of each device (up to 10), the kinds they chose (activity, reminders, on this day), quiet hours, time zone, and a short queue of messages waiting to be sent (plain text, no dish or name). Erased with the account (audit row 18.75, migration 054) | `push_devices`, `notification_prefs`, `push_outbox` | notifications the person chose | yes | The browser or phone push service (Google, Apple, Mozilla, Microsoft) carries each message |
| With "Continue with Google": the email address, name and profile-picture link Google sends (kept in the sign-in record; the app does not show the name or picture), and the sign-in times. No password. Apple will be the same when it is switched on (audit 6.6, row 18.73) | Supabase Auth | sign-in | yes | Supabase (host); Google, which learns that the person signed in to 8w/me |
| Name, avatar emoji, the month and day of a birthday and of an anniversary (no year; the column holds the placeholder year 2000, forced by a database trigger), settings | `profiles` (migration 051, 2026-10-29: the home address, its map position and the family list are never kept, the family table of 046 is gone, and a meal can no longer point at a saved family member) | the app's own features (occasion reminders) | yes | Only the person. Name and avatar are copied to the directory that connections can see |
| Meals: dish, place name, address, map position, date and time, who was there (names typed or picked), who made it, occasion, ingredients and recipe link or file, drinks, rating, reflection, photos with captions, video links | `entries` and the `photos` storage bucket | the product | yes | Only the owner, until shared; then each person the owner shared it with and who accepted |
| Trips, want-to-try items, place notes | `trips`, `wishlist`, `place_notes` | the product | yes | Only the owner (a trip can be shared like an entry) |
| Who shared what with whom, who accepted, always-accept, blocks and mutes | `shares`, `sender_trust`, `blocks` | sharing and safety | yes | the two people involved; blocks are private |
| Reports (who, about whom, reason, note) | `reports` | safety | yes, then unlinked on deletion | the admin |
| Invitations (the phone number or email address typed) | `invites` | to invite someone | the inviter yes; the invitee is not a user | the inviter; deleted with the inviter and with the invitee once they join and leave |
| Notifications | `notifications` | the in-app bell | yes | the recipient |
| Page views and a few actions (session start, entry created, entry shared), with the page name and platform | `events` | to see what is used and keep the app working | yes (by account id) | the admin sees counts and activity, never an entry's text |
| Error reports: the page path (never the query or the part after #), the script file and line, the error message with addresses, e-mails, ids, long codes, long numbers and anything in double quotes blanked (240 characters at most), whether it was an error or a failed promise, web/ios/android, how many times, first and last time | `client_error_log` (migration 068; **no account column**, so there is no person to erase; not strictly anonymous, because the speed-limit counter `rate_counters` records that an account made reports in an hour, and that counter is erased with the account; treated as low-risk diagnostic data; deleted 30 days after the error last happened) | to find and fix bugs | **no** | the admin (an e-mail digest, and the table); deleted 30 days after the error last happened |
| Alerts to the admin: how many new accounts since the last check (never who), a short list of recent errors (the lines above), the names of failed scheduled jobs and counts | `admin_alerts`, `admin_alert_mail` (migration 068) | so the owner hears quickly | no | the admin, by e-mail through Resend; deleted after 14 and 7 days |
| The Terms version, that the person is 18 or older, and when | `legal_acceptances` | consent record | yes | the person; the admin cannot read it in the app |
| AI requests: text typed, an optional photo (only when an AI button is pressed; no family list is sent, since the app keeps none) | not stored by us; sent to Google through our server | to fill in entries, search and answer questions | not stored; the count per person per day is kept in `ai_usage` | Google (Gemini): see section 3 |
| Device location | sent by the browser or phone to the app, which sends it through the `place-lookup` server function (migration 066 limits it per person) to Apple Maps (Apple devices) or Google's Places service (everyone else) for the nearest place to eat, and saves the name, address and position with the entry; OpenStreetMap is the fall-back and answers the street address when there is no place to eat. A typed "Search maps" (2026-12-12) sends the words typed, and the entry's position when it has one, through the same function to the same provider, only when the person taps the button; the words are not stored by us | place suggestions | yes once saved | Apple or Google receives the position (not the person's IP address or account: they see our server); OpenStreetMap's lookup service receives the position and the person's IP address only on the fall-back or the street-address request |
| Photos in the phone's photo library, looked through for food (Android and iPhone apps only; audit rows 18.70 and 18.72) | looked through on the phone itself by an on-device model (Android: Google ML Kit image labelling, bundled; iPhone: Apple Vision classifier, built into iOS); nothing leaves the phone while looking; only the photos the person ticks are uploaded, through the normal photo path, with the date and, if the photo has one, the place | to start a draft entry for each meal found | only the ticked photos and the draft made from them; the list of photos already dealt with stays on the phone | nobody; no AI service is used for the looking |
| The date and place stored inside a photo the person adds in the entry editor (audit rows 18.82 and 18.83; on this branch the Privacy Policy sentence is written and the switch `PHOTO_META_ON` in `js/photo-meta.js` is on; it goes live with migration 065) | read on the person's own device from the original file (a few bytes of its Exif block), held in memory only; used at once, with an Undo, where nothing the person set would be overwritten (a new entry's day; an entry with no place), and otherwise only offered with a tap; the picture that is saved is still the shrunk, redrawn copy with this hidden data removed (and the upload check cleans it again) | to fill the entry's date and place from the photo without extra taps | only what was used: the entry's date and, for the place, its name, address and position, like any entry (an Undo puts the entry back as it was) | the same lookup as device location (Apple Maps or Google's Places service through the server function, OpenStreetMap as the fall-back), when a photo with a position is added to an entry with no place yet, or when the person taps "Use this place"; nobody else |
| A contact picked from the phone's contact list | used on the device to fill a name, phone or email; nothing else is read | to tag a companion or invite someone | only what the person picks and saves | nobody |
| What admins did | `admin_audit_log` | security | by id | the admin |
| A temporary copy of the person's journal and of the photo links just opened | the person's own browser only (IndexedDB and session storage); never sent anywhere | pages load without downloading the journal again (audit 2.10, 5.6) | it is the person's own data on their own device | nobody else; removed on sign-out or after about half an hour without use |

The iPhone app's "choose from your contacts" (version 1.0.1) uses iOS's own contact picker: it runs outside the app, needs no permission, and returns only the person tapped (name, first phone number, first email) into the field on the page; nothing is read in the background, saved or uploaded by that step, so App Privacy needs no Contacts row.

Not collected: advertising identifiers, device identifiers for tracking, contacts in bulk, health data, financial data, precise location
in the background, anything from other apps. No ads and no analytics service from another company (the analytics are our own `events` table).

## 2. Answers for the Apple App Privacy form (a draft; check each)

| Apple's category | Collected? | Linked to the person? | Used for tracking? | Purposes |
|---|---|---|---|---|
| Contact info: email address | yes | yes | no | account, app functionality |
| Contact info: name | yes (optional name) | yes | no | app functionality |
| Contact info: phone number | only a number the person types to invite someone | yes (it is the inviter's data about someone else) | no | app functionality |
| User content: photos | yes | yes | no | app functionality |
| User content: other user content (meal text, notes, names) | yes | yes | no | app functionality |
| Location: precise location | yes, when the person uses location for a place, saved with the entry | yes | no | app functionality |
| Identifiers: user ID | yes | yes | no | app functionality, analytics |
| Usage data: product interaction | yes (`events`) | yes | no | analytics, app functionality |
| Contacts | no (a single picked contact is used on the device; nothing is uploaded except what the person saves) | n/a | no | n/a |
| Diagnostics: other diagnostic data (the error reports above) | yes, once the error reporter of migration 068 is live; **add this in App Store Connect before that deploy** (App Privacy > Edit > Diagnostics > Other Diagnostic Data: not linked to the user, not used for tracking, purpose App Functionality) | no (no account id is stored with a report) | no | app functionality |
| Purchases, financial info, health, browsing history, search history | no | n/a | no | n/a |

"Data used to track you": **none** (no data is combined with other companies' data for advertising, none is sold).

## 3. Who we share data with (service providers), for the Play "Data safety" and the Apple form

| Provider | What it handles | Where | Note |
|---|---|---|---|
| Supabase (on Amazon Web Services, United States, Ohio) | the database, sign-in, photo storage, the server functions | US | the main host; all data above |
| Netlify | serves the web pages and the Android app's pages | US/CDN | sees IP addresses and requests in its logs |
| Push services of browsers and phones (Google Firebase Cloud Messaging, Apple, Mozilla, Microsoft), only for people who turn notifications on | the delivery of a short plain message (title, a few words, a page name) to the device | US and others | no email is sent; no dish or name is in a message; the nearby-place nudge, when built, is meant to be computed on the phone so the position never reaches us |
| Google (Sign in with Google), only for people who choose it | the sign-in itself: Google checks the person and sends us the email address, name and profile-picture link; it learns that they signed in to 8w/me | US | wording in the Privacy Policy added with row 18.73; the apps open Google in the phone's own browser |
| Google (Gemini API) | the text and optional photo sent when an AI button is pressed | US | free-plan terms may let Google use what it receives to improve its products and have it reviewed; **decide**: pay for the plan whose terms do not (audit 5.2), then update the Privacy Policy sentence |
| Apple (Apple Maps Server API) | the position of a place being looked up (sent by our server function, so no IP address or account) | US | Apple Developer Program membership; **terms limit storing Maps content** (see the note under this table) |
| Google (Maps Platform, Places API (New)) | the position of a place being looked up (sent by our server function, so no IP address or account) | US | billing account with a daily request cap and a budget alert; **terms limit storing Places content** (see the note under this table) |
| OpenStreetMap (Nominatim) | the position of a place being looked up, and the IP address, only on the fall-back and for the street address of a position with no place to eat | UK/EU/US servers | free public service with a usage policy that the app follows (1 request a second, results remembered, stop when refused) |
| Resend (e-mail sender for atewithme.com) | the alert e-mails to the admin mailbox (counts and blanked error text; no names and no user e-mail addresses) | US | domain verified; the key is a secret on the `notify-admin` function; nothing is sent when it is not set |
| jsDelivr | the HEIC photo converter on the new-entry page only | CDN | sees the IP address |

**Decide (storing place data from Apple and Google, added 2026-12-06 with the `place-lookup` function; for the lawyer's review, audit 3.8):** Google's
Places API policies let a customer keep only the place ID for good; other Places content (names, addresses) may not be pre-fetched, cached or
stored beyond the stated exceptions, and Google asks for its attribution where the data is shown. Apple's Maps terms limit storing Maps content
to temporary caching. The app saves the place name, address and position that the person accepts into their own entry (they can change all
of it), which is the storing those terms are about. OpenStreetMap data, by contrast, may be stored with attribution (ODbL). If this is judged
not acceptable: set the function secret `PLACES_ENABLED=false` (every look-up then goes to OpenStreetMap again, nothing else changes), or
keep Apple/Google as a suggestion only and store just what the person types. The owner decided on 2026-12-06 to use them.

**Decide (store forms):** Google Play's Data safety form counts a transfer to a third party as "sharing" unless it is to a service provider
acting on your behalf. Supabase and Netlify clearly are. Gemini is a service provider too, but on the free plan Google may use the data for
itself, which makes "sharing" the cautious answer for photos and text sent to AI. Answer "shared" for user content with Google until you
are on a plan whose terms say otherwise.

## 4. How it ends

- **The person deletes their account** (in the app, or by email; the public page is `delete-account.html`): switched off at once, erased after
  30 days unless they cancel. At the end: profile, entries nobody else accepted (with their photos), trips, want-to-try, place notes,
  reactions, notifications, events, counters, the age and Terms record, the invitations they sent and accepted, the upload-check records about their files, leftover photos, and the
  notifications other people got about them are all deleted. An entry someone accepted becomes that person's own, in full.
  Kept: reports about them or by them, unlinked; admin audit rows (ids only); provider logs until they expire; no backups exist yet.
- **A person deletes one entry:** the entry goes at once; its photo files are removed within about a week.
- **Page views** are not deleted yet (decision pending, audit 3.9; the pruning function exists).
- **Children:** the app is for people 18 or older (enforced at sign-up). Planned: 13 and over with country-specific limits after launch.
- **Security in transit and at rest:** every page and request is HTTPS; data at rest is encrypted by the hosting providers; the
  database refuses reading or writing anything the row rules do not allow, and admin actions are written to an audit log nobody can edit.
