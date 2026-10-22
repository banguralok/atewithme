"""Compare two database structure fingerprints (audit item 14.4).

    python3 scripts/compare_structure.py beta.json prod.json
    python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit

Each file is the single value returned by supabase/ci/structure_fingerprint.sql (run read-only on that project). Prints, for each
category, what is only in the first, what is only in the second. Exit status 0 when they are identical, 1 when they differ
(so it can gate a release), 2 on a usage problem. Secrets and row data are not in the files, only the shape.
"""
import json
import sys


def load(path):
    with open(path) as fh:
        text = fh.read().strip()
    data = json.loads(text)
    # the tool that fetched it may have wrapped the value in a list or in {"structure": ...}
    if isinstance(data, list):
        data = data[0]
    if isinstance(data, dict) and 'structure' in data:
        data = data['structure']
    if isinstance(data, str):
        data = json.loads(data)
    if not isinstance(data, dict):
        raise SystemExit(f'{path}: not a structure fingerprint')
    return data


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 2:
        print(__doc__)
        return 2
    a, b = load(args[0]), load(args[1])
    ignore_kit = '--ignore-test-kit' in argv
    differ = 0
    for cat in sorted(set(a) | set(b)):
        ia, ib = a.get(cat, []), b.get(cat, [])
        if ignore_kit:
            ia = [x for x in ia if 'test_harness' not in x]
            ib = [x for x in ib if 'test_harness' not in x]
        only_a = sorted(set(ia) - set(ib))
        only_b = sorted(set(ib) - set(ia))
        if not only_a and not only_b:
            print(f'  same      {cat} ({len(ia)})')
            continue
        differ += 1
        print(f'  DIFFERENT {cat}: {len(only_a)} only in {args[0]}, {len(only_b)} only in {args[1]}')
        for x in only_a[:40]:
            print(f'      + {x[:200]}')
        for x in only_b[:40]:
            print(f'      - {x[:200]}')
    print(f'\n{differ} categor{"y differs" if differ == 1 else "ies differ"}.')
    return 1 if differ else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
