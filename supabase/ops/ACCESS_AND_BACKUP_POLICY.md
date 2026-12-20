# Who can get into what, and how data is kept safe

Draft written 2026-10-22 (audit item 10.18; also 2.11, 4.1, 7.5, 9.2, 12.x). It says what should be true and marks with **[you]** the
things only the account owner can do. Review it, change what does not fit, and keep it. A policy nobody follows is worse than none: keep
it short enough to follow.

## 1. The accounts that matter

| Account | What it controls | Rule |
|---|---|---|
| Supabase (organisation and both projects) | all data, sign-in, functions, the secrets | a second trusted owner **[you]**; two-factor on every owner; never share a login |
| Netlify | what the live site serves, the domain | second owner **[you]**; two-factor |
| GitHub (the repository) | the code and what deploys | two-factor; no one else can push without you saying so |
| Google Cloud / AI Studio (the Gemini key) | the AI bill | two-factor; a budget alert and a spending cap (audit 5.1) **[you]** |
| The domain registrar (atewithme.com) | the address of everything, and email | two-factor; registrar lock on |
| The email sender (Resend, Postmark or Brevo, once chosen) | mail from the app | two-factor; only the sending domain's records |
| The admin login in the app | roles, reports, limits, deletions | a separate login that has no journal and is used for nothing else (audit 12.1 **[you]**); the owner's own journal account should not stay an admin (12.6) |

The admin screens have their own second step (migration 047): once an authenticator app is set up from Insights, "Protect the admin
login" can switch on a requirement that every admin screen and function, and the manual deletion run, need a sign-in that has given the code.
Turn it on **[you]** as soon as the app is set up and the recovery codes are stored; to get back in after losing the phone, see the runbook
(the switch is one SQL statement). It protects the admin powers only: the owner's journal is still behind the password alone, which is one more
reason to keep the admin on its own login (12.1).

Two-factor means an authenticator app, not text messages. Recovery codes are printed or kept in a password manager, and a written note
of where they are is kept with the backup person.

## 2. Secrets

- Live in Supabase's Edge Function secrets and Vault, and in Netlify's settings, never in the repository (a test fails if a key-looking
  string is committed).
- The **service role key** exists only inside Supabase's own functions. It is never in the app, a laptop file or a chat.
- Rotate a key at once if it may have been seen (BREACH_RESPONSE_PLAN.md), and otherwise once a year **[you]**; write the date in the log.
- The one value that must stay in the repository is the project's public (anon) key; it is public by design and only works within the row rules.

## 3. What the code can and cannot do (already in place)

- A signed-in person reaches only their own rows and what has been shared with them, enforced by the database. A test kit proves it on
  the beta stage before any change goes to production (supabase/tests/harness.sql, about 700 checks).
- Only an admin can use the admin functions; a test fails if any admin function forgets the check.
- Admin actions (roles, limits, reports, the blocked-email list, who is admin, manual deletion runs) are written to a log nobody can edit.
- Production only accepts changes that passed on beta first: a guard blocks anything else from the working session, and CI re-checks.

## 4. Looking at people's data

Nobody on the team reads entries as a habit. The admin screens show names, counts and activity, never an entry's text. The only reasons
to open a person's rows directly (the database editor) are to deal with a report, fix a problem they asked us to look into, or because
the law requires it, and each time a line goes in the private log: who, whose, why, when.

## 5. Backups

**Today there are none** on the free plan (audit 4.1). That is the single largest risk to people's journals. Before launch **[you]**:

1. Move production to the paid plan that keeps daily backups (and no pausing).
2. Before every production change, take a manual dump (Supabase > Database > Backups, or `pg_dump`) and keep it for 30 days.
3. **Restore it once** onto the beta stage to prove it works, and write the date down. A backup never restored is a hope.
4. Tell people the truth on the Privacy Policy page (it says "no separate backups" until this is done; change that sentence when it is).

## 6. When someone leaves or a laptop is lost

Remove their access to each account in section 1 the same day; rotate any key they could see; sign the laptop out of every account
(Supabase, Netlify, GitHub, Google) from another device. The owner's own laptop: disk encryption on, a screen lock, no one else's logins on it.

## 7. Review

Read this once a quarter and after any incident. Update the date: ______.
