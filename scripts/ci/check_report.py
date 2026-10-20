"""Read the beta test output and decide pass or fail.

    python3 scripts/ci/check_report.py matrix.txt perf.txt installed_kit.txt [migration files tested...]

Fails if any access check is FAIL, if the matrix is too short to be real, or if the
journal query goes back to scanning the whole entries table, or if the report was not produced by the test kit in
this checkout (its first line carries the kit's stamp). Warns, without failing, when the test kit installed on the
beta stage is not the repo's (audit item 8.9). Writes a short summary
for the GitHub run page when GITHUB_STEP_SUMMARY is set.
"""

import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import harness_stamp  # noqa: E402

MIN_PASS = 50


def main(matrix_path, perf_path, installed_path, tested):
    matrix = open(matrix_path).read()
    installed = open(installed_path).read().strip() if os.path.exists(installed_path) else 'unknown'
    repo_stamp = harness_stamp.current_stamp()
    perf = open(perf_path).read()
    lines = matrix.splitlines()
    passed = [l for l in lines if l.startswith('PASS')]
    failed = [l for l in lines if l.startswith('FAIL')]
    known = [l for l in lines if l.startswith('KNOWN')]

    problems = []
    if failed:
        problems.append(f'{len(failed)} access check(s) failed')
    if len(passed) < MIN_PASS:
        problems.append(f'only {len(passed)} checks passed; the matrix has about 58 (is the harness installed?)')

    m_kit = re.search(r'^INFO  test kit (sha256:[0-9a-f]{16})$', matrix, re.M)
    if not m_kit:
        problems.append('the report does not say which test kit produced it (no "test kit" line): it was not made by supabase/tests/harness.sql')
    elif m_kit.group(1) != repo_stamp:
        problems.append(f'the report was made by test kit {m_kit.group(1)}, not the one in this checkout ({repo_stamp})')

    # The first plan in the speed report is the plain journal query.
    journal = perf.split('journal list, owner filter added:')[0]
    if re.search(r'Seq Scan on entries', journal):
        problems.append('the journal query scans the whole entries table again (a needed index or rule change is missing)')
    m = re.search(r'Execution Time: ([0-9.]+) ms', journal)
    ms = float(m.group(1)) if m else None

    out = []
    out.append(f"Migrations tested on top of beta: {', '.join(os.path.basename(t) for t in tested) or 'none (current state only)'}")
    out.append(f'Test kit: {repo_stamp} (installed from this checkout for the run)')
    stale = installed != repo_stamp
    if stale:
        out.append(f'WARNING: the test kit installed on the beta stage is {installed}, not {repo_stamp}. '
                   'Install supabase/tests/harness.sql there before recording a beta pass by hand.')
        print(f'::warning::The test kit installed on the beta stage ({installed}) is not the repo\'s ({repo_stamp}).')
    out.append(f'Access checks: {len(passed)} passed, {len(failed)} failed, {len(known)} known issue(s)')
    out.append(f'Journal query on 12,000 synthetic entries: {ms} ms' if ms is not None else 'Journal query time: not found')
    for l in failed:
        out.append('  ' + l)
    for l in known:
        out.append('  (known) ' + l)
    text = '\n'.join(out)
    print(text)

    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a') as fh:
            fh.write('### Beta database check: ' + ('❌ failed' if problems else '✅ passed') + '\n\n```\n' + text + '\n```\n')
            if problems:
                fh.write('\n' + '\n'.join('- ' + p for p in problems) + '\n')

    if problems:
        sys.stderr.write('\nFAILED:\n' + '\n'.join('  - ' + p for p in problems) + '\n')
        sys.exit(1)


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
