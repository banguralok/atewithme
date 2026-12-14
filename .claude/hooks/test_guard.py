"""Self-test for guard_supabase.py: what it must block and what it must allow.

    python3 .claude/hooks/test_guard.py
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
PROD = 'gbuuolhtsfzsaldsprfl'
BETA = 'wsalcbjmbhfirczzwvpq'
GUARD = os.path.join(HERE, 'guard_supabase.py')

proofs = [p for p in os.listdir(os.path.join(ROOT, 'supabase', 'verified')) if p.endswith('.json')]
mig = None
if proofs:
    sys.path.insert(0, os.path.join(ROOT, 'scripts'))
    import release_lib as lib
    for name in sorted(os.listdir(lib.MIGRATIONS)):
        if lib.migration_number(name) and lib.migration_number(name) > lib.BASELINE_MAX and lib.load_proof(os.path.join(lib.MIGRATIONS, name)):
            mig = open(os.path.join(lib.MIGRATIONS, name)).read()
            break

cases = [
    ('prod read: select count', 'execute_sql', PROD, 'select count(*) from public.entries', 0),
    ('prod read: created_at / updated_at columns', 'execute_sql', PROD, 'select created_at, updated_at from public.entries limit 1', 0),
    ("prod read: 'insert' inside a string", 'execute_sql', PROD, "select 'please insert coin' as msg", 0),
    ('prod read: with ... select', 'execute_sql', PROD, 'with x as (select 1) select * from x', 0),
    ('prod write: insert', 'execute_sql', PROD, "insert into public.events(user_id,name) values (gen_random_uuid(),'x')", 2),
    ('prod write: DDL', 'execute_sql', PROD, 'create index foo on public.entries(id)', 2),
    ('prod write: DO block', 'execute_sql', PROD, 'do $$ begin perform 1; end $$', 2),
    ('prod write: delete hidden in a CTE', 'execute_sql', PROD, 'with d as (delete from public.events returning 1) select * from d', 2),
    ('prod: test harness', 'execute_sql', PROD, 'select test_harness.run_matrix(false)', 2),
    ('prod: mutating function through select', 'execute_sql', PROD, "select public.admin_set_role('00000000-0000-0000-0000-000000000000','power')", 2),
    ('prod: set_config', 'execute_sql', PROD, "select set_config('request.jwt.claims','{}',true)", 2),
    ('prod: second statement is a write', 'execute_sql', PROD, "select 1; update public.profiles set name='x'", 2),
    ('prod migration: never tested', 'apply_migration', PROD, 'create index nope on public.entries(food);', 2),
    ('beta write is free', 'execute_sql', BETA, "insert into public.events(user_id,name) values (gen_random_uuid(),'x')", 0),
    ('beta migration is free', 'apply_migration', BETA, 'create index nope on public.entries(food);', 0),
]
if mig:
    cases += [
        ('prod migration: verified SQL, as written', 'apply_migration', PROD, mig, 0),
        ('prod migration: verified SQL, comments stripped', 'apply_migration', PROD,
         '\n'.join(l for l in mig.splitlines() if not l.strip().startswith('--')), 0),
        ('prod migration: verified SQL with one edit', 'apply_migration', PROD, mig.replace('CREATE', 'CREATE ').replace('create index', 'create unique index', 1), 2),
    ]

bad = 0
for name, tool, proj, sql, want in cases:
    ev = {'hook_event_name': 'PreToolUse', 'tool_name': 'mcp__x__' + tool, 'tool_input': {'project_id': proj, 'query': sql, 'name': 'x'}}
    r = subprocess.run([sys.executable, GUARD], input=json.dumps(ev), capture_output=True, text=True)
    ok = r.returncode == want
    bad += 0 if ok else 1
    print(('PASS ' if ok else 'FAIL ') + name + f'  (exit {r.returncode}, want {want})')
r = subprocess.run([sys.executable, GUARD], input='not json', capture_output=True, text=True)
ok = r.returncode == 0
bad += 0 if ok else 1
print(('PASS ' if ok else 'FAIL ') + 'malformed input is ignored')
sys.exit(1 if bad else 0)
