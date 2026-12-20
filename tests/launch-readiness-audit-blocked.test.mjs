// LAUNCH_READINESS_AUDIT.md documents real, some still-open, security and privacy
// findings about this app. It must never become reachable on the live site. This is not
// equivalent to the other blocked internal docs (ROADMAP.md etc.) -- those are merely
// not meant to be public; this one actively describes how to attack the app until each
// item in it is fixed. If the file exists, the block must exist; if the block is ever
// removed while the file still exists, that is the single worst outcome this whole
// feature could produce.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUDIT_FILE = `${ROOT}LAUNCH_READINESS_AUDIT.md`;
const redirects = readFileSync(`${ROOT}_redirects`, 'utf8');

test('LAUNCH_READINESS_AUDIT.md exists and _redirects blocks it with a forced 404', () => {
  assert.ok(existsSync(AUDIT_FILE), 'the audit file is missing -- if it was intentionally removed, remove this test too');
  assert.match(
    redirects,
    /^\/LAUNCH_READINESS_AUDIT\.md\s+\/index\.html\s+404!\s*$/m,
    '_redirects does not force-404 the audit file -- it would be publicly readable'
  );
});

test('the audit file is never referenced by any shipped page or script', () => {
  // It should only ever be opened directly by someone with repo access, never linked to
  // from the app itself -- a link would be a second way for it to become reachable,
  // and the only reason to link it from the app would be a mistake.
  const dirs = ['.', 'js'];
  for (const dir of dirs) {
    for (const name of readdirSync(`${ROOT}${dir}`)) {
      if (!/\.(html|js)$/.test(name)) continue;
      const text = readFileSync(`${ROOT}${dir}/${name}`, 'utf8');
      assert.doesNotMatch(text, /LAUNCH_READINESS_AUDIT\.md/, `${dir}/${name} references the audit file`);
    }
  }
});
