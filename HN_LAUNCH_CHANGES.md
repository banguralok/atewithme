# Hacker News launch: every change, and how to undo each one

Kept so the launch can be taken back completely. Newest entries at the bottom. Nothing here has been pushed or switched on unless its line says so.
Context and the rules this prepares for: HACKER_NEWS_LAUNCH_REVIEW.md.

## Decision (owner, 2026-12-22)
Do both: (1) a public demo that needs no sign-up, and (2) the country block lifted for the launch. Both as separate, reversible versions.

## Change 1: the public demo site (built, not published)
- **What:** a generated git branch `demo` = the live pages running on the invented data in `dev/seed.js` and `dev/fake-supabase.js` (about 1,200 made-up meals, already signed in, nothing real). It has no Supabase project, so it cannot read or write anything real. Shown to every country (its copy of the country gate is deleted). "[DEMO]" in every tab title, the harness's own "DEMO DATA, not your real journal" bar at the bottom of every page, noindex. The invented signed-in person is called "Sam" (the generator renames the owner's first name in the two data files), so visitors are not greeted with a real person's name.
- **Files added to the live code branch (do nothing there):** `scripts/make-demo-branch.mjs`, `scripts/update-demo.sh`, `tests/demo-site.test.mjs`, this file. All are blocked from the website by the redirect rules (`/scripts/*`, `/tests/*`).
- **Where it was built:** local branch `hn-launch-demo` (the generator) and local branch `demo` (the generated site). Rebuild any time: `scripts/update-demo.sh hn-launch-demo`, later `scripts/update-demo.sh` once the generator is on `multiuser-edition`.
- **Decided 2026-12-22:** publish it as its OWN Netlify site, not as a branch deploy of the live site, so the live site is untouched. The site is `atewithme-demo` (id 4d01df0a-5414-4086-8115-35d1c22749c3, address http://atewithme-demo.netlify.app). Only the public site files go to it (146 files, 3.4 MB: pages, css, js, fonts, icons, the two invented-data files; no database files, tests, scripts or documents), exported from the `demo` branch.
- **To undo:** delete the `atewithme-demo` site in Netlify (Site configuration, General, Danger zone, Delete this site). The live site `atewithme` is a different site and is untouched. Then `git branch -D demo`. To remove the generator too, delete branch `hn-launch-demo` (or revert its commit if it was merged).

## Change 2: lifting the country block (prepared, NOT done)
- **How it works:** the block is a Netlify edge function (`netlify/edge-functions/country-gate.js`). It has a built-in off switch: the Netlify environment variable `COUNTRY_GATE` set to `off`, then a redeploy. No code changes.
- **To lift it (owner's go needed, affects the live site):** Netlify, Site configuration, Environment variables, add `COUNTRY_GATE` = `off`, then Deploys, Trigger deploy. Log the date and time here when done.
- **To put it back (undo):** delete that variable (or set it to anything but `off`), trigger a deploy. Everyone outside the nine countries is blocked again from that deploy on. Log it here.
- **Before lifting, know this:** the Terms and Privacy Policy were written for the nine countries only. The Privacy Policy names regulators for the UK and Switzerland and adds a line for Canada, Australia, Singapore, Malaysia and the UAE. It does not cover the European Union (no EU representative or supervisory authority is named). People who sign up from outside the nine countries during the open period are real accounts with real data. If you later turn the gate back on, those accounts stay and are not removed by the gate. This is a legal call for the owner; I have not checked what the EU needs.
- **Narrower option (not built):** keep the gate on and let the demo carry the launch. The demo collects no personal data, so it has none of this exposure. The Show HN rule only asks that people can try the thing.

## Log of actions
| Date | Action | By | Undone? |
|---|---|---|---|
| 2026-12-22 | Generator, updater script, tests and this file written on local branch `hn-launch-demo` (not pushed). | Claude | n/a |
| 2026-12-22 | Local branch `demo` built and checked in the browser (banner, invented data, no outside requests, no console errors). Not pushed. | Claude | n/a |
| 2026-12-22 | Created the separate Netlify site `atewithme-demo` (new sites on this team start with team-login required for visitors; switched that off for this site only so the public can open it). The live site `atewithme` was read back afterwards: its access settings are unchanged. Nothing deployed to it yet. | Claude (owner asked) | no |
| 2026-12-22 | Deployed the demo to `atewithme-demo`: 146 public files exported from the `demo` branch (e9b1614) and uploaded with Netlify's own deploy helper (`@netlify/mcp` 1.23.0, run from the clean export folder, not the repo). Deploy id 6b2ad3c9b88e836bc662ea4c, address https://atewithme-demo.netlify.app. Checked from outside: pages 200, repo files and `/dev/beta.local.json` 404, no live or beta project address in the files, no outside requests, "[DEMO]" title, greeting "Sam", noindex. The live site `atewithme.com` was re-read afterwards and still serves its own configuration. | Claude (owner asked) | no |
| 2026-12-22 | Demo revised after outside feedback and redeployed to `atewithme-demo` (deploy 6b2b53ac2dfaec67f18dd394, `demo` branch 55bd0a1): (1) the address now opens the journal (forced redirect from / to /entries.html; the marketing home page stays at /index.html), because a landing page is not a Show HN; (2) "Ask your journal" answered a bare "{}" in the demo, so `scripts/demo-site.js` (copied to `dev/demo-site.js` on the demo branch only) now answers "best X" and "how many" from the invented meals, marks each answer "Demo answer:", and says plainly when it cannot answer; (3) the DEMO DATA bar says the AI features are simple stand-ins and links to the real app. Smart fill in the demo is still a small keyword rule, not the real AI, and the note says so. Undo: redeploy the earlier `demo` commit (e9b1614) or delete the site. | Claude (owner asked) | no |

