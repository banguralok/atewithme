<!--
Draft of the next RELEASE_NOTES.md entry (nothing is deployed yet). Written 2026-10-22 for the deploy that carries migrations 038 to 049
and the changes since the tenth release. Review it, set the date to the day of the deploy, and move it to the top of RELEASE_NOTES.md in
the same commit as the push (the push gate refuses a push without it). No ids or keys in it: the file goes out on the public site.
-->

## [date of deploy] (eleventh release) — Adults-only sign-up with your agreement on record, help and deletion pages, safer deleting, and checks that grow with the app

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
- **Migrations 038 to 049**, each tried on the beta stage first and applied to production on [date], in order, before this app change. 038 makes the database refuse a sign-up without the age and Terms confirmation: the app change must follow straight after.
- The two server functions (`run-scheduled-deletions`, `gemini-proxy`) are redeployed with their new files.

### Known gaps, not changed in this release
- No backups yet (free plan), no bot protection on sign-up, sign-up and password-reset emails reach only your own team until a sender is set up, and an administrator still uses the same login as the owner's journal.
- The export covers entries and profile only; photo files are not in it.
- Sign-in alerts are not built, and a second factor for ordinary people is not offered: it would need the same insistence on every table and function, not only a screen.
- A person with many thousands of entries still has the whole journal loaded in the browser on each page; it is now downloaded only when it changed, but a very large journal can still be slow on an old phone.

### How it was checked
- About 700 access checks pass on the beta stage (0 fail); breaking the new rules on purpose in many ways was caught every time. About 530 automated tests pass. A real browser looked at every page at phone, tablet and desktop width.
- The real sign-up service refused two throw-away addresses on the beta stage; the daily clean-up was run against real stored photos there.

### If something looks wrong
- Restore the previous app version from Netlify (Deploys, pick the earlier one, Publish deploy). The migrations' undo steps are in their headers (undo 049 first, down to 038); 038's undo also needs the app rolled back first, or sign-ups break.
