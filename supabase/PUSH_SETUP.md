# Switching on push notifications (audit row 18.75)

The code is built and proven on the beta stage. What is left is the part only the owner can do: keys, and one setting per project.
**Never paste a private key or a secret into a chat, a file in this project or a commit.** Type them into the Supabase dashboard yourself.

## What people will get

- **Activity:** someone shares an entry with you, reacts to one, hands one over, or a possible duplicate or missing detail needs a look.
- **Gentle reminders:** a nudge to write a meal down. At most one every six days, 5 to 7 in the evening their time, only to someone who
  has not written anything for a week (or a month), or has no entry a day after joining.
- **On this day:** at 9 in the morning their time, a meal they wrote down on this date in an earlier year (only if they have one).
- **Quiet hours:** 9 PM to 8 AM by default, changeable. A message made in them waits until they end.
- Every message is plain: a title and a few words, never a dish or a person's name. The details are in the app. Not sent: anything about
  signing in, passwords or the profile. No email is sent.
- Each person chooses, on their Profile page, per kind, and can turn it off for a device. Nothing is asked until they tap.

## A. Browsers (Android Chrome, desktop, and an iPhone once 8w/me is on its Home Screen)

1. In a terminal: `node scripts/make-vapid-keys.mjs`. It prints a PUBLIC and a PRIVATE key and stores nothing.
2. Put the PUBLIC key in `js/push-config.js` as `vapidPublicKey` and tell Claude (or deploy it yourself). Until it is set, browsers are
   not offered notifications.
3. In the Supabase dashboard, for each project (beta first): **Edge Functions, send-push, Secrets**:
   `VAPID_PRIVATE_KEY` = the PRIVATE key, `VAPID_PUBLIC_KEY` = the PUBLIC key, `VAPID_SUBJECT` = `mailto:hello@atewithme.com`.
   Use the same pair for both projects, or make a second pair for beta and put its public key in the beta site's config.

## B. One setting per project (the scheduler)

The scheduler wakes the function each minute when something is waiting. It reuses the two entries the deletion sweep already has in Vault
(`cron_secret`, `sweep_anon_key`) and needs one more, per project. In the **SQL editor** of that project, once:

```sql
select vault.create_secret('https://<PROJECT-REF>.supabase.co/functions/v1/send-push', 'push_url');
```

Beta's project ref is the one in the beta dashboard address; production's is `gbuuolhtsfzsaldsprfl`. Until this exists, nothing is sent.

## C. What Claude does at the release

1. Apply migration 054 to production (beta has it, proven: 887 checks). Database first, then the code.
2. Deploy the `send-push` function to production (three files: `index.ts`, `core.mjs`, `transports.mjs`).
3. Deploy the website with the public key in `js/push-config.js`. The Notifications card then appears on the Profile page in browsers
   that support it.
4. Try it on beta first: turn notifications on in a browser, then in the SQL editor of beta run
   `insert into public.notifications (user_id, type, message) values ('<your user id>', 'reaction', 'test');` and the push should arrive
   within a minute. The Profile page shows "Notifications are on for this device".

## D. The phone apps (not switched on yet)

The apps use the phones' own push services, through Capacitor's PushNotifications plugin. `js/push.js` already handles it; the plugin is
**not** in the apps yet because it must not be added before its accounts exist (an Android app without its Firebase file can crash).

**Android (free):** create a Firebase project, add an Android app with the id `com.alokbangur.atewithme`, download `google-services.json`
into `android/app/`, create a service-account key (Project settings, Service accounts, Generate new private key) and paste the whole JSON
into the function secret `FCM_SERVICE_ACCOUNT`. Then Claude adds the plugin, builds the app and proves it.

**iPhone (needs the $99 Apple developer account):** turn on the Push Notifications capability for the app id, create an APNs key (a `.p8`
file), and set the function secrets `APNS_KEY_P8` (the file's text), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`
(`com.alokbangur.atewithme`) and `APNS_ENV` (`sandbox` for test builds, `production` for TestFlight and the App Store). Then Claude adds
the plugin and the `aps-environment` entitlement (which a free Apple ID cannot sign, so it waits for the paid account).

## E. Not built yet

- **The nearby-place nudge.** It is meant to work on the phone only: the phone keeps a short list of places you or your connections have
  eaten at and wakes up near one at a mealtime, so your position never reaches our servers. It needs native code for each phone
  (region monitoring on iPhone, geofencing on Android), the "always" location permission and, on Android, Google Play's background
  location declaration. The settings already have the switch's place in the database (`notification_prefs.places`), but the card shows
  no switch for it until the code exists.
- **Opening the right page from an app notification.** Browser notifications open the right page; for the apps this is added with the
  plugin (a tap handler that opens only a page of this app).
