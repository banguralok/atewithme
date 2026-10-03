# How to Get 8w/me Onto the App Store and Google Play

*Written in plain English — no tech background needed. Think of this as the instruction manual for turning "a website on my phone" into "a real app you download like any other."*

---

## The big idea, in one paragraph

Right now, 8w/me lives on the internet — your phone just shows you a web page that *looks* like an app. To put it in the Apple App Store or Google Play Store, it has to become a real, installable app file that those stores can check, approve, and hand out. The good news: you don't have to rebuild 8w/me from scratch. A tool called **Capacitor** wraps the exact same website you already have inside a little "shell" that phones recognize as a real app — like putting your existing lemonade stand inside a proper food truck instead of building a new stand from scratch. That wrapping work is **already started for Android** (more on that below) and **hasn't been started for iPhone yet**.

Two different stores, two different sets of rules:
- **Google Play Store** (Android phones, like Samsung) — cheaper, faster, more forgiving.
- **Apple App Store** (iPhones) — pricier, slower, and much stricter about approving apps.

---

## Where things stand today (checked just now)

| | Status |
|---|---|
| Android "shell" app | ✅ Built, installed on a real test phone, works without needing your laptop on. Not yet submitted anywhere. |
| iPhone "shell" app | ❌ Not started yet. |
| Final app name | ✅ **8w/me** ("Ate With Me"). ❌ Not yet checked for conflicts, and the domain is not yet registered (see Step 0). |
| Google Play developer account | ❌ Not created. |
| Apple developer account | ❌ Not created. |
| Privacy policy / account deletion / legal basics | ❌ Not built — both stores require this, no exceptions. |

---

## Step 0 (do this before anything else): Confirm the final name

The app's name is now **8w/me** — pronounced and spelled out as **"Ate With Me"** — and the website address being claimed is **atewithme**. The old name ("Bite Book") was retired because someone else already owned it; see `ROADMAP.md`'s "Naming" section for that story.

The same lemonade-stand lesson applies to the new sign: before the name goes on a store listing, check that nobody already owns something confusingly close to it. **That check has not been done yet for 8w/me.** Specifically:

- Search both stores for anything named like "Ate With Me", "Eat With Me" or "8 With Me".
- Do a trademark search, including similar-sounding names. A paid clearance opinion (~$300–800) is the safe version; it is recommended but optional.
- Register the **atewithme** domain (only you can do this — it needs your payment method) and grab matching social handles.

Doing this first costs little; discovering a conflict after launch means redoing the listing, the icons and the links.

---

## Step 1: Get your two "membership cards"

Before a store will even look at your app, you need to become a registered "developer" with them — think of it like needing a vendor's license before you're allowed to set up a stand at the farmers' market.

### Google Play (for Android)
- Sign up at the **Google Play Console** with a Google account.
- **One-time fee: $25.** You never pay this again, ever.
- You'll need a government ID for identity verification (new requirement). Takes a day or two to get approved.

### Apple App Store (for iPhone)
- Sign up for the **Apple Developer Program** with an Apple ID.
- **Fee: $99, every single year**, for as long as the app stays listed.
- If you want to register as a business (not just yourself personally), Apple asks for a legal business number (a "D-U-N-S number"), which can take a couple of weeks to get if you don't already have one. Registering as yourself personally is faster and totally fine to start with.
- You will also need an actual **Mac computer** at some point (more on why in Step 3) — Apple simply does not allow building iPhone apps any other way.

---

## Step 2: Put together the app's "trading card"

Every app on a store needs the same basic pieces, like a trading card needs a photo, stats, and a name:

- **App icon** — a square logo image, several sizes. 8w/me already has one (the "8" with leaves).
- **Price: Free, no in-app purchases, no ads.** 8w/me is free for everyone, so the listing is set to Free in both stores and there is nothing to configure for payments.
- **Screenshots** — a few pictures of the app in action, sized exactly how each store wants them. Easy to generate directly from the live app.
- **Short description** (one sentence) and **long description** (a paragraph or two) — what the app does and why someone would want it.
- **A privacy policy web page** — a plain-English page explaining what information the app collects (photos, names, birthdays) and what happens to it. **Both stores legally require a link to one before they'll even review the app** — this doesn't exist yet and has to be written.
- **A way for someone to delete their own account from inside the app** — Apple has required this since 2022, no exceptions. Doesn't exist yet either.
- **An age/content rating questionnaire** — a short multiple-choice form each store makes you fill out (e.g., "does your app show violence?" "does it collect data from children?"). Five minutes, not technical.

Because 8w/me stores children's names, birthdays, and photos (added when a parent tags a family member), this privacy/deletion paperwork isn't just a formality here — it's genuinely required before either store will approve the app. This is tracked in `ROADMAP.md`'s "Legal and compliance gaps" section as work that becomes mandatory the moment there's a public store listing.

---

## Step 3: The Android-specific steps

1. **Finish the native shell.** The Android wrapper already runs, but a few native-only features (using your phone's real contacts and sending real texts) still need to be connected — this is normal app-development work, not a store requirement, but worth finishing first since adding features later means resubmitting anyway.
2. **Build the final, signed app file** (called an "AAB"). This is a one-command step once everything above is ready — it produces the actual file you upload.
3. **Create the app's listing** in the Google Play Console — paste in the trading-card pieces from Step 2.
4. **Test with a small group first.** Google lets you release to a handful of real people (an "internal testing" or "closed testing" track) before the whole world can see it — a safety net, worth using.
5. **Submit for review.** Google's review is usually fast — often same-day to a couple of days.
6. **It goes live.** Anyone can now find and download it from the Play Store.

---

## Step 4: The Apple-specific steps (the harder half)

1. **You (or whoever has the Mac) need Xcode**, Apple's free app-building program — but it only runs on a Mac. There is no way around this; Apple doesn't allow building iPhone apps on Windows or Linux at all.
2. **Add the iPhone version of the shell** — one command, generates an iPhone project the same way the Android one already exists.
3. **Build and sign the app** in Xcode, using the Apple Developer account from Step 1.
4. **Test with TestFlight first** — Apple's official "give it to some real people before the whole world" tool, similar in spirit to Android's testing track above.
5. **Create the listing** in **App Store Connect** (Apple's version of the Play Console) with the Step 2 trading-card pieces.
6. **Submit for review.** This is the part most likely to cause delays: Apple has a real rule (nicknamed the "minimum functionality" rule) against apps that are "just a website wrapped in a box" with nothing that feels native. The contacts/texting/notifications work mentioned in Step 3 directly helps here, since it gives Apple's reviewers real native behavior to point to, not just a browser in disguise. First-time rejections asking for small changes are common and normal — it is not a sign anything is broken.
7. **Once approved, it goes live** on the App Store, worldwide, immediately.

---

## Rough order of operations (the master checklist)

1. ☐ Check the 8w/me name for conflicts and register the atewithme domain (Step 0) — before anything else gets a public face.
2. ☐ Write a plain privacy policy page and add an in-app "delete my account" option.
3. ☐ Create the Google Play Console account ($25).
4. ☐ Finish wiring up Android's native features, build the signed app file, submit to Android testers, then to the full Play Store.
5. ☐ Create the Apple Developer Program account ($99/year) — can happen in parallel with step 4.
6. ☐ Get access to a Mac with Xcode, build the iPhone version, submit to TestFlight testers, then to the full App Store.

Android first is the right order — it's cheaper, faster, and far more forgiving, so any surprise (naming, policy wording, store rules you didn't expect) gets caught there before you spend the extra time and money getting through Apple's stricter review.

---

## What this costs, all in

| Item | Cost | How often |
|---|---|---|
| Google Play developer account | $25 | once, ever |
| Apple Developer Program | $99 | every year |
| Domain name `atewithme.com` (checked available 2026-10-03, quoted $16) | $16 | every year |
| Trademark clearance check on 8w/me (recommended) | ~$300–800 | once |
| Everything else (building, testing, the privacy policy, the app itself) | $0 | — can be done without paying anyone |

---

## What needs you personally, vs. what can just get built

**Only you can do these** (they need your personal identity, a credit card, or a legal decision):
- Creating the Google and Apple developer accounts (they're tied to your identity/payment method).
- Registering the atewithme domain.
- Deciding whether to get the paid trademark opinion before launch.
- Physically having a Mac available for the iPhone build (buying, borrowing, or renting cloud-Mac time are all options if you don't have one).

**Everything else** — writing the privacy policy page, building the account-deletion feature, finishing the native Android features, generating screenshots, filling out the store listings, building and submitting both apps — can be done as regular development work, the same way everything else in this project has been.
