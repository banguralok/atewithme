// Works with tests/no-unescaped-html.test.mjs (audit item 7.7).
//
//   node scripts/html-sinks.mjs --list                          every value put into HTML that is not provably safe
//   node scripts/html-sinks.mjs --review "<key>" --reason "..."  record that you read it and it is safe (the key is
//                                                                printed by --list). The review is pinned to the
//                                                                function it sits in: edit that function and the test
//                                                                asks for a fresh review.
//   node scripts/html-sinks.mjs --prune                          drop reviews that no longer match anything
//
// Prefer escaping the value (escapeHtml) to reviewing it; review only what is safe for a reason the analysis cannot
// see (a number computed elsewhere, markup the page itself put there earlier).
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { scanProject, loadReviewed } from '../tests/helpers/html-sinks.mjs';

const ROOT = new URL('../', import.meta.url);
const REVIEWED = new URL('tests/html-sinks-reviewed.json', ROOT);
const dir = new URL('js/', ROOT);
const sources = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js')).sort()
  .map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
const raw = existsSync(REVIEWED) ? JSON.parse(readFileSync(REVIEWED, 'utf8')) : {};
const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const save = () => writeFileSync(REVIEWED, JSON.stringify(Object.fromEntries(Object.entries(raw).sort()), null, 2) + '\n');

const result = scanProject(sources, loadReviewed(JSON.stringify(raw)));

if (process.argv.includes('--list')) {
  for (const f of result.findings) console.log(`${f.file}:${f.line}  ${f.expr}\n    key: ${f.key}`);
  console.log(`${result.findings.length} not provably safe, ${result.staleReviews.size} reviews out of date`);
} else if (arg('--review')) {
  const key = arg('--review');
  const reason = arg('--reason');
  if (!reason) { console.error('--reason is required'); process.exit(1); }
  const hits = result.findings.filter((f) => f.key === key);
  if (!hits.length && !raw[key]) { console.error('no unproven value has that key (see --list)'); process.exit(1); }
  const entry = raw[key] || { reason, hashes: [] };
  entry.reason = reason;
  for (const h of hits) if (!entry.hashes.includes(h.hash)) entry.hashes.push(h.hash);
  raw[key] = entry;
  save();
  console.log(`reviewed: ${key}`);
} else if (process.argv.includes('--prune')) {
  let dropped = 0;
  for (const key of Object.keys(raw)) if (!result.usedReviews.has(key) && !result.staleReviews.has(key)) { delete raw[key]; dropped += 1; }
  save();
  console.log(`dropped ${dropped} unused reviews`);
} else {
  console.log('usage: node scripts/html-sinks.mjs --list | --review "<key>" --reason "..." | --prune');
}
