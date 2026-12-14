# If personal data is exposed: what to do

A template written 2026-10-22 (audit item 10.11). It is not legal advice, and the legal clocks below must be confirmed by a lawyer
(audit 3.8). Fill in the blanks in square brackets once, now, so that on the day you only follow it.

## 0. Who and where

- Incident lead: [Alok Bangur]. Backup person with access to Supabase, Netlify and the domain: [name, phone] (audit 2.11: there is none yet).
- Contact for people: [the address on the Contact page]. Legal adviser: [name, phone].
- Private incident log (a document only the people above can open): [link].

## 1. The first hour: stop it and write down the time

1. **Write down when you learned of it** and who told you. Everything later is counted from here.
2. **Stop the leak without destroying evidence.** Use the switches in RUNBOOK.md section 2 (sign-ups off, AI off, ban an account,
   pause sharing). To cut off a stolen key: Supabase > Settings > API: generate new keys (this logs everyone out and changes what the app
   uses: do it only if a key was exposed, then deploy the new public key); rotate the Gemini key in Google Cloud; change the passwords
   of any account that was used (Supabase, Netlify, GitHub, Google, domain registrar) and turn on two-factor.
3. **Do not delete logs, rows or files** to "clean up". The audit log (Insights > What admins did), Supabase Auth logs and Netlify
   logs are your evidence. If you need a copy, export them first.

## 2. Find out what happened (same day)

Answer in the log, with times:
- What data? (Entries, photos, names of companions typed on meals, the month and day of a birthday, emails, phone numbers of invitees,
  password hashes, AI conversation text.) The data map is supabase/ops/DATA_MAP.md; the tables are in supabase/SCHEMA_CURRENT.md.
- Whose, and how many people? Which country or state are they in? (Rules differ.)
- How did it happen, and is it over? (A stolen key or login, a mistake in a rule, a bug in the app, a provider incident.)
- Was the data readable by the person who got it (a password hash alone is not the same as a journal)?
- Did anyone act on it (look at it, copy it, publish it)?

## 3. Who must be told, and when (confirm each with your lawyer)

| Who | When (as understood on 2026-10-22; verify) | Notes |
|---|---|---|
| New Jersey State Police, then affected New Jersey residents | New Jersey's breach law asks that the Division of State Police is told BEFORE customers are, and customers "in the most expedient time possible and without unreasonable delay". It covers a name with certain identifiers, and an online account's user name or email with a password or security answer. | Operating state per the Terms. Get the exact current wording from your lawyer. |
| Other US states' residents | each state has its own law and deadline | the lawyer tells you which apply to the people actually affected |
| Data protection regulator and people, if people in the EU or UK are affected | the regulator within 72 hours of becoming aware, unless the risk is unlikely; people without undue delay when the risk is high | the app is open to anyone who signs up, so this can apply |
| India's CERT-In, if people in India are affected | its 2022 directions ask for reporting of cyber incidents within 6 hours | the Terms mention an Indian Grievance Officer |
| Supabase, Netlify, Google (the providers involved) | right away, if the incident is theirs or needs their logs | support tickets; keep the reference numbers in the log |
| Apple and Google (the stores), once the app is listed | if their rules say so for the kind of incident | check each store's developer terms |
| People themselves | once you know whose data it was | use the template in section 4 |

## 4. The message to people (adapt; plain words, no jargon)

> Subject: A security problem with your 8w/me account
>
> On [date] we found that [what happened, in one or two sentences]. It affected [what data] for [you / some 8w/me accounts].
> What we have done: [stopped it / fixed it / reset X]. What you should do: [change your password; be careful of messages that
> mention your meals or places; nothing else is needed]. We are sorry. You can write to [contact address] with any question, and we
> will answer within 3 days. We will tell you if we learn anything that changes this.

Send it from the contact address, to the email on each affected account (one message each, no list of other people's addresses
visible). Keep a copy and the list of who got it.

## 5. Afterwards (within two weeks)

Fix the cause and add a test that would have caught it (the repository's habit: a test for every hole). Record in the audit document
what was changed. Update the privacy page if what you do with data changed. Tell the backup person what you learned.

## Practice

Once before launch, read this with the backup person and walk through section 1 on the beta stage (change a key, ban a test user,
find the entry in the audit log). Ten minutes, and the first real time will not be the first time.
