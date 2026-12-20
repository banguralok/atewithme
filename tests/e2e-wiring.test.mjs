// The browser flows (tests/e2e) need Chrome, so the ordinary test run skips them; CI runs them as their own job. This test keeps
// that job from being dropped by accident, and keeps the flows from drifting into something that cannot run without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');

test('CI runs the browser flows as their own job', () => {
  assert.match(ci, /browser-flows:/);
  assert.match(ci, /node --test tests\/e2e\/\*\.e2e\.mjs/);
});

test('the browser flows only ever talk to the demo build', () => {
  const dir = new URL('./e2e/', import.meta.url);
  const files = readdirSync(dir);
  assert.ok(files.includes('lib.mjs') && files.some((f) => f.endsWith('.e2e.mjs')));
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/supabase\.co|gbuuolhtsfzsaldsprfl|wsalcbjmbhfirczzwvpq/.test(src), `${f} must not name a real project`);
    if (f.endsWith('.e2e.mjs')) assert.ok(/startDemoServer/.test(src), `${f} starts the demo server`);
  }
});

test('a flow file is skipped, not failed, when Chrome is missing', () => {
  const flows = readFileSync(new URL('./e2e/app-flows.e2e.mjs', import.meta.url), 'utf8');
  assert.match(flows, /browserAvailable\(\)/);
});
