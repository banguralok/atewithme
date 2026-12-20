// An admin account is only an admin account (migration 055, owner's request 2026-11-11): it has no journal.
// Proved here: the screens send it to the admin pages and show it no journal links; a page that is added later is refused to it by
// default; both migrations keep their safety conditions. The database rule itself (nine tables, the photo store, the AI allowance,
// the half-signed-in admin, the data steps) is proved by the 055 block of supabase/tests/harness.sql on the beta stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PARTIALS = read('js/partials.js');
const GATE = read('js/index-gate.js');

function loadHelper() {
  const ctx = vm.createContext({});
  const start = PARTIALS.indexOf('const ADMIN_ACCOUNT_PAGES');
  const end = PARTIALS.indexOf('function buildSiteHeader');
  assert.ok(start > 0 && end > start, 'the admin page list is in partials.js');
  vm.runInContext(PARTIALS.slice(start, end) + '\nthis.adminMayOpen = adminMayOpen; this.list = ADMIN_ACCOUNT_PAGES;', ctx);
  return ctx;
}

test('an admin account may open only the admin pages, its profile and the sign-in pages', () => {
  const { adminMayOpen, list } = loadHelper();
  assert.deepEqual([...list].sort(), ['account-paused.html', 'agree.html', 'insights.html', 'limits.html', 'login.html', 'profile.html', 'reset-password.html']);
  for (const page of ['insights.html', 'limits.html', 'profile.html', 'agree.html']) assert.equal(adminMayOpen(page), true, page);
});

test('every other signed-in page sends an admin account to Insights, including pages added later', () => {
  const { adminMayOpen } = loadHelper();
  const gated = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html')).filter((f) => /js\/auth\.js/.test(read(f)) && /js\/partials\.js/.test(read(f)));
  assert.ok(gated.length > 15, 'found the signed-in pages');
  for (const page of gated) {
    const allowed = ['insights.html', 'limits.html', 'profile.html', 'agree.html', 'account-paused.html', 'login.html', 'reset-password.html'].includes(page);
    assert.equal(adminMayOpen(page), allowed, `${page} is ${allowed ? 'open' : 'closed'} to an admin account`);
  }
  for (const page of ['entries.html', 'entry.html', 'entry-photos.html', 'quick-log.html', 'smart-entry.html', 'photo-finds.html', 'trips.html', 'wishlist.html', 'dedupe.html', 'notifications.html', 'a-page-added-later.html', '']) {
    assert.equal(adminMayOpen(page), false, page || '(empty)');
  }
});

test('the redirect runs for every signed-in page, after the paused-account check and before anything is drawn', () => {
  const paused = PARTIALS.indexOf("window.location.href = 'account-paused.html'");
  const redirect = PARTIALS.indexOf("window.location.replace('insights.html')");
  const header = PARTIALS.indexOf("header.innerHTML = buildSiteHeader(isSignedIn)");
  assert.ok(paused > 0 && redirect > paused && header > redirect, 'order: paused check, admin redirect, header');
  assert.match(PARTIALS.slice(redirect - 200, redirect), /profile && profile\.isAdmin && !adminMayOpen\(/);
});

test('an admin account sees no journal link, search, bell, "New entry" or explore menu', () => {
  const header = PARTIALS.slice(PARTIALS.indexOf('if (profile && profile.isAdmin) {'), PARTIALS.indexOf('const insightsLink'));
  assert.ok(header.includes('insights.html') && header.includes('limits.html') && header.includes('profile.html') && header.includes('nav-sign-out'));
  for (const gone of ['entries.html', 'entry.html', 'stats.html', 'nav-bell', 'nav-new', 'nav-search', 'explore', 'notifications.html']) {
    assert.ok(!header.includes(gone), `the admin header has no ${gone}`);
  }
  const bar = PARTIALS.slice(PARTIALS.indexOf('const me = '), PARTIALS.indexOf("${tab('entries.html'"));
  assert.ok(bar.includes("tab('insights.html'") && bar.includes("tab('profile.html'") && !bar.includes('entries.html') && !bar.includes('entry.html'));
  assert.match(PARTIALS, /!document\.getElementById\('explore-pop'\) && !\(typeof AteWithMeProfile/);
});

test('signing in lands an admin account on Insights, not on a journal or a first-entry page', () => {
  assert.match(GATE, /bb_my_access/);
  assert.match(GATE, /isAdminAccount \? 'insights\.html'/);
  assert.match(GATE, /catch \(err\) \{ isAdminAccount = false; \}/, 'a failed lookup treats the person as an ordinary user');
});

test('migration 055 guards the nine tables by the admin list itself (not by bb_is_admin) and the photo store', () => {
  const sql = read('supabase/migrations/055_admin_only_accounts.sql');
  for (const table of ['entries', 'trips', 'wishlist', 'place_notes', 'reactions', 'shares', 'invites', 'blocks', 'ai_usage']) {
    assert.match(sql, new RegExp(`create trigger b_no_admin_content before insert[^;]*on public\\.${table}\\b`), table);
  }
  const body = sql.slice(sql.indexOf('create or replace function public.refuse_admin_content'), sql.indexOf('revoke execute on function public.refuse_admin_content'));
  assert.match(body, /from public\.admins a/);
  assert.ok(!/bb_is_admin/.test(body), 'a half-signed-in admin must be refused too, so the rule must not use bb_is_admin()');
  assert.match(sql, /as restrictive for insert to authenticated/);
  assert.match(sql, /as restrictive for update to authenticated/);
  assert.match(sql, /on conflict do nothing/);
  assert.ok(!/raise exception[^;]*admin\.atewithme/.test(sql), 'a copy of the database without the account is left unchanged, not failed');
});

test('migration 056 removes the others only while the dedicated admin account is on the list', () => {
  const sql = read('supabase/migrations/056_retire_personal_admin.sql').replace(/--.*$/gm, '');
  assert.match(sql, /where exists \(select 1 from public\.admins n join auth\.users u on u\.id = n\.user_id where lower\(u\.email\) = 'admin\.atewithme@gmail\.com'\)/);
  assert.match(sql, /and a\.user_id not in \(select u\.id from auth\.users u where lower\(u\.email\) = 'admin\.atewithme@gmail\.com'\)/);
  assert.equal((sql.match(/delete from/g) || []).length, 1);
});
