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
  /^\.well-known\/apple-app-site-association$/,   // Apple fetches it to learn which links open the app; public by design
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
  const odd = publicFiles.filter((p) => sensitive.test(p) && !/^(js|css|icons|fonts)\//.test(p) && p !== 'RELEASE_NOTES.md' && p !== '.well-known/security.txt' && p !== '.well-known/apple-app-site-association');
  assert.deepEqual(odd, []);
});

test('the audit and the other internal files are not reachable', () => {
  for (const p of ['LAUNCH_READINESS_AUDIT.md', 'supabase/schema.sql', 'supabase/migrations/001_x.sql', 'dev/seed.js', 'tests/gemini-proxy.test.mjs', 'scripts/csp.mjs', 'ROADMAP.md', 'CLAUDE.md']) {
    assert.ok(blocked(p), `${p} should be blocked`);
  }
});

// Two old source-tree archives (_bb5.tar.gz, _bb5b.tar.gz) once sat in the repository and were only kept off the site by a 404 rule (audit 7.2).
// An archive or dump has no business being tracked at all: it is a copy of something that git already holds, and it is exactly the kind of file
// that carries a secret by accident. Removed 2026-10-22; this keeps it that way.
test('no archive, backup or database dump is tracked', () => {
  const archives = tracked.filter((p) => /\.(tar|tgz|zip|gz|bz2|xz|7z|rar|bak|dump|sqlite3?|db)$/i.test(p) || /\.tar\.[a-z0-9]+$/i.test(p));
  assert.deepEqual(archives, [], `remove these (git already has the history): ${archives.join(', ')}`);
});
