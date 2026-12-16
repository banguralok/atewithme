// js/supabase-config.js: the fetch every Supabase request goes through. Reads (GET/HEAD) that Supabase
// refuses for a moment are repeated; anything that could change data is never repeated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const CONFIG = readFileSync(process.env.SUPABASE_CONFIG_PATH || new URL('../js/supabase-config.js', import.meta.url), 'utf8');

// Loads the real config file against a fake network. `script` answers each call (1-based) with a Response or an Error.
function setup(script) {
  const calls = [];
  const waits = [];
  const created = [];
  const context = vm.createContext({
    supabase: { createClient: (url, key, opts) => { created.push({ url, key, opts }); return { fake: true }; } },
    fetch: async (input, init) => {
      calls.push({ input, init });
      const answer = script(calls.length, input, init);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    setTimeout: (fn, ms) => { waits.push(ms); fn(); return 0; },
    Request, Response, Headers, Math, Promise, Number, String,
  });
  vm.runInContext(`${CONFIG}\n;globalThis.__fetch = awmRetryingFetch;`, context);
  return { fetchThroughClient: context.__fetch, calls, waits, created };
}
const res = (status, headers = {}) => new Response(status === 200 ? '[]' : 'x', { status, headers });
const REST = 'https://x.supabase.co/rest/v1/entries?select=*';

test('the client is created with the retrying fetch', () => {
  const { created } = setup(() => res(200));
  assert.equal(created.length, 1);
  assert.equal(typeof created[0].opts.global.fetch, 'function');
});

test('a read that works first time is one call and no waiting', async () => {
  const { fetchThroughClient, calls, waits } = setup(() => res(200));
  const r = await fetchThroughClient(REST, { method: 'GET' });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
});

test('a read refused with 429, 502, 503 or 504 is repeated until it works', async () => {
  for (const status of [429, 502, 503, 504]) {
    const { fetchThroughClient, calls, waits } = setup((n) => (n < 3 ? res(status) : res(200)));
    const r = await fetchThroughClient(REST, { method: 'GET' });
    assert.equal(r.status, 200, `status ${status}`);
    assert.equal(calls.length, 3);
    assert.equal(waits.length, 2);
    assert.ok(waits[0] >= 300 && waits[0] <= 450, `first wait ${waits[0]}`);
    assert.ok(waits[1] >= 800 && waits[1] <= 1200, `second wait ${waits[1]}`);
  }
});

test('a read that keeps being refused gives up after three retries and returns the last answer', async () => {
  const { fetchThroughClient, calls } = setup(() => res(429));
  const r = await fetchThroughClient(REST, { method: 'GET' });
  assert.equal(r.status, 429, 'the caller still sees the refusal');
  assert.equal(calls.length, 4);
});

test('a network failure on a read is repeated; a cancelled request is not', async () => {
  const flaky = setup((n) => (n < 2 ? new TypeError('Failed to fetch') : res(200)));
  assert.equal((await flaky.fetchThroughClient(REST, { method: 'GET' })).status, 200);
  assert.equal(flaky.calls.length, 2);

  const down = setup(() => new TypeError('Failed to fetch'));
  await assert.rejects(down.fetchThroughClient(REST, { method: 'GET' }), /Failed to fetch/);
  assert.equal(down.calls.length, 4);

  const ac = new AbortController(); ac.abort();
  const cancelled = setup(() => new DOMException('aborted', 'AbortError'));
  await assert.rejects(cancelled.fetchThroughClient(REST, { method: 'GET', signal: ac.signal }));
  assert.equal(cancelled.calls.length, 1, 'no retry after the caller cancelled');
});

test('errors a repeat cannot fix are returned at once (400, 401, 403, 404, 500)', async () => {
  for (const status of [400, 401, 403, 404, 500]) {
    const { fetchThroughClient, calls } = setup(() => res(status));
    const r = await fetchThroughClient(REST, { method: 'GET' });
    assert.equal(r.status, status);
    assert.equal(calls.length, 1, `status ${status}`);
  }
});

test('a write is never repeated, whatever the answer: insert, update, delete, rpc, sign-in, upload', async () => {
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    for (const status of [429, 503]) {
      const { fetchThroughClient, calls } = setup(() => res(status));
      const r = await fetchThroughClient('https://x.supabase.co/rest/v1/entries', { method, body: '{}' });
      assert.equal(r.status, status);
      assert.equal(calls.length, 1, `${method} ${status}`);
    }
  }
  const post = setup(() => new TypeError('Failed to fetch'));
  await assert.rejects(post.fetchThroughClient('https://x.supabase.co/rest/v1/rpc/report_possible_duplicate', { method: 'POST', body: '{}' }));
  assert.equal(post.calls.length, 1, 'a network failure on a write is not repeated either');
});

test('HEAD counts are reads; the method can also come from a Request object', async () => {
  const head = setup((n) => (n < 2 ? res(503) : res(200)));
  assert.equal((await head.fetchThroughClient(REST, { method: 'HEAD' })).status, 200);
  assert.equal(head.calls.length, 2);

  const asRequest = setup((n) => (n < 2 ? res(503) : res(200)));
  assert.equal((await asRequest.fetchThroughClient(new Request(REST))).status, 200);
  assert.equal(asRequest.calls.length, 2, 'a GET Request is retried');

  const postRequest = setup(() => res(503));
  await postRequest.fetchThroughClient(new Request(REST, { method: 'POST', body: '{}' }));
  assert.equal(postRequest.calls.length, 1, 'a POST Request is not');
});

test('a short Retry-After is honoured; a long one is not allowed to stall the page', async () => {
  const short = setup((n) => (n < 2 ? res(429, { 'retry-after': '1' }) : res(200)));
  await short.fetchThroughClient(REST, { method: 'GET' });
  assert.deepEqual(short.waits, [1000]);

  const long = setup((n) => (n < 2 ? res(429, { 'retry-after': '60' }) : res(200)));
  await long.fetchThroughClient(REST, { method: 'GET' });
  assert.ok(long.waits[0] >= 300 && long.waits[0] <= 450, `waited ${long.waits[0]}`);
});

test('rpc calls that only read are repeated; every other rpc is not', async () => {
  const rpc = (name) => `https://x.supabase.co/rest/v1/rpc/${name}`;
  for (const name of ['bb_my_access', 'bb_recommend_places', 'admin_overview', 'admin_people', 'admin_retention', 'admin_funnel', 'admin_pages', 'admin_weekly', 'admin_sharing', 'admin_list_roles', 'admin_last_job_runs', 'admin_list_reports', 'journal_digest', 'admin_second_factor_state']) {
    const { fetchThroughClient, calls } = setup((n) => (n < 2 ? res(503) : res(200)));
    assert.equal((await fetchThroughClient(rpc(name), { method: 'POST', body: '{}' })).status, 200, name);
    assert.equal(calls.length, 2, name);
  }
  for (const name of ['claim_pending_invites', 'resolve_duplicate_by_removing_mine', 'report_possible_duplicate', 'some_future_rpc', 'bb_my_access_extra']) {
    const { fetchThroughClient, calls } = setup(() => res(503));
    await fetchThroughClient(rpc(name), { method: 'POST', body: '{}' });
    assert.equal(calls.length, 1, `${name} must not be repeated`);
  }
});

test('every rpc the app calls is either on the read list or known to write (a new one has to be classified)', () => {
  const fs = readFileSync;
  const used = new Set();
  for (const f of ['storage.js', 'insights.js', 'profile.js', 'login.js', 'profile-page.js', 'engagement.js', 'auth.js', 'track.js', 'partials.js', 'index-gate.js', 'reset-password.js', 'ai.js', 'second-factor.js', 'admin-second-factor.js']) {
    const src = fs(new URL(`../js/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\.rpc\(\s*'([A-Za-z0-9_]+)'/g)) used.add(m[1]);
  }
  const insights = fs(new URL('../js/insights.js', import.meta.url), 'utf8');
  for (const m of insights.matchAll(/rpc\('([A-Za-z0-9_]+)'\)/g)) used.add(m[1]);
  const reads = new Set(['bb_my_access', 'bb_recommend_places', 'admin_overview', 'admin_people', 'admin_retention', 'admin_funnel', 'admin_pages', 'admin_weekly', 'admin_sharing', 'admin_list_roles', 'admin_last_job_runs', 'admin_list_reports', 'admin_abuse_signals', 'admin_list_audit_log', 'admin_people_page', 'admin_audit_page', 'admin_reports_page', 'admin_weekly_recent', 'admin_attention_counts', 'admin_top_loggers', 'journal_digest', 'admin_second_factor_state']);
  const writes = new Set(['admin_set_second_factor_required', 'claim_pending_invites', 'resolve_duplicate_by_removing_mine', 'report_possible_duplicate', 'block_user', 'admin_resolve_report', 'accept_share', 'decline_share', 'accept_legal_terms']);
  const unknown = [...used].filter((n) => !reads.has(n) && !writes.has(n));
  assert.deepEqual(unknown, [], `classify these rpcs as read or write (and add reads to READ_RPCS): ${unknown.join(', ')}`);
  assert.ok(used.size >= 6, `found ${[...used].join(', ')}`);
});
