// The people directory (audit: "silently cut at 1,000"). The API returns at most 1,000 rows of any
// list and says nothing, so a "share with..." picker that loaded everyone lost people past 1,000
// accounts. People are now found by typing a name: nothing is requested under two letters, at most 20
// matches come back, and what is typed is always taken literally. These tests run the real
// js/storage.js against a fake that applies the same silent 1,000-row cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fakeClient, loadStorage, plain, ME } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function directory(extra = []) {
  const people = Array.from({ length: 1500 }, (_, i) => ({ id: `p${String(i).padStart(4, '0')}`, name: `Person ${String(i).padStart(4, '0')}`, avatar: '🙂' }));
  people.push({ id: ME, name: 'Person Me', avatar: '😎' });
  return [...people, ...extra];
}
function setup(rows) {
  const client = fakeClient({ tables: { profile_directory: rows }, maxRows: 1000 });
  const { api } = loadStorage(client);
  return { client, api };
}
const names = (list) => plain(list).map((p) => p.name);

// ---------- the bug: people past 1,000 ----------
test('a person beyond the 1,000th account is found (a list-everyone picker would have lost them)', async () => {
  const rows = directory([{ id: 'zelda', name: 'Zelda Zimmermann', avatar: '🧙' }]);
  assert.ok(rows.length > 1500);
  const { client, api } = setup(rows);
  // the old way: ask for everyone -> the API silently returns 1,000, and Zelda (last) is not among them
  const everyone = await client.from('profile_directory').select('id, name, avatar');
  assert.equal(everyone.data.length, 1000);
  assert.ok(!everyone.data.some((p) => p.id === 'zelda'));
  // the new way
  assert.deepEqual(names(await api.searchDirectory('zimmer')), ['Zelda Zimmermann']);
});

// ---------- when a search is sent ----------
test('under two letters sends no request at all', async () => {
  const { client, api } = setup(directory());
  for (const text of ['', ' ', 'a', ' a ', null, undefined, '*', '**', '*a*', '  *  ']) {
    assert.deepEqual(plain(await api.searchDirectory(text)), [], JSON.stringify(text));
  }
  assert.equal(client.requests.length, 0, 'no request was made');
  assert.equal(api.DIRECTORY_SEARCH_MIN_CHARS, 2);
});

test('two letters is enough', async () => {
  const { client, api } = setup(directory([{ id: 'zelda', name: 'Zelda Zimmermann' }]));
  assert.deepEqual(names(await api.searchDirectory('ze')), ['Zelda Zimmermann']);
  assert.equal(client.requests.length, 1);
});

// ---------- what comes back ----------
test('at most 20 matches, in name order, and never the signed-in person', async () => {
  const { client, api } = setup(directory());
  const found = plain(await api.searchDirectory('person'));   // matches all 1,500 and "Person Me"
  assert.equal(found.length, 20);
  assert.equal(api.DIRECTORY_SEARCH_LIMIT, 20);
  assert.ok(!found.some((p) => p.id === ME), 'not offered to themselves');
  assert.deepEqual(found.map((p) => p.name), found.map((p) => p.name).slice().sort(), 'in name order');
  assert.equal(client.requests[0].limit, 20);
  assert.ok(client.requests[0].filters.some((f) => f.op === 'neq' && f.col === 'id' && f.val === ME));
});

test('the search is not case-sensitive and matches anywhere in the name', async () => {
  const { api } = setup(directory([{ id: 'zelda', name: 'Zelda Zimmermann' }]));
  assert.deepEqual(names(await api.searchDirectory('ZELDA')), ['Zelda Zimmermann']);
  assert.deepEqual(names(await api.searchDirectory('mmerm')), ['Zelda Zimmermann']);
});

// ---------- what is typed is taken literally ----------
const awkward = [
  { id: 'a1', name: 'Ann%Lee' }, { id: 'a2', name: 'Annie' }, { id: 'a3', name: 'a_b' }, { id: 'a4', name: 'axb' },
  { id: 'a5', name: 'Lee, Ann' }, { id: 'a6', name: 'back\\slash' }, { id: 'a7', name: 'Dr (Sam) Rao' },
];
const awkwardSetup = () => setup(awkward);

test('"%" in the search matches a literal percent sign, not everything', async () => {
  const { api } = awkwardSetup();
  assert.deepEqual(names(await api.searchDirectory('n%L')), ['Ann%Lee']);
  assert.deepEqual(names(await api.searchDirectory('%%')), [], 'two percent signs are not "match all"');
});

test('"_" in the search matches a literal underscore, not any one character', async () => {
  const { api } = awkwardSetup();
  assert.deepEqual(names(await api.searchDirectory('a_b')), ['a_b']);
});

test('a backslash is taken literally', async () => {
  const { api } = awkwardSetup();
  assert.deepEqual(names(await api.searchDirectory('k\\s')), ['back\\slash']);
});

test('commas and brackets cannot change the filter', async () => {
  const { client, api } = awkwardSetup();
  assert.deepEqual(names(await api.searchDirectory('lee, a')), ['Lee, Ann']);
  assert.deepEqual(names(await api.searchDirectory('(sam)')), ['Dr (Sam) Rao']);
  assert.deepEqual(names(await api.searchDirectory('x,id.neq.1')), [], 'text that looks like another filter is just text');
  // exactly one ilike filter on the name, and nothing else widened
  for (const r of client.requests) {
    assert.equal(r.filters.filter((f) => f.op === 'ilike').length, 1);
    assert.ok(r.filters.every((f) => f.op === 'ilike' || (f.op === 'neq' && f.col === 'id')));
  }
});

test('the pattern sent escapes the wildcards and drops the API\'s own "*"', async () => {
  const { client, api } = awkwardSetup();
  await api.searchDirectory('n%L');
  await api.searchDirectory('a*b');
  const patterns = client.requests.map((r) => r.filters.find((f) => f.op === 'ilike').val);
  assert.equal(patterns[0], '%n\\%L%');
  assert.equal(patterns[1], '%ab%', 'a star is never a wildcard');
});

test('a failed search returns an empty list rather than throwing', async () => {
  const client = fakeClient({ tables: { profile_directory: directory() }, failRequests: [1] });
  const { api } = loadStorage(client);
  assert.deepEqual(plain(await api.searchDirectory('zelda')), []);
});

// ---------- nothing downloads the whole directory ----------
test('every read of the directory is either for specific people or a bounded search', () => {
  const files = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'));
  let reads = 0;
  for (const f of files) {
    const text = read(`js/${f}`);
    assert.doesNotMatch(text, /listDirectory/, `${f} must not list the whole directory`);
    for (const m of text.matchAll(/from\('profile_directory'\)([\s\S]{0,260})/g)) {
      reads += 1;
      assert.match(m[1], /\.in\(|\.ilike\(/, `${f}: a directory read must be limited to given ids or a name search`);
      if (/\.ilike\(/.test(m[1])) assert.match(m[1], /\.limit\(/, `${f}: a name search must be limited`);
    }
  }
  assert.equal(reads, 2, 'the two reads are getDirectoryEntries (by id) and searchDirectory (by name)');
});

test('the share panel and the wishlist suggestions use the search, with the shared minimum', () => {
  const view = read('js/entry-view.js');
  const wish = read('js/wishlist.js');
  assert.match(view, /AteWithMeStorage\.searchDirectory\(text\)/);
  assert.match(view, /AteWithMeStorage\.DIRECTORY_SEARCH_MIN_CHARS/);
  assert.match(view, /getDirectoryEntries\(\[\.\.\.shareUserIds\]\)/, 'the panel starts with people already shared with');
  assert.match(wish, /AteWithMeStorage\.searchDirectory\(text\)/);
  assert.match(wish, /AteWithMeStorage\.DIRECTORY_SEARCH_MIN_CHARS/);
  assert.match(view, /id="share-search"/);
  assert.match(view, /if \(round !== searchRound\) return;/, 'an older answer is ignored once a newer search started');
  assert.match(wish, /if \(mine !== round\) return;/);
});

test('names of people who reacted are looked up for just those people', () => {
  const reactions = read('js/reactions.js');
  assert.match(reactions, /AteWithMeStorage\.getDirectoryEntries\(unknown\)/);
});
