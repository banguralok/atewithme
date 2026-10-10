"""Where does each tracked migration stand?

    python3 scripts/release_status.py                    # a table
    python3 scripts/release_status.py --require-complete # exit 1 if any is not on production

The git pre-push hook runs the second form before anything is pushed to a
branch that Netlify deploys: the rule "database first, then code" means every
migration in the tree must already be verified on the beta stage AND applied to
production before the code that goes with it can ship.
"""

import argparse
import os
import sys

import release_lib as lib

ap = argparse.ArgumentParser()
ap.add_argument('--require-complete', action='store_true')
ap.add_argument('--fail-on-changed', action='store_true',
                help='exit 1 if a migration changed after it was verified (used by CI)')
args = ap.parse_args()

problems = []
rows = []
for mig in lib.tracked_migrations():
    name = os.path.basename(mig)
    proof = lib.load_proof(mig)
    if not proof or not proof.get('beta_matrix'):
        state = 'needs beta test'
        problems.append(f'{name}: not verified on the beta stage')
    elif proof.get('file_sha256') != lib.file_hash(mig) and proof.get('sql_sha256') != lib.sql_hash(open(mig).read()):
        state = 'CHANGED since verified'
        problems.append(f'{name}: the file changed after it was verified; re-run the beta tests')
    elif not proof.get('production_applied_at'):
        state = 'beta passed, not on production'
        problems.append(f'{name}: verified on beta but not yet applied to production')
    else:
        state = 'on production'
    rows.append((name, state))

width = max([len(n) for n, _ in rows], default=10)
print(f'Baseline: migrations 1-{lib.BASELINE_MAX} predate the release trail.')
for name, state in rows:
    print(f'  {name.ljust(width)}  {state}')
if not rows:
    print('  (no tracked migrations)')

changed = [p for p in problems if 'changed after' in p]
if args.fail_on_changed and changed and not args.require_complete:
    sys.stderr.write('\nBLOCKED: a migration that was already verified has been edited. Migrations are immutable once verified: add a new one.\n')
    for p in changed:
        sys.stderr.write(f'  - {p}\n')
    sys.exit(1)

if args.require_complete and problems:
    sys.stderr.write('\nBLOCKED: database changes must be tested on the beta stage and applied to '
                     'production BEFORE the code that goes with them is pushed.\n')
    for p in problems:
        sys.stderr.write(f'  - {p}\n')
    sys.stderr.write('See supabase/RELEASING.md.\n')
    sys.exit(1)
