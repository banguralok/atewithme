// Netlify publishes the whole repository root, so any tracked file is a public web address unless _redirects forces a
// 404 for it (audit 5.5). This lists every tracked file and insists it is either part of the site on purpose or blocked,
// so a new internal file (a plan, a script, a dump) cannot go live by being committed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url).pathname;
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const redirects = readFileSync(new URL('../_redirects', import.meta.url), 'utf8');

// the rules that force a 404: "/path/*" (a folder) or "/path" (one file), each ending in "404!"
const rules = [...redirects.matchAll(/^(\/\S+)\s+\/index\.html\s+404!/gm)].map((m) => m[1]);
const blocked = (path) => rules.some((r) => (r.endsWith('/*') ? `/${path}`.startsWith(r.slice(0, -1)) : `/${path}` === r));

// what is meant to be reachable
const PUBLIC = [
  /^[a-z0-9-]+\.html$/,                 // the pages
  /^css\//, /^js\//, /^icons\//, /^fonts\//,
  /^manifest\.json$/, /^service-worker\.js$/, /^robots\.txt$/,
  /^RELEASE_NOTES\.md$/,                // written for the people who use the app
  /^\.well-known\/security\.txt$/,
  /^www\/index\.html$/,                 // the native shell's placeholder page
  /^netlify\.toml$/, /^_redirects$/, /^\.gitignore$/,   // configuration the host reads; reveals nothing secret
];

test('every tracked file is either part of the site on purpose or forced to 404', () => {
  const leaks = tracked.filter((p) => !PUBLIC.some((re) => re.test(p)) && !blocked(p));
  assert.deepEqual(leaks, [], `these files would be reachable on the live site; add a 404! rule in _redirects or list them as public on purpose:\n${leaks.join('\n')}`);
});

test('the blocking rules really are forced (a rule without the ! is ignored when the file exists)', () => {
  const lines = redirects.split('\n').filter((l) => /^\/\S+\s+\/index\.html/.test(l));
  assert.ok(lines.length >= 15);
  for (const l of lines) assert.match(l, /404!\s*$/, `not forced: ${l}`);
});

test('nothing sensitive is in the intentionally public set', () => {
  const sensitive = /(audit|roadmap|vision|features|readme|claude|package|launch|guide|schema|migration|harness|\.sql$|\.tar|\.env|key|secret)/i;
  const publicFiles = tracked.filter((p) => PUBLIC.some((re) => re.test(p)) && !blocked(p));
  const odd = publicFiles.filter((p) => sensitive.test(p) && !/^(js|css|icons|fonts)\//.test(p) && p !== 'RELEASE_NOTES.md' && p !== '.well-known/security.txt');
  assert.deepEqual(odd, []);
});

test('the two source archives and the audit are not reachable', () => {
  for (const p of ['_bb5.tar.gz', '_bb5b.tar.gz', 'LAUNCH_READINESS_AUDIT.md', 'supabase/schema.sql', 'supabase/migrations/001_x.sql', 'dev/seed.js', 'tests/gemini-proxy.test.mjs', 'scripts/csp.mjs', 'ROADMAP.md', 'CLAUDE.md']) {
    assert.ok(blocked(p), `${p} should be blocked`);
  }
});
