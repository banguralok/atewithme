# How to Get 8w/me Onto the App Store and Google Play

*Written in plain English — no tech background needed. Think of this as the instruction manual for turning "a website on my phone" into "a real app you download like any other."*

*Brought up to date on 2026-10-23. Everything in the status table was checked against the code, the live site and the audit (`LAUNCH_READINESS_AUDIT.md`) on that day; the two things that cannot be checked from here (the store accounts and the name check) are marked.*

---

## The big idea, in one paragraph

Right now, 8w/me lives on the internet — your phone just shows you a web page that *looks* like an app. To put it in the Apple App Store or Google Play Store, it has to become a real, installable app file that those stores can check, approve, and hand out. The good news: you don't have to rebuild 8w/me from scratch. A tool called **Capacitor** wraps the exact same website you already have inside a little "shell" that phones recognize as a real app — like putting your existing lemonade stand inside a proper food truck instead of building a new stand from scratch. That wrapping work is **already started for Android** (more on that below) and **hasn't been started for iPhone yet**.

Two different stores, two different sets of rules:
- **Google Play Store** (Android phones, like Samsung) — cheaper, faster, more forgiving.
- **Apple App Store** (iPhones) — pricier, slower, and much stricter about approving apps.

---

## Where things stand today (2026-10-23; the iPhone and Apple rows were updated 2026-12-10)

> **2026-12-10:** the iPhone project now has the push-notifications plugin, the push entitlement, iPhone-only, and no export-compliance question; it builds for the simulator. The step-by-step to get it onto TestFlight and the App Store, including the push keys, is in `IPHONE_APP_STORE_STEPS.md`.

| | Status |
|---|---|
| Android "shell" app | ✅ Built, installed on a real test phone in September, works without needing your laptop on. ✅ 2026-11-03: it now loads `https://atewithme.com`, and has the "find meals in my photos" feature (looks through the phone's photos for food, on the phone only; audit row 18.70), built but not yet tried on a phone. ✅ 2026-11-21: new app icons and start-up screens from the new logo (`scripts/make_app_icons.py`); the debug app builds. ❌ Not a release build yet: no signing key (audit 9.12), no store listing, not submitted anywhere. |
| iPhone "shell" app | 🟡 Exists (Xcode project, `ios/`) and builds for the simulator, with the photo feature; ✅ 2026-11-21: new app icon and start-up screen from the new logo (the old ones were white placeholders). ❌ Not tried on a real iPhone, no Apple developer account, no signing, not on TestFlight. ❌ Found 2026-11-21 in the simulator: the page header sits under the clock and the Dynamic Island (the site does not leave room for the status bar yet). |
| Final app name | ✅ **8w/me** ("Ate With Me"). ❌ The conflict search in both stores and the trademark check have not been done (Step 0). |
| Domain | ✅ `atewithme.com` registered at Hostinger on 2026-10-07 (paid through 2029-10-07). ✅ Its DNS now runs on Cloudflare (2026-10-22). ❌ Not yet pointed at the website, and no email addresses on it yet. |
| Sign-up and password-reset email | ✅ **Live 2026-10-27.** Mail is sent from noreply@atewithme.com through Resend; a password-reset email reached an inbox and opened the new-password page. Still to try: a real sign-up confirmation, and to set the email limits and Resend's plan before a busy day (audit 6.1, 8.2). |
| Google Play developer account | ❌ Not created, as far as this file knows (not checkable from here). |
| Apple developer account | ✅ Exists (owner, 2026-12-10); Team ID `667KU3FY2P` is set in the Xcode project. |
| Privacy policy, Terms, Contact page | ✅ Live since 2026-10-22 (`privacy.html`, `terms.html`, `contact.html`, linked from every page). ❌ No lawyer has read them yet (audit 3.8), and the contact address is still a personal one until addresses on `atewithme.com` exist. |
| Account deletion | ✅ Inside the app (Profile, "Delete my account"; 30 days to change your mind, then a daily job erases everything) and ✅ on a public page anyone can open without the app (`delete-account.html`) — Google Play asks for that link. |
| Age rule and consent | ✅ Accounts are for people 18 or older. Two unticked boxes at sign-up (age; Terms and Privacy Policy), and the agreement is recorded; existing accounts see an agreement page once. |
| Report, hide, mute, block | ✅ Live since 2026-10-17. Apple expects these in any app where people see each other's content. |
| Help page, accessibility statement, security contact | ✅ Live (`help.html`, `accessibility.html`, `.well-known/security.txt`). The `security@` address itself does not exist yet. |
| Store forms (Google "Data safety", Apple "App privacy", age ratings) | 🟡 The answers are drafted in `supabase/ops/DATA_MAP.md`, with the rows only you can decide marked. Filling in and submitting the forms is yours. |
| A login for the store reviewers | ❌ Not created (audit 13.13). Both stores need a working account on the live app, with confirmed email and a few sample entries. Needs the email sender first. |

---

## Step 0 (do this before anything else): Confirm the final name

The app's name is now **8w/me** — pronounced and spelled out as **"Ate With Me"** — and the domain is **atewithme.com**. The old name ("Bite Book") was retired because someone else already owned it; see `ROADMAP.md`'s "Naming" section for that story.

The same lemonade-stand lesson applies to the new sign: before the name goes on a store listing, check that nobody already owns something confusingly close to it. **That check has not been done yet for 8w/me.** Specifically:

- Search both stores for anything named like "Ate With Me", "Eat With Me" or "8 With Me".
- Do a trademark search, including similar-sounding names. A paid clearance opinion (~$300–800) is the safe version; it is recommended but optional.
- Grab matching social handles. (The domain is done.)

Doing this first costs little; discovering a conflict after launch means redoing the listing, the icons and the links.

---

## Step 1: Get your two "membership cards"

Before a store will even look at your app, you need to become a registered "developer" with them — think of it like needing a vendor's license before you're allowed to set up a stand at the farmers' market.

### Google Play (for Android)
- Sign up at the **Google Play Console** with a Google account.
- **One-time fee: $25.** You never pay this again, ever.
- You'll need a government ID for identity verification. Takes a day or two to get approved.
- **Plan for a waiting period.** Google has required new personal developer accounts to run a *closed test* — about 12 real testers, kept in it for about 14 days in a row — before the app may be released to everyone. Check the Play Console for the current rule when you sign up (it changes); if it applies, it adds about two weeks, so start the account early and recruit the testers while everything else is being finished. A business account (which asks for a D-U-N-S number) can have different rules.

### Apple App Store (for iPhone)
- Sign up for the **Apple Developer Program** with an Apple ID.
- **Fee: $99, every single year**, for as long as the app stays listed.
- If you want to register as a business (not just yourself personally), Apple asks for a legal business number (a "D-U-N-S number"), which can take a couple of weeks to get if you don't already have one. Registering as yourself personally is faster and totally fine to start with.
- You will also need an actual **Mac computer** at some point (more on why in Step 4) — Apple simply does not allow building iPhone apps any other way.

---

## Step 2: Put together the app's "trading card"

Every app on a store needs the same basic pieces, like a trading card needs a photo, stats, and a name:

- **App icon** — a square logo image, several sizes. 8w/me already has one (the "8" with leaves).
- **Price: Free, no in-app purchases, no ads.** 8w/me is free for everyone, so the listing is set to Free in both stores and there is nothing to configure for payments.
- **Screenshots** — a few pictures of the app in action, sized exactly how each store wants them. Easy to generate directly from the live app (or the demo mode, which has about 1,200 invented meals).
- **Short description** (one sentence) and **long description** (a paragraph or two) — what the app does and why someone would want it.
- **A privacy policy web page** — ✅ done: `https://atewithme.netlify.app/privacy` today, `https://atewithme.com/privacy` once the domain is connected. Both stores require the link. Use the final address in the listing.
- **A way to delete your account** — ✅ done, both inside the app and on a public page (`/delete-account`). Apple requires the in-app path; Google requires the public link.
- **An age/content rating questionnaire** — a short multiple-choice form each store makes you fill out. Five minutes, not technical. The honest answers: accounts are 18 or older; people can share meals and photos with people they have connected with; there is reporting and blocking; there is no payment and no ads; the app records a meal's position only when the person chooses to use their location for a place (saved with that entry, never tracked in the background). `supabase/ops/DATA_MAP.md` lists what is collected, why and where it goes, so the Google "Data safety" form and Apple's "App privacy" labels match the privacy policy exactly.
- **A reviewer login** — a working account on the live app (confirmed email, a few sample entries, not an admin). Put it in the review notes and change its password afterwards. Needs the email sender to be working first.

Because a meal can mention a child by name and carry a child's photo (typed or added by an adult on that meal; the profile no longer asks for family members' names or birthdays, and keeps no home address or birth year), the privacy paperwork is genuinely required before either store will approve the app. The policies say accounts are for adults only, and children appear only as content an adult enters; a lawyer's confirmation of that wording is still open (audit 3.8, 10.3).

---

## Step 3: The Android-specific steps

1. **Point the app at its final address, then build.** The shell loads the website from the address written into `capacitor.config.json`, and that address is copied *into* the app file when it is built — an installed app keeps the old one. It said `https://atewithme.netlify.app` until 2026-11-03; it now says `https://atewithme.com`, so the store version does not depend on the temporary address (an installed app keeps the address it was built with, so rebuild after any change).
2. **Finish the native shell.** A few native-only features (using your phone's real contacts and sending real texts) still need to be connected — this is normal app-development work, not a store requirement, but it also helps with Apple's "just a website" rule (Step 4).
3. **Create the signing key and build the final, signed app file** (called an "AAB"). The signing key is what proves every future update is really yours. **Lose it and you can never update the app**, so it is stored in two places the owner controls, never in the repository (audit 9.12). Building is a one-command step once the key exists.
4. **Create the app's listing** in the Google Play Console — paste in the trading-card pieces from Step 2 and fill in the Data safety form.
5. **Test with a small group first.** Google lets you release to a handful of real people (an "internal testing" or "closed testing" track) before the whole world can see it. For a new personal account this may be required (see Step 1).
6. **Submit for review.** Google's review is usually fast — often same-day to a couple of days.
7. **It goes live.** Anyone can now find and download it from the Play Store.

---

## Step 4: The Apple-specific steps (the harder half)

1. **You (or whoever has the Mac) need Xcode**, Apple's free app-building program — but it only runs on a Mac. There is no way around this; Apple doesn't allow building iPhone apps on Windows or Linux at all.
2. **Add the iPhone version of the shell** — one command, generates an iPhone project the same way the Android one already exists. Use the final `https://atewithme.com` address, as in the Android step.
3. **Build and sign the app** in Xcode, using the Apple Developer account from Step 1.
4. **Test with TestFlight first** — Apple's official "give it to some real people before the whole world" tool, similar in spirit to Android's testing track above.
5. **Create the listing** in **App Store Connect** (Apple's version of the Play Console) with the Step 2 trading-card pieces and the App Privacy answers.
6. **Submit for review.** This is the part most likely to cause delays: Apple has a real rule (nicknamed the "minimum functionality" rule) against apps that are "just a website wrapped in a box" with nothing that feels native. The contacts/texting/notifications work mentioned in Step 3 directly helps here, since it gives Apple's reviewers real native behavior to point to, not just a browser in disguise. First-time rejections asking for small changes are common and normal — it is not a sign anything is broken. The things Apple checks for an app like this are already in place: in-app account deletion, a privacy policy link, reporting and blocking, and a reviewer login (once the email sender works).
7. **If Google or another outside sign-in is ever added** (audit 6.6), Apple then requires a privacy-friendly option such as "Sign in with Apple" alongside it. Today sign-in is email and password only, so this does not apply yet.
8. **Once approved, it goes live** on the App Store, worldwide, immediately.

---

## Rough order of operations (the master checklist)

1. ☑ Register the domain (`atewithme.com`, 2026-10-07) and move its DNS to Cloudflare (2026-10-22).
2. ☑ Write the privacy policy, Terms and Contact page; add account deletion inside the app and on a public page; add the 18+ sign-up boxes; add report, hide, mute and block (all live by 2026-10-22).
3. ☑ Point the domain at the website, set up the email sender (Resend) and the `@atewithme.com` addresses (a catch-all forwards to one inbox), and change the contact address in the legal pages (all live 2026-10-27; a test message to hello@atewithme.com arrived on 2026-10-28). Still to do: consider a paid sending plan before the exhibition on Dec 11 (moved from Nov 14).
4. ☐ Check the 8w/me name for conflicts in both stores (Step 0).
5. ☐ Have a lawyer read the policies (audit 3.8); add a postal address to the Contact page.
6. ☐ Create the Google Play Console account ($25) — early, because of the closed-test waiting period.
7. ☐ Create the reviewer login; fill in the store forms from `supabase/ops/DATA_MAP.md`.
8. ☐ Android: set the final address, finish the native features, create the signing key, build the signed file, test with a closed group, then submit.
9. ☐ Create the Apple Developer Program account ($99/year) — can happen in parallel with step 8.
10. ☐ Get access to a Mac with Xcode, build the iPhone version, submit to TestFlight testers, then to the full App Store.

Android first is the right order — it's cheaper, faster, and far more forgiving, so any surprise (naming, policy wording, store rules you didn't expect) gets caught there before you spend the extra time and money getting through Apple's stricter review.

---

## What this costs, all in

| Item | Cost | How often |
|---|---|---|
| Google Play developer account | $25 | once, ever |
| Apple Developer Program | $99 | every year |
| Domain name `atewithme.com` (registered at Hostinger, 3 years) | already paid | renews 2029-10-07 |
| Cloudflare (DNS, inbound email addresses, bot check) | $0 | free plan |
| Email sender (Resend) | $0 at first (100 emails a day, 3,000 a month); about $20 a month for more | monthly, only if you outgrow the free plan |
| Trademark clearance check on 8w/me (recommended) | ~$300–800 | once |
| Everything else (building, testing, the app itself) | $0 | — can be done without paying anyone |

Paid Supabase plan (backups, a bigger database) is a separate decision from the stores; see audit items 4.1 and 2.1.

---

## What needs you personally, vs. what can just get built

**Only you can do these** (they need your personal identity, a credit card, or a legal decision):
- Creating the Google and Apple developer accounts (they're tied to your identity/payment method).
- The domain steps and the email-sender account (Cloudflare, Netlify, Resend, the Supabase email settings).
- Deciding whether to get the paid trademark opinion before launch, and having a lawyer read the policies.
- Giving the reviewers a login (it needs a real email address of yours or the project's).
- Physically having a Mac available for the iPhone build (buying, borrowing, or renting cloud-Mac time are all options if you don't have one).

**Everything else** — changing the addresses in the app once the domain works, finishing the native Android features, generating screenshots, drafting the store listings and form answers, building the signed Android file, building and submitting both apps — can be done as regular development work, the same way everything else in this project has been.
