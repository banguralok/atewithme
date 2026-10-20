// The "food story" sentences on the Stats page are inserted into the page as HTML, so every piece of them a person
// typed (a cuisine, a dish, a place) is escaped inside the sentence builder. Hostile text must come out as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as acorn from './vendor/acorn.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const stats = read('../js/stats.js');
const wanted = ['tallyBy', 'foodKey', 'groupByFood', 'buildFoodStoryNarrative'];
const ast = acorn.parse(stats, { ecmaVersion: 'latest', sourceType: 'script' });
const fns = ast.body.filter((n) => n.type === 'FunctionDeclaration' && wanted.includes(n.id.name)).map((n) => stats.slice(n.start, n.end));
assert.equal(fns.length, wanted.length, 'stats.js no longer defines the sentence builders where this test looks');

const context = vm.createContext({});
vm.runInContext(`${read('../js/escape.js')}\n${read('../js/labels.js')}\n${fns.join('\n')}\nthis.build = buildFoodStoryNarrative;`, context);

const HOSTILE = '"><img src=x onerror=alert(1)>';

test('hostile cuisine, dish and place names come out escaped in every sentence', () => {
  const entries = Array.from({ length: 4 }, (_, i) => ({
    id: `e${i}`, food: HOSTILE, cuisine: HOSTILE, placeName: HOSTILE, rating: 2, companionTypes: ['family'],
  }));
  const sentences = context.build(entries);
  assert.ok(sentences.length >= 3, `expected the cuisine, family, dish and place sentences, got ${sentences.length}`);
  for (const s of sentences) {
    assert.ok(!/<img|<script|onerror=alert\(1\)>/i.test(s), `unescaped markup in: ${s}`);
  }
  assert.ok(sentences.some((s) => s.includes('&lt;img')), 'the hostile text should still be shown, as text');
});
