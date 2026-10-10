"""Record that a beta-verified migration was applied to production.

    python3 scripts/record_prod_apply.py supabase/migrations/024_x.sql --note "fingerprints match beta"

Run it right after applying, once the read-only checks on production are done
(structure fingerprints equal to the tested beta result, table counts
unchanged). Refused unless a beta proof exists and still matches the file.
"""

import argparse
import datetime
import os

import release_lib as lib

ap = argparse.ArgumentParser()
ap.add_argument('migration')
ap.add_argument('--note', required=True, help='what was checked on production, in one line')
args = ap.parse_args()

mig = os.path.abspath(args.migration)
proof = lib.load_proof(mig)
if not proof or not proof.get('beta_matrix'):
    lib.die('No beta proof for this migration. It must pass on the beta stage first '
            '(scripts/record_beta_pass.py).')
if proof.get('file_sha256') != lib.file_hash(mig) and proof.get('sql_sha256') != lib.sql_hash(open(mig).read()):
    lib.die('The migration file changed after it was verified on the beta stage. Re-verify it.')

proof['production_applied_at'] = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
proof['production_project'] = lib.PROD_ID
proof['production_checks'] = args.note
lib.save_proof(mig, proof)
print(f'Recorded production apply for {os.path.basename(mig)}.')
