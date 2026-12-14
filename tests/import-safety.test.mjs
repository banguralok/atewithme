// Importing a backup only adds and updates; it never deletes, and a wrong or hostile file is refused before anything is
// saved (audit 5.11). js/storage.js is run for real against a fake database that records everything asked of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStorage, ME } from './helpers/fake-client.mjs';

const id = (n) => `e2000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup({ upsertError = null } = {}) {
  const asked = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    from: (table) => ({
      upsert: (row) => { asked.push(['upsert', table, row.id, row.owner_id]); return Promise.resolve({ data: null, error: upsertError ? upsertError(row) : null, status: 200 }); },
      delete: () => { asked.push(['delete', table]); return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }; },
      update: () => { asked.push(['update', table]); return { eq: () => Promise.resolve({ error: null }) }; },
      insert: () => { asked.push(['insert', table]); return Promise.resolve({ error: null }); },
      select: () => { asked.push(['select', table]); return { eq: () => Promise.resolve({ data: [], error: null }) }; },
    }),
    rpc: async () => ({ data: null, error: null }),
  };
  return { asked, api: loadStorage(client).api };
}
const file = (entries, extra = {}) => JSON.stringify({ entries, ...extra });
const some = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [id(i), { id: id(i), food: `dish ${i}`, status: 'complete' }]));
const plain = (v) => JSON.parse(JSON.stringify(v));

test('the old "replace everything" mode is gone: whatever second argument is passed, nothing is ever deleted', async () => {
  for (const mode of ['replace', 'merge', undefined, 'delete-all']) {
    const t = setup();
    const out = await t.api.importFromJson(file(some(3)), mode);
    assert.equal(out.ok, true);
    assert.equal(out.count, 3);
    assert.deepEqual(t.asked.filter(([op]) => op === 'delete'), [], `mode ${mode}: no delete was asked for`);
    assert.equal(t.asked.filter(([op]) => op === 'upsert').length, 3);
  }
  assert.doesNotMatch(readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8').slice(readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8').indexOf('async function importFromJson')), /from\('entries'\)\.delete\(\)/);
});

test('every imported entry is saved as the signed-in person\'s own, whatever owner the file claims', async () => {
  const t = setup();
  await t.api.importFromJson(file({ [id(1)]: { id: id(1), owner_id: 'someone-else', ownerId: 'someone-else', food: 'x', status: 'complete' } }), 'merge');
  const up = t.asked.find(([op]) => op === 'upsert');
  assert.equal(up[3], ME);
});

test('a file that is too big, or has too many entries, is refused before anything is saved', async () => {
  const t = setup();
  const huge = ' '.repeat(25 * 1024 * 1024 + 1);
  const tooBig = await t.api.importFromJson(huge, 'merge');
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /too big/);
  const tooMany = await t.api.importFromJson(file(some(5001)), 'merge');
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /more than 5000 entries/);
  assert.equal(t.asked.length, 0, 'nothing was touched');
  const justRight = await t.api.importFromJson(file(some(5000)), 'merge');
  assert.equal(justRight.ok, true);
});

test('things that are not entries are skipped and counted, not sent to the database', async () => {
  const t = setup();
  const entries = { good: { id: id(1), food: 'ok', status: 'complete' }, noId: { food: 'no id' }, badId: { id: 'not-a-uuid', food: 'x' },
    num: 7, nul: null, arr: [1, 2], str: 'text', numId: { id: 12345 }, sql: { id: `${id(2)}'; drop table entries;--` } };
  const out = await t.api.importFromJson(file(entries), 'merge');
  assert.equal(out.ok, true);
  assert.equal(out.count, 1);
  assert.equal(out.total, 1);
  assert.equal(out.skipped, 8);
  assert.deepEqual(plain(t.asked.filter(([op]) => op === 'upsert').map((a) => a[2])), [id(1)]);
});

test('files that are not backups are refused with the plain message', async () => {
  const t = setup();
  for (const bad of ['not json', '{', 'null', '[]', '"x"', '{"entries": null}', '{"entries": 5}', '{"other": {}}']) {
    const out = await t.api.importFromJson(bad, 'merge');
    assert.equal(out.ok, false, bad);
  }
  assert.equal((await t.api.importFromJson(undefined, 'merge')).ok, false);
  assert.equal((await t.api.importFromJson({}, 'merge')).ok, false);
  assert.equal(t.asked.length, 0);
});

test('a failing entry is not counted and does not stop the others', async () => {
  const t = setup({ upsertError: (row) => (row.id === id(1) ? { message: 'new row violates check constraint', code: '23514' } : null) });
  const out = await t.api.importFromJson(file(some(3)), 'merge');
  assert.equal(out.ok, true);
  assert.equal(out.count, 2);
  assert.equal(out.total, 3);
});

test('the page refuses a big file before reading it, and says what was skipped', () => {
  const js = readFileSync(new URL('../js/entries-list.js', import.meta.url), 'utf8');
  assert.match(js, /file\.size > 25 \* 1024 \* 1024/);
  assert.match(js, /result\.skipped/);
  assert.match(js, /importFromJson\(reader\.result, 'merge'\)/);
});
