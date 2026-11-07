# Switching on "Continue with Google" (audit item 6.6, row 18.73)

The code is built and proven on the beta stage and in the simulator. What is left is the part only the owner can do: a Google
sign-in client, and two settings in each Supabase project. **Never paste the client secret into a chat, a file or a commit.** Type it
into the Supabase dashboard yourself.

Do it on the **beta stage first** (project `atewithme-beta-stage`), try it, then do production.

## Order matters

1. Migration 052 must be on the project **before** the Google provider is switched on there. Without it, every Google sign-up is
   refused by the database (the age-and-Terms guard) and the person sees "We couldn't create an account for that address."
   The beta stage already has it. Production gets it when we deploy; tell Claude when you are ready.
2. Then the Google client, then the Supabase provider, then the redirect list, then a real sign-in.

## A. Google: one client for both projects

In the Google Cloud console (the project that owns your Gemini key is fine, or make a new one called "8w/me sign-in"):

1. **APIs & Services → OAuth consent screen** (now "Google Auth Platform → Branding"):
   - App name `8w/me`, user support email `hello@atewithme.com`, developer contact email the same.
   - Authorized domain `atewithme.com`. Home page `https://atewithme.com`, privacy policy `https://atewithme.com/privacy.html`,
     terms `https://atewithme.com/terms.html`.
   - Scopes: only the three that are listed by default (`openid`, `email`, `profile`). These need no Google review.
   - **Publish the app** (Audience → "In production"). While it says "Testing", only the test users you list can sign in and their
     sign-ins expire after a week. This is the step people forget.
2. **Clients → Create client → Web application**, name `8w/me web and apps`:
   - Authorized JavaScript origins: `https://atewithme.com`
   - Authorized redirect URIs (one per Supabase project, copy each from its own dashboard, Authentication → Providers → Google, "Callback URL"):
     - `https://wsalcbjmbhfirczzwvpq.supabase.co/auth/v1/callback` (beta stage)
     - `https://gbuuolhtsfzsaldsprfl.supabase.co/auth/v1/callback` (production)
3. Keep the **Client ID** and **Client secret** open for step B. No Android or iPhone client is needed: both apps sign in through
   the phone's own browser and the same web client.

## B. Supabase: in each project (beta first)

1. **Authentication → Sign In / Providers → Google**: switch on, paste the Client ID and the Client secret, save.
   Leave "Skip nonce checks" off.
2. **Authentication → URL Configuration → Redirect URLs**: make sure these are all on the list (add what is missing):
   - `https://atewithme.com/**` (the website; it is probably there already)
   - `com.alokbangur.atewithme://login-callback` (the Android and iPhone apps, exactly this)
   - beta only, for trying it from your Mac: `http://localhost:5175/login.html`
3. Confirm **Allow new users to sign up** is on (it is) and that **Confirm email** is still on (do not change it: it protects
   the email form).

The button on the sign-in page appears **by itself** once Google is switched on in a project: the page asks the project which
providers are on, so nothing half set up is ever shown. Until you finish step B in production, people there see no Google button.

## C. Try it

- Beta, from your Mac: `python3 scripts/dev-server.py 5175 --beta`, open `http://localhost:5175/login.html`, tap **Continue with
  Google**, pick an account. Expected: back on the page for a moment, then **Before you continue** (18 or older, Terms), then the
  profile page for a new account or the journal for one that has a name.
- A second sign-in with the same Google account goes straight in (no questions again).
- Cancelling Google's window says "Sign-in was cancelled". Nothing is created.
- In the phone apps, the same button opens the phone's browser and returns to the app by itself.
- A Google address that already has an email account here is linked to it by Supabase (same person, same journal).

If something fails, Supabase dashboard → **Logs → Auth** has the reason; tell Claude what it says.

## What this does not do yet

- **Apple.** The database already allows it. It needs the $99 Apple developer account (a Services ID, a key and your team id go into
  the Supabase Apple provider), then Claude adds the Apple button with Apple's official artwork and `'apple'` in
  `PROVIDERS` in `js/social-login.js`. Apple requires it in the iPhone app once Google is offered. One thing to know: Apple can hide
  a person's real address behind a relay address (Hide My Email). An invitation sent to their real address will then not match their
  account (invitations work for the confirmed address only, migration 040).
- **Facebook.** Not built, and I would not: Meta needs business verification and an app review, and a Facebook account may have no
  usable or verified email, which the sharing rules depend on. Adding it later is a one-line change in migration form
  (`legal_signup_social_providers()`).
- **A database cut-off for the age and Terms question.** The app never lets a signed-in person past the agreement page, but the
  database does not yet refuse writes from an account that never agreed (true of accounts older than migration 038 too). A script
  holding such an account's token could write without ticking the boxes. The planned cut-off date step closes it for all of them.
