// The shared card prints the app's address on the picture and sends it as text. It must be the real domain, not the
// older netlify.app address (owner's report 2026-12-10), and the pages must load the script under a new version so
// nobody keeps the old card code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const card = readFileSync(new URL('../js/share-card.js', import.meta.url), 'utf8');

test('the share card shows and sends atewithme.com', () => {
  assert.match(card, /const SITE_URL = 'https:\/\/atewithme\.com';/);
  assert.match(card, /const SITE_LABEL = 'atewithme\.com';/);
  assert.doesNotMatch(card, /netlify\.app/, 'the card never names the old address');
});

test('every page that draws a card loads the current share-card script', () => {
  for (const page of ['entries.html', 'entry-view.html', 'trip-view.html', 'year.html']) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.match(html, /js\/share-card\.js\?v=4"/, `${page} loads share-card.js?v=4`);
  }
});
