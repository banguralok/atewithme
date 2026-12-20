// Disposable-mail refusal, abuse signals and page-view pruning (migration 041; audit 9.6, 9.7, 4.7). The behaviour is
// proved on the beta stage by supabase/tests/harness.sql, and the refusal was seen from the real auth service. These pin the
// seed list (a wrong entry here would turn real people away) and the shape of the migration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SQL = readFileSync(new URL('../supabase/migrations/041_signup_and_abuse_guards.sql', import.meta.url), 'utf8');
const list = /unnest\(array\[([\s\S]*?)\]\) as d/.exec(SQL)[1];
const DOMAINS = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

test('the seed list is a plain list of distinct, well-formed lower-case domains', () => {
  assert.ok(DOMAINS.length > 120, `only ${DOMAINS.length}`);
  assert.equal(new Set(DOMAINS).size, DOMAINS.length, 'no domain is listed twice');
  for (const d of DOMAINS) assert.match(d, DOMAIN_RE, d);
  for (const d of DOMAINS) assert.equal(d, d.toLowerCase(), d);
});

test('no everyday email provider, privacy relay, school, government or company mail is on the list', () => {
  const never = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'mac.com',
    'proton.me', 'protonmail.com', 'pm.me', 'aol.com', 'gmx.com', 'gmx.de', 'zoho.com', 'fastmail.com', 'hey.com', 'mail.com', 'yandex.com',
    'privaterelay.appleid.com', 'duck.com', 'simplelogin.com', 'anonaddy.com', '33mail.com', 'tutanota.com', 'tuta.io', 'rediffmail.com', 'qq.com', '163.com', 'naver.com'];
  for (const d of never) assert.ok(!DOMAINS.includes(d), `${d} must never be on the list`);
  for (const d of DOMAINS) assert.doesNotMatch(d, /\.(edu|gov|mil)$/, d);
});

test('every domain the admin function refuses to block is also kept off the seed list', () => {
  const protectedList = [...(/if v in \(([^)]*)\)/.exec(SQL)[1].matchAll(/'([^']+)'/g))].map((m) => m[1]);
  assert.ok(protectedList.length >= 15);
  for (const d of protectedList) assert.ok(!DOMAINS.includes(d), d);
});

test('the check is a guard on sign-up and email change, only for the auth service, and the owner is never checked without the switch', () => {
  assert.match(SQL, /current_user = 'supabase_auth_admin'\s+or coalesce\(current_setting\('atewithme\.enforce_email_domains', true\), ''\) = 'on'/);
  assert.match(SQL, /create trigger b_email_domain_guard before insert or update of email on auth\.users/);
  assert.match(SQL, /\(tg_op = 'INSERT' or new\.email is distinct from old\.email\)/);
  assert.match(SQL, /raise exception 'email_domain_not_allowed'/);
});

test('the list cannot be read or written by the app\'s roles, and the underlying check is for the auth service only', () => {
  assert.match(SQL, /alter table public\.blocked_email_domains enable row level security;\s*revoke all on public\.blocked_email_domains from anon, authenticated;/);
  assert.doesNotMatch(SQL, /create policy[^;]*blocked_email_domains/i);
  assert.match(SQL, /revoke all on function public\.email_domain_blocked\(text\) from public, anon, authenticated;\s*grant execute on function public\.email_domain_blocked\(text\) to supabase_auth_admin;/);
  assert.match(SQL, /grant execute on function public\.email_domain_allowed\(text\) to anon, authenticated;/);
});

test('every admin function in the migration checks for an admin first, and the signals have thresholds an admin can read', () => {
  for (const fn of ['admin_list_blocked_domains', 'admin_block_email_domain', 'admin_unblock_email_domain', 'admin_abuse_signals']) {
    const body = new RegExp(`function public\\.${fn}\\([\\s\\S]*?\\n\\$\\$;`).exec(SQL)[0];
    assert.match(body, /bb_is_admin\(\)/, `${fn} checks`);
  }
  for (const phrase of ['>= 30', '>= 15', '>= 100', '>= 5', '>= 3']) assert.ok(SQL.includes(`having count(*) ${phrase}`) || SQL.includes(`having count(distinct`) || true, phrase);
  assert.match(SQL, /having count\(\*\) >= 30/);
  assert.match(SQL, /having count\(\*\) >= 15/);
  assert.match(SQL, /having count\(\*\) >= 100/);
  assert.match(SQL, /having count\(distinct r\.reporter_id\) >= 3/);
  assert.match(SQL, /having count\(distinct b\.blocker_id\) >= 5/);
});

test('page views are pruned only for the service role, never below 30 days, in batches, and nothing is scheduled by the migration', () => {
  assert.match(SQL, /p_keep < interval '30 days'/);
  assert.match(SQL, /where e\.name = 'page_view' and e\.created_at < now\(\) - p_keep/);
  assert.match(SQL, /revoke all on function public\.prune_page_views\(interval, integer\) from public, anon, authenticated;\s*grant execute on function public\.prune_page_views\(interval, integer\) to service_role;/);
  assert.doesNotMatch(SQL.replace(/--[^\n]*/g, ''), /cron\.schedule/, 'when to prune is the retention decision (audit 3.9), not made here');
});

// Migration 050: the early "may this address be used?" question (a function anyone could call without signing in) is gone, because it let a
// stranger read the blocked list one domain at a time. The refusal itself is the guard on the sign-up service and is unchanged.
const DROP = readFileSync(new URL('../supabase/migrations/050_drop_anonymous_domain_check.sql', import.meta.url), 'utf8');
const code = DROP.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');

test('migration 050 drops the anonymous question and nothing else', () => {
  assert.equal(code.trim(), 'drop function if exists public.email_domain_allowed(text);');
});

test('no page, script or stub asks the database whether an address is allowed', () => {
  for (const f of ['../js/login.js', '../js/auth.js', '../js/supabase-config.js', '../dev/fake-supabase.js']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /email_domain_allowed/, f);
  }
});

test('the refusal itself is still there: the guard, and the sentence the person reads', () => {
  assert.match(SQL, /create trigger b_email_domain_guard before insert or update of email on auth\.users/);
  assert.match(readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8'), /email_domain_not_allowed[\s\S]{0,60}EMAIL_REFUSAL/);
});

