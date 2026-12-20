"""The content stamp of the beta test kit (audit item 8.9).

    python3 scripts/harness_stamp.py            print the stamp the file should carry
    python3 scripts/harness_stamp.py --check    exit 1 if supabase/tests/harness.sql carries a different stamp
    python3 scripts/harness_stamp.py --write    rewrite the stamp (run after editing harness.sql)

supabase/tests/harness.sql is installed on the beta stage by hand. If an edit is forgotten there, the installed copy
tests something else than the repo says. So the file carries a stamp (test_harness.kit_stamp(): a hash of the whole
file, with the stamp itself blanked), run_matrix() prints it on its first line, and the places that accept a
report (CI, record_beta_pass.py) refuse one whose stamp is not the repo's.
"""

import hashlib
import os
import re
import sys

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'supabase', 'tests', 'harness.sql')
BLANK = 'sha256:' + '0' * 16
STAMP_RE = re.compile(r"sha256:[0-9a-f]{16}")


def read(path=PATH):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


def carried(text):
    """The stamp written in the file (inside kit_stamp())."""
    m = re.search(r"function test_harness\.kit_stamp\(\).*?\$k\$\s*select '(" + STAMP_RE.pattern + r")'", text, re.S)
    return m.group(1) if m else None


def computed(text):
    blanked = re.sub(r"(function test_harness\.kit_stamp\(\).*?\$k\$\s*select ')" + STAMP_RE.pattern, r"\g<1>" + BLANK, text, count=1, flags=re.S)
    return 'sha256:' + hashlib.sha256(blanked.encode('utf-8')).hexdigest()[:16]


def current_stamp(path=PATH):
    return computed(read(path))


if __name__ == '__main__':
    text = read()
    want = computed(text)
    if '--write' in sys.argv:
        if carried(text) is None:
            sys.exit('harness.sql has no test_harness.kit_stamp() function to stamp')
        with open(PATH, 'w', encoding='utf-8') as fh:
            fh.write(re.sub(r"(function test_harness\.kit_stamp\(\).*?\$k\$\s*select ')" + STAMP_RE.pattern, r"\g<1>" + want, text, count=1, flags=re.S))
        print(f'stamped {want}')
    elif '--check' in sys.argv:
        have = carried(text)
        if have != want:
            sys.exit(f'supabase/tests/harness.sql carries {have} but its content is {want}: run python3 scripts/harness_stamp.py --write, '
                     'then install the file on the beta stage')
        print(f'test kit stamp is current ({want})')
    else:
        print(want)
