#!/usr/bin/env python3
"""Claude Code PreToolUse guard for the two Supabase projects.

Runs before every Supabase `execute_sql` and `apply_migration` call (see
.claude/settings.json) and enforces the release rule in CLAUDE.md:

  PRODUCTION (gbuuolhtsfzsaldsprfl)
    execute_sql      read-only statements only (select / with / explain / show).
                     No writes, no DDL, no test harness, no mutating functions.
    apply_migration  only SQL whose statements were already verified on the beta
                     stage (a proof file in supabase/verified/ with the same
                     normalized-SQL hash and a passing access-test report).
  BETA STAGE (wsalcbjmbhfirczzwvpq)   anything goes; that is what it is for.

Exit code 2 blocks the call and sends stderr back to Claude. This is a
guardrail for sessions, not a security boundary: whoever edits settings can
remove it. The pipeline that cannot be skipped from a session is CI (see
supabase/RELEASING.md).
"""

import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), 'scripts'))
import release_lib as lib  # noqa: E402

# Statements that change something, or run something that does.
WRITE_WORDS = (
    'insert', 'update', 'delete', 'drop', 'alter', 'create', 'truncate', 'grant', 'revoke',
    'do', 'call', 'vacuum', 'analyze', 'copy', 'refresh', 'reindex', 'cluster', 'lock',
    'comment', 'reset', 'discard', 'listen', 'notify', 'prepare', 'execute', 'merge', 'import',
)
# Database functions that write when called from a SELECT.
MUTATING_FUNCTIONS = (
    'admin_set_role', 'claim_pending_invites', 'report_possible_duplicate',
    'resolve_duplicate_by_removing_mine', 'ai_take_slot', 'set_config', 'pg_terminate_backend',
    'pg_cancel_backend', 'nextval', 'setval', 'lo_import', 'lo_export', 'pg_advisory_lock',
)
READ_STARTS = ('select', 'with', 'explain', 'show', 'values', 'table')


def strip_sql(sql):
    """Remove comments and single-quoted strings so keywords inside them don't count."""
    sql = re.sub(r'/\*.*?\*/', ' ', sql, flags=re.S)
    sql = re.sub(r'--[^\n]*', ' ', sql)
    sql = re.sub(r"'(?:[^']|'')*'", "''", sql)
    return sql


def read_only_problem(sql):
    body = strip_sql(sql).lower()
    statements = [s.strip() for s in body.split(';') if s.strip()]
    if not statements:
        return 'empty statement'
    for stmt in statements:
        first = re.match(r'[a-z_]+', stmt)
        if not first or first.group(0) not in READ_STARTS:
            return f'statement starts with "{first.group(0) if first else stmt[:20]}", not a read'
    for word in WRITE_WORDS:
        if re.search(rf'\b{word}\b', body):
            return f'contains the write keyword "{word}"'
    for fn in MUTATING_FUNCTIONS:
        if re.search(rf'\b{fn}\s*\(', body):
            return f'calls the mutating function {fn}()'
    if 'test_harness' in body or 'pg_temp' in body:
        return 'uses the test harness, which belongs to the beta stage only'
    if re.search(r'\bset\s+(local|session|role|search_path|statement_timeout)\b', body):
        return 'changes session settings'
    return None


def block(message):
    sys.stderr.write(message.rstrip() + '\n')
    sys.exit(2)


def main():
    try:
        event = json.load(sys.stdin)
    except ValueError:
        sys.exit(0)

    tool = event.get('tool_name', '')
    args = event.get('tool_input') or {}
    if args.get('project_id') != lib.PROD_ID:
        sys.exit(0)    # beta stage, or not a project we guard

    try:
        if tool.endswith('__execute_sql'):
            problem = read_only_problem(args.get('query', ''))
            if problem:
                block(
                    'BLOCKED by the release guard: production accepts only read-only SQL from here '
                    f'({problem}).\n'
                    'Tests, load tests and rehearsals belong on the beta stage '
                    f'(project {lib.BETA_ID}). Schema changes go in as a migration that has passed '
                    'there first: see supabase/RELEASING.md.')
        elif tool.endswith('__apply_migration'):
            sql = args.get('query', '')
            digest = lib.sql_hash(sql)
            for proof in lib.all_proofs():
                matrix = proof.get('beta_matrix') or {}
                if (proof.get('sql_sha256') == digest and matrix.get('failed') == 0
                        and matrix.get('passed', 0) >= 40):
                    sys.exit(0)
            block(
                'BLOCKED by the release guard: this migration has not been verified on the beta stage.\n'
                'Required, in order:\n'
                f'  1. apply the SQL to the beta stage (project {lib.BETA_ID}) and run '
                '`select test_harness.run_matrix(true);`\n'
                '  2. save that report and run scripts/record_beta_pass.py <migration file> --report <file>\n'
                '  3. send EXACTLY the verified SQL to production (statements are compared after '
                'removing comments and whitespace; this call did not match any proof).\n'
                'See supabase/RELEASING.md.')
    except SystemExit:
        raise
    except Exception as exc:      # fail closed: a broken guard must not wave production changes through
        block(f'BLOCKED: the release guard hit an internal error ({exc!r}); treating the call as unsafe.')


if __name__ == '__main__':
    main()
