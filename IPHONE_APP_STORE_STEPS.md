# iPhone app: from this repository to the App Store (2026-12-10)

Written for the owner. Everything marked **you** needs your Apple account, your Mac or a decision. The rest is already in the repository (branch `wish-reminders`, commit `48911ae` and later). Secrets (the Apple `.p8` file, the browser private key) go only into the Supabase dashboard, typed or pasted by you; never into chat, a file in this project or a commit.

**What a new App Store build is for.** The app is a shell that opens https://atewithme.com, so every web change reaches installed iPhones the moment it is deployed. A new build is needed only for native things. This one adds push notifications (the plugin and its Apple entitlement), the new icons and start-up screen, and the camera sentence the photo picker needs. After this build, ordinary fixes do not need a new submission.

**What "today" can mean.** You can upload the build and submit it today. Apple's review decides when it goes live (often one to two days, sometimes longer, and a first submission is the slowest). Launch the website on the 11th as planned; the installed web app on a phone works the same.

---

## Part 1: the push keys (about 20 minutes)

### 1a. Apple push key (**you**)
1. developer.apple.com/account → Certificates, Identifiers & Profiles → **Identifiers**. Open the App ID `com.alokbangur.atewithme`, or **+** → App IDs → App → description "8w/me", bundle ID `com.alokbangur.atewithme` (Explicit).
2. Tick **Push Notifications**, Save.
3. **Keys** → **+** → name "Atewithme push" → tick **Apple Push Notifications service (APNs)** → Continue → Register. (If asked for the environment, choose **Sandbox & Production**.)
4. **Download** the `.p8` file. Apple lets you download it once. Keep it somewhere safe that is not this project. Write down the **Key ID** (10 characters, on that page).
5. Your **Team ID** is `667KU3FY2P` (it is already set in the Xcode project; it is also under Membership details).

### 1b. Browser keys (**you**)
```bash
node scripts/make-vapid-keys.mjs
```
It prints a public and a private key and stores nothing. Tell Claude only the **public** key; it goes in `js/push-config.js`.

### 1c. Set the secrets (**you**; beta project first, then production)
Supabase dashboard → the project → Edge Functions → **send-push** → Secrets (beta `wsalcbjmbhfirczzwvpq`, production `gbuuolhtsfzsaldsprfl`):

| Secret | Value |
|---|---|
| `APNS_KEY_P8` | the whole text of the `.p8` file, including the BEGIN and END lines |
| `APNS_KEY_ID` | the Key ID |
| `APNS_TEAM_ID` | `667KU3FY2P` |
| `APNS_BUNDLE_ID` | `com.alokbangur.atewithme` |
| `APNS_ENV` | beta project: `sandbox`; production project: `production` |
| `VAPID_PUBLIC_KEY` | the public key from 1b |
| `VAPID_PRIVATE_KEY` | the private key from 1b |
| `VAPID_SUBJECT` | `mailto:hello@atewithme.com` |

Why two values for `APNS_ENV`: a build you run from Xcode onto a phone uses Apple's sandbox push server; a TestFlight or App Store build uses the production one. Production is the project real people use, so it is `production`; test pushes from Xcode builds are tried against the beta project.

### 1d. One line of SQL per project (**you**)
Supabase dashboard → SQL editor, once in each project:
```sql
select vault.create_secret('https://<PROJECT-REF>.supabase.co/functions/v1/send-push', 'push_url');
```
Until this exists nothing is sent.

Then tell Claude "keys are set". Claude applies migrations 054 and 067 to production (after saying the plan), deploys `send-push`, puts the public key in the app and pushes the release.

---

## Part 2: build and upload (**you**, on the Mac)

1. In Terminal:
   ```bash
   cd ~/Foodie
   git checkout multiuser-edition && git pull     # after the release is pushed
   npm install
   npx cap sync ios
   open ios/App/App.xcodeproj
   ```
2. In Xcode, select the **App** target → **Signing & Capabilities**. "Automatically manage signing" is on and the Team is already set. You should see **Push Notifications** listed (it comes from `App.entitlements`). If Xcode says it cannot create a provisioning profile, sign in under Xcode → Settings → Accounts and check the bundle ID exists with Push Notifications ticked (1a).
3. **General** tab: Version `1.0`, Build `1`. Each later upload needs a higher Build number.
4. Pick **Any iOS Device (arm64)** as the destination (top bar), then **Product → Archive**.
5. When the Organizer opens: **Distribute App → App Store Connect → Upload** (accept the automatic signing and the defaults). It uploads and Apple processes it (5 to 30 minutes). You get an email when it is ready.

Optional but wise before step 4: run it once on your own iPhone (plug in, choose the phone as the destination, Run). That uses the sandbox push server (`APNS_ENV` on the beta project), so it is the one test that can show a real push before you submit.

---

## Part 3: the store listing (**you**), appstoreconnect.apple.com

1. **My Apps → + → New App.** Platform iOS, Name, language English, bundle ID `com.alokbangur.atewithme`, SKU `atewithme`. If it refuses the name "8w/me" because of the slash, use "Ate With Me" (or "Atewithme") as the store name; the name under the icon on the phone is set separately in the app (`CFBundleDisplayName`) and can stay "8w/me".
2. **App Information:** privacy policy URL `https://atewithme.com/privacy`; category Food & Drink (secondary Lifestyle).
3. **Pricing and Availability:** free; the countries you chose (the app's own sign-up gate lists the allowed ones).
4. **App Privacy** (the "nutrition label"): answers are drafted in `supabase/ops/DATA_MAP.md`, with the rows only you can decide marked. Push adds device identifiers for people who switch it on (data kept only for them; nothing is used for tracking or ads).
5. **Age rating:** answer the questionnaire truthfully (people share entries and photos with chosen connections; reporting and blocking exist). Accounts are 18 and over by our own Terms.
6. **Version 1.0:** description, keywords, support URL `https://atewithme.com/help`, marketing URL `https://atewithme.com`, "What's new", and **screenshots**: Apple needs the 6.9-inch iPhone set (and 6.5-inch if asked). Claude can capture them from the iPhone simulator if you ask.
7. **Build:** choose the build you uploaded (it appears after Apple finishes processing). The export-compliance question is already answered (the app only uses HTTPS).
8. **App Review Information** (the most common cause of a delay):
   - **A reviewer login** (audit 13.13): sign up in the live app with an address such as `appreview@atewithme.com` (your catch-all forwards it), confirm the email, add three or four sample entries and one Want to Try item, then give Apple that email and password here. Do this on the live site, as a normal account.
   - **Notes for the reviewer**, suggested words: "8w/me is a private food journal. Sign in with the demo account below. Native features: choosing photos from the phone's library to start draft entries (the photo search runs on the phone), taking a photo with the camera, sharing a card through the iOS share sheet, and push notifications (Profile → Notifications). Account deletion is in Profile → Delete my account. Sign-in is email and password only, so Sign in with Apple is not required."
   - Contact details: your name, phone and email.
9. **Add for Review → Submit.** (Do not tick "release automatically" unless you want it to go live the minute it is approved; "manually release" lets you time it.)

### TestFlight first (optional, faster)
Before step 9, **TestFlight → Internal Testing**: add yourself, install the processed build on your phone from the TestFlight app, try sign-in, a photo, and Profile → Notifications. Internal testers need no Apple review. A push on this build is a **production** push (`APNS_ENV=production`), so it works once the production keys are set.

---

## What Apple is most likely to ask about
- **"Just a website in a box" (rule 4.2).** The answer is the native features above (photo library search on the phone, camera, share sheet, push). The notes in 3.8 say so. If Apple pushes back, it comes back as a message in App Store Connect that you answer; it does not end the submission.
- **Sign in with Apple.** Required only if a third-party sign-in (Google) is offered. Google sign-in is built but hidden in this build, so leave it off for version 1.0.
- **Account deletion.** In the app (Profile) and on a public page, `https://atewithme.com/delete-account`.
- **User content.** Report, hide, mute and block exist in the app; the support contact is on the Contact page.

## After approval
Use "Release this version" if you chose manual release. From then on, web changes need no new submission; only native changes do (a new plugin, icons, permission texts).

## Android (later)
Push on Android needs a Firebase project, `google-services.json` in `android/app/`, the plugin added to the Android project, and the `FCM_SERVICE_ACCOUNT` secret. It was left out of this build on purpose, so the Android app builds as before.

## Version 1.0.2 (written 2026-12-14): search text for the App Store
**What is in it:** no new code for the phone. 1.0.1 is live; this version exists so Apple lets us change the **Name, Subtitle and Keywords** that its search reads (those can only change with a new version). Version `1.0.2`, build `3` are set in the project. Everything else (staying signed in, photo grouping, the meals graph) is on the website and already reaches the app.

**Archive and upload**
1. Open `ios/App/App.xcodeproj`. In Signing & Capabilities, Team stays 667KU3FY2P; tick **Automatically manage signing** if it is empty again.
2. Pick **Any iOS Device (arm64)**, then Product → Archive, then Distribute App → App Store Connect → Distribute. A build takes 10-30 minutes to process.

**In App Store Connect** (app → iOS App → the **+** next to iOS App → version `1.0.2`)
- **Name:** `Ate With Me: Food Journal` (25 of 30). If Apple says it is taken, keep `Atewithme`.
- **Subtitle:** `Meal diary & want-to-try list` (29 of 30).
- **Keywords:** `atewithme,restaurant,dishes,foodie,wishlist,photos,reminders,places,tracker,log,rate,trips,memories` (99 of 100; no spaces after commas; do not repeat words from the name or subtitle).
- **What's New:** "You now stay signed in on your iPhone until you choose Sign out. Photos taken at the same meal are grouped into one entry, and the food graph shows each meal as You, the people, the dish, the place and the occasion. Easier to find in the App Store."
- **Build:** choose build 3 once it finishes processing. Release setting: Automatically release (as for 1.0.1) or manual, as you prefer.
- Everything else (screenshots, description, App Privacy, reviewer login) carries over from 1.0.1. Re-read App Privacy once: if the admin alerts go live, add **Diagnostics → Other Diagnostic Data** (collected, linked to the user, for App Functionality, not tracking).

**What search can and cannot do:** these words get the app into results for "food journal" and "meal diary", but a new app with no ratings ranks low for general phrases. Downloads and ratings move it most; ask friends and family who install it to leave a rating.

## Version 1.0.1 (the first update; written 2026-12-12)
**What is in it:** location permission for the Here button, the contacts picker for "Share with", and links that open the app (sign-up confirmation). Version `1.0.1`, build `2` are already set in the project; a later upload needs build 3 or higher, and Apple needs a new build number for every upload.

**Before you archive**
1. Apple developer site → Certificates, Identifiers & Profiles → Identifiers → `com.alokbangur.atewithme`: tick **Associated Domains** and save (Push Notifications stays ticked). In Xcode (Signing & Capabilities) the Associated Domains line `applinks:atewithme.com` should be listed; if it is not, press **+ Capability**, add Associated Domains, and check the line is there.
2. Production email templates: follow `supabase/EMAIL_TEMPLATES.md` (after the release is live).
3. Run `npx cap sync ios`, pick **Any iOS Device (arm64)**, Product → Archive, Distribute App → App Store Connect.

**In App Store Connect**
- **Version:** add a new version `1.0.1` under iOS App, choose build 2 once it finishes processing.
- **What's New:** "Choose people from your contacts when you share. Your location can now be used to fill in where you are, only when you tap Here. Sign-up and sign-in links open the app. Photos with people in them are found too, and you can pick photos yourself. Search for a place by typing its name or address."
- **App Privacy:** add **Location → Precise Location**: collected, linked to the user, used for App Functionality, not for tracking (same as the website's "device location" row in `supabase/ops/DATA_MAP.md`). Contacts: nothing to add, the app uses iOS's own contact picker and receives only the person tapped. Publish the change.
- **Privacy Policy:** the page already describes location and the typed search. Read it once more against the new App Privacy answers.
- **Reviewer notes:** add "Version 1.0.1 adds a location button (Here, in the entry's Where step), a contacts picker in Share with, and sign-in links that open the app. Use the demo account above."

**Check in TestFlight before submitting**
1. Entry → Where → Use my current location: the iPhone asks for permission once; the place fills in.
2. Open an entry → Share → Choose from your contacts: the iPhone's contact list opens and lets you tap ONE person (their number or email fills the box). Then, in a new entry's "Who was with you", choose from your contacts: the same list lets you tap SEVERAL people. Cancel once from each and check the button still works afterwards.
3. After the email templates are changed: create a new account, tap the confirmation email: the app opens, signed in.

