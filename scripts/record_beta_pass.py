"""Record that a migration passed the access tests on the beta stage.

    python3 scripts/record_beta_pass.py supabase/migrations/024_x.sql --report report.txt

report.txt is the text returned by `select test_harness.run_matrix(true);`
on the beta stage AFTER the migration was applied there. The proof is refused
if any line is FAIL, or if the report is too short to be the real matrix.
(KNOWN lines are documented bugs that existed before the migration; they do
not block, but they are kept in the proof.)

This makes the proof honest, not unforgeable: it is a committed record a human
can read in review. The real gate that cannot be skipped from inside a session
is the CI pipeline described in supabase/RELEASING.md.
"""

import argparse
import datetime
import os
import re

import release_lib as lib
import harness_stamp

MIN_PASS = 40   # the matrix has 57 checks; anything much smaller is not the matrix

ap = argparse.ArgumentParser()
ap.add_argument('migration')
ap.add_argument('--report', required=True, help='file holding the run_matrix output')
ap.add_argument('--retroactive', action='store_true',
                help='the migration was already on production when this proof was written')
ap.add_argument('--note', default='')
args = ap.parse_args()

mig = os.path.abspath(args.migration)
if not os.path.isfile(mig):
    lib.die(f'No such migration: {args.migration}')
if lib.migration_number(mig) is None or lib.migration_number(mig) <= lib.BASELINE_MAX:
    lib.die('Only migrations numbered above the baseline are tracked.')

with open(args.report) as fh:
    report = fh.read()
counts = lib.count_report(report)
if counts['failed'] > 0:
    lib.die(f"Refusing: the report has {counts['failed']} FAIL line(s). Fix the migration and re-run the tests on the beta stage.")
if counts['passed'] < MIN_PASS:
    lib.die(f"Refusing: only {counts['passed']} PASS lines; the access matrix has about 57. Is this the right report?")

kit = re.search(r'^INFO  test kit (sha256:[0-9a-f]{16})$', report, re.M)
repo_stamp = harness_stamp.current_stamp()
if not kit:
    lib.die('Refusing: the report has no "INFO  test kit sha256:..." line, so it was made by an older copy of the test kit. '
            'Install supabase/tests/harness.sql on the beta stage and run the matrix again.')
if kit.group(1) != repo_stamp:
    lib.die(f'Refusing: the report was made by test kit {kit.group(1)}, but supabase/tests/harness.sql is {repo_stamp}. '
            'The copy installed on the beta stage is out of date: install the repo file there and run the matrix again.')

with open(mig) as fh:
    sql = fh.read()

proof = lib.load_proof(mig) or {}
proof.update({
    'migration': os.path.basename(mig),
    'sql_sha256': lib.sql_hash(sql),
    'file_sha256': lib.file_hash(mig),
    'beta_project': lib.BETA_ID,
    'beta_verified_at': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'beta_matrix': counts,
    'test_kit': repo_stamp,
    'beta_report': report,
    'retroactive': bool(args.retroactive),
})
if args.note:
    proof['beta_note'] = args.note
lib.save_proof(mig, proof)
print(f"Recorded beta pass for {os.path.basename(mig)}: {counts['passed']} passed, "
      f"{counts['known']} known, 0 failed.")
print(f"  -> {os.path.relpath(lib.proof_path(mig), lib.ROOT)}")
