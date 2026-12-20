# 8w/me — rules for working in this repo

## The release rule (not optional)

Every change goes **branch → beta stage → tests → production**. Never straight to production.

- Two Supabase projects: **production** `atewithme` (`gbuuolhtsfzsaldsprfl`, real people) and the **beta stage** `atewithme-beta-stage` (`wsalcbjmbhfirczzwvpq`, a masked copy). See `supabase/ENVIRONMENTS.md`.
- **Never run tests, load tests, test data or rehearsals on production.** Production only gets read-only queries and migrations that already passed on the beta stage. A hook (`.claude/hooks/guard_supabase.py`) blocks anything else; do not work around it.
- **Database change** (full steps in `supabase/RELEASING.md`):
  1. write the migration in `supabase/migrations/`;
  2. apply it to the beta stage, run `select test_harness.run_matrix(true);`, fix any `FAIL` and re-test (undo steps live in the migration header);
  3. save the report, run `scripts/record_beta_pass.py <migration> --report <file>`;
  4. say the plan to the user, then apply the *same* SQL to production;
  5. read-only checks on production (structure fingerprints equal to beta, table counts unchanged, advisors), then `scripts/record_prod_apply.py <migration> --note "..."`.
- **App code change:** database first, code second. Commit on a branch; push to `multiuser-edition` (which Netlify deploys) only when the user says to deploy. The `.githooks/pre-push` gate refuses it while any migration is not yet on production.
- `scripts/release_status.py` shows where every migration stands.
- **Every deploy adds an entry to `RELEASE_NOTES.md`** in the same commit (template in `supabase/RELEASING.md`, "Release notes"). The pre-push gate refuses a deploy push that changes the app or the database without it.
- CI (`.github/workflows/ci.yml`) re-runs the beta check on every push; it applies pending migrations in a rolled-back transaction, so **name the beta `apply_migration` exactly like the file (without `.sql`)** and keep migrations transaction-safe. The GitHub production environment and release workflow are deliberately later; production stays manual + guarded until then.

## Parked changes (not to be deployed)

- `supabase/PARKED.txt` lists changes the owner has parked: built and tested, but **not to be applied to production, merged into `multiuser-edition` or `main`, or deployed with other changes** until the owner says so. Their work lives on a `parked/...` branch. Today: nothing is parked (051, the profile that stops collecting a home address, family names and the year of a birthday, was parked 2026-10-29 and un-parked by the owner on 2026-11-10).
- Never merge, cherry-pick or copy files from a parked branch into a deployed branch, and never apply its migration anywhere, without the owner's explicit go. `scripts/release_status.py` (run by the push gate) refuses a branch that carries a parked migration.
- While a change is parked, **keep the beta stage equal to production** (the parked migration is not applied there), so proofs for other changes mean something. To un-park: owner says so, merge the branch, re-apply and re-prove on beta, then follow the normal release steps and delete the line from `PARKED.txt`.

## Product decisions already made (do not "fix")

- **Shared entries survive the owner pausing or deleting.** Recipients keep access when the owner pauses or requests deletion (decided 2026-10-10); on a real deletion the entry becomes the first recipient's own. Do not add database rules that hide a paused or deleting owner's shared entries.

## Don't

- Don't bypass guards: no `git push --no-verify`, no editing `.claude/settings.json` or the hooks to get past a block, without asking the user first.
- Don't apply a schema change to production "just this once" without the beta proof.
- Don't copy unmasked production data anywhere. The beta stage holds masked data only.

## Habits that matter here

- Commit locally as you go; push only at a deploy window (user says "push"/"deploy").
- Migrations are applied by Claude through the Supabase connection ("execute yourself" was the user's standing instruction), after saying the plan.
- Test code lives in `supabase/tests/` (SQL, beta stage only) and, as it is added, `tests/` (Node).
- **Every fix updates the audit doc, in the same turn, without being asked.** `LAUNCH_READINESS_AUDIT.md` is a snapshot of the living Claude Docs artifact `319807cc-2328-4016-9a92-2f0f08f01c46` (shown in the side panel). Add the fix to section 18, flip the item on the Status board at the top of "Start here" (✅ fixed and live · 🟡 fixed in the code, not deployed · 🧪 built and proven on beta · ❌ not fixed), fix the counts, then re-export the snapshot and commit it. Edit the artifact, never the snapshot file directly.
