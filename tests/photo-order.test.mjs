// The cover photo and the order of photos (audit item 1.9). js/photo-order.js only works out the new order.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ctx = vm.createContext({});
const order = vm.runInContext(`${readFileSync(new URL('../js/photo-order.js', import.meta.url), 'utf8')}\n;AteWithMePhotoOrder`, ctx);
const ids = (list) => list.map((p) => p.id).join('');
const photos = () => ['a', 'b', 'c', 'd'].map((id) => ({ id, path: `p/${id}.jpg`, thumbPath: `p/${id}-thumb.jpg`, caption: `caption ${id}` }));

test('making a photo the cover puts it first and keeps the rest in their order', () => {
  assert.equal(ids(order.makeCover(photos(), 2)), 'cabd');
  assert.equal(ids(order.makeCover(photos(), 3)), 'dabc');
  assert.equal(ids(order.makeCover(photos(), 1)), 'bacd');
});

test('the cover photo made the cover again, or a list of one, stays as it was', () => {
  assert.equal(ids(order.makeCover(photos(), 0)), 'abcd');
  assert.equal(ids(order.makeCover([{ id: 'x' }], 0)), 'x');
});

test('moving a photo one place earlier or later swaps it with its neighbour', () => {
  assert.equal(ids(order.move(photos(), 2, 1)), 'acbd');
  assert.equal(ids(order.move(photos(), 1, 2)), 'acbd');
  assert.equal(ids(order.move(photos(), 0, 1)), 'bacd');
  assert.equal(ids(order.move(photos(), 3, 2)), 'abdc');
});

test('an index outside the list changes nothing', () => {
  for (const [from, to] of [[-1, 0], [0, -1], [4, 0], [0, 4], [1.5, 0], [NaN, 0], [undefined, 0]]) {
    assert.equal(ids(order.move(photos(), from, to)), 'abcd', `${from} -> ${to}`);
  }
  assert.deepEqual([...order.move(null, 0, 1)], []);
});

test('the input is not changed, and every photo keeps everything that belongs to it', () => {
  const before = photos();
  const after = order.makeCover(before, 3);
  assert.equal(ids(before), 'abcd', 'the original list is untouched');
  assert.notEqual(after, before);
  const d = after[0];
  assert.deepEqual({ ...d }, { id: 'd', path: 'p/d.jpg', thumbPath: 'p/d-thumb.jpg', caption: 'caption d' });
  assert.equal(d, before[3], 'the very same photo, not a copy');
});

test('the Photos sheet offers the controls only when there are two or more photos, and wires them to this file', () => {
  const capture = readFileSync(new URL('../js/capture.js', import.meta.url), 'utf8');
  assert.match(capture, /entry\.photos\.length > 1 \? `<div class="photo-order">/);
  assert.match(capture, /AteWithMePhotoOrder\.move\(entry\.photos, from, to\)/);
  const html = readFileSync(new URL('../entry.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('js/photo-order.js') > -1 && html.indexOf('js/photo-order.js') < html.indexOf('js/capture.js'), 'loaded before the editor');
});
