# Sign-in emails that open the app (twenty-sixth release)

**Owner action, production project only (`gbuuolhtsfzsaldsprfl`). Do this AFTER the release is live (https://atewithme.com/confirm opens a page that says "This link did not work" when opened without a token) and BEFORE or WITH the new iPhone build reaching people.** Leave the beta stage's templates alone: its tokens would be sent to atewithme.com and fail there.

## Why
The default emails link to `https://gbuuolhtsfzsaldsprfl.supabase.co/auth/v1/verify?...`. iPhone decides whether a link opens the app by the address that was tapped, and that address is Supabase's, so it always opens Safari. The new emails link to `https://atewithme.com/confirm?...`. In the iPhone app (version 1.0.1 and later, with the site's association file) that opens the app; everywhere else it opens the same page in a browser, which confirms the address and goes on. A side benefit: the one-time code is used by the page's script, not by simply fetching the link, so mail programs that pre-fetch links no longer use it up.

## Before you start
1. Supabase dashboard, production project → Authentication → **URL Configuration**: **Site URL** must be exactly `https://atewithme.com` (the templates below use `{{ .SiteURL }}`). If it is something else, change it first or replace `{{ .SiteURL }}` by `https://atewithme.com` in the templates.
2. Authentication → **Email Templates**. For each template below, first copy the existing text somewhere safe: that is the undo.

## Confirm signup
Subject can stay as it is. Replace the body's link, for example with:

```html
<h2>Confirm your email</h2>
<p>Welcome to 8w/me. Tap the button to confirm your email and sign in.</p>
<p><a href="{{ .SiteURL }}/confirm?token_hash={{ .TokenHash }}&type=signup">Confirm my email</a></p>
<p>If you did not create an account, you can ignore this email.</p>
```

## Reset password
```html
<h2>Reset your password</h2>
<p>Tap the button to choose a new password.</p>
<p><a href="{{ .SiteURL }}/confirm?token_hash={{ .TokenHash }}&type=recovery">Choose a new password</a></p>
<p>If you did not ask for this, you can ignore this email.</p>
```

## Magic link (only if you use it)
```html
<h2>Your sign-in link</h2>
<p><a href="{{ .SiteURL }}/confirm?token_hash={{ .TokenHash }}&type=magiclink">Sign in to 8w/me</a></p>
```

Leave **Invite user**, **Change email address** and **Reauthentication** as they are (the page does not handle them yet).

## Test it, in this order
1. Create a new account on https://atewithme.com with an address you can read (a plus-address such as `you+test1@gmail.com` works). Open the email on your iPhone with the 8w/me app installed (version 1.0.1 or later) and tap the button. It should open the app, signed in, on your journal. On a computer, or without the app, it should open the website and take you to the journal.
2. Ask for a password reset for the same account and tap its button: it should show the "Set a New Password" page.
3. Tap the same link a second time: the page should say the link did not work and offer "Go to sign in".
4. If anything is wrong, paste the old text back into the template. Nothing else needs undoing.

## What is not proven
The success path of `confirm.html` (a real one-time code turned into a session) has been run only in tests and in the offline demo, never against Supabase with a real email. The iPhone hand-over needs the new build and cannot be tried before it is on TestFlight. Mail programs that open links inside their own browser (some Gmail and Outlook views) may not hand the link to the app; the person then lands on the website, signed in, as before.
