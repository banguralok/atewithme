"""Read the beta test output and decide pass or fail.

    python3 scripts/ci/check_report.py matrix.txt perf.txt [migration files tested...]

Fails if any access check is FAIL, if the matrix is too short to be real, or if the
journal query goes back to scanning the whole entries table. Writes a short summary
for the GitHub run page when GITHUB_STEP_SUMMARY is set.
"""

import os
import re
import sys

MIN_PASS = 50


def main(matrix_path, perf_path, tested):
    matrix = open(matrix_path).read()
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

    # The first plan in the speed report is the plain journal query.
    journal = perf.split('journal list, owner filter added:')[0]
    if re.search(r'Seq Scan on entries', journal):
        problems.append('the journal query scans the whole entries table again (a needed index or rule change is missing)')
    m = re.search(r'Execution Time: ([0-9.]+) ms', journal)
    ms = float(m.group(1)) if m else None

    out = []
    out.append(f"Migrations tested on top of beta: {', '.join(os.path.basename(t) for t in tested) or 'none (current state only)'}")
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
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
