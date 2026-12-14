"""Shared helpers for the release trail (see supabase/RELEASING.md).

Every database migration after the baseline must leave a proof file in
supabase/verified/ saying: it passed the access tests on the beta stage, and
(later) it was applied to production. The Claude guard hook and the git
pre-push hook both read those files; nothing here talks to a database.
"""

import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATIONS = os.path.join(ROOT, 'supabase', 'migrations')
VERIFIED = os.path.join(ROOT, 'supabase', 'verified')

PROD_ID = 'gbuuolhtsfzsaldsprfl'    # atewithme            (real people)
BETA_ID = 'wsalcbjmbhfirczzwvpq'    # atewithme-beta-stage (masked copy)

# Migrations up to and including this number were applied before the release
# trail existed and are not re-verified.
BASELINE_MAX = 22


def normalize_sql(sql):
    """SQL with comments, whitespace and a trailing semicolon removed.

    The same text can be pasted twice with different comments or spacing; what
    must not change between the beta stage and production is the statements.
    """
    sql = re.sub(r'/\*.*?\*/', ' ', sql, flags=re.S)
    sql = re.sub(r'--[^\n]*', ' ', sql)
    sql = re.sub(r'\s+', ' ', sql).strip()
    return sql.rstrip(';').strip()


def sql_hash(sql):
    return hashlib.sha256(normalize_sql(sql).encode('utf-8')).hexdigest()


def file_hash(path):
    with open(path, 'rb') as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def migration_number(filename):
    m = re.match(r'(\d+)_', os.path.basename(filename))
    return int(m.group(1)) if m else None


def proof_path(migration_file):
    stem = os.path.splitext(os.path.basename(migration_file))[0]
    return os.path.join(VERIFIED, stem + '.json')


def load_proof(migration_file):
    try:
        with open(proof_path(migration_file)) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def save_proof(migration_file, proof):
    os.makedirs(VERIFIED, exist_ok=True)
    with open(proof_path(migration_file), 'w') as fh:
        json.dump(proof, fh, indent=2, ensure_ascii=False)
        fh.write('\n')


def all_proofs():
    out = []
    if os.path.isdir(VERIFIED):
        for name in sorted(os.listdir(VERIFIED)):
            if name.endswith('.json'):
                try:
                    with open(os.path.join(VERIFIED, name)) as fh:
                        out.append(json.load(fh))
                except ValueError:
                    pass
    return out


def tracked_migrations():
    """Migration files that need a proof (numbered above the baseline)."""
    out = []
    for name in sorted(os.listdir(MIGRATIONS)):
        n = migration_number(name)
        if n is not None and n > BASELINE_MAX and name.endswith('.sql'):
            out.append(os.path.join(MIGRATIONS, name))
    return out


def count_report(report):
    """Counts of PASS / FAIL / KNOWN lines in a test_harness report."""
    lines = report.splitlines()
    return {
        'passed': sum(1 for l in lines if l.startswith('PASS')),
        'failed': sum(1 for l in lines if l.startswith('FAIL')),
        'known': sum(1 for l in lines if l.startswith('KNOWN')),
    }


def die(message):
    sys.stderr.write(message.rstrip() + '\n')
    sys.exit(1)
