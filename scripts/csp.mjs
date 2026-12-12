// The site's security headers, in one place. netlify.toml is GENERATED from this file, and a test fails if the two
// ever differ, so the policy cannot drift away from the pages it protects.
//
//   node scripts/csp.mjs --write    rewrite netlify.toml (run after adding or editing an inline <script>)
//   node scripts/csp.mjs --check    exit 1 if netlify.toml is out of date (the test suite does the same)
//
// What the policy says, in words:
//   * Scripts run only if they come from this site (the Supabase client is a pinned copy in js/vendor/), or are one
//     of the small inline scripts listed here by hash. The one page that loads the HEIC converter (heic2any) from
//     the jsDelivr CDN, with an integrity hash on the tag, is the only page allowed to reach that CDN. A script that someone manages to inject into a page (a missed escape, audit item 7.7) is neither, so
//     the browser refuses to run it. There is no 'unsafe-inline' and no 'unsafe-eval' for scripts.
//   * One page is allowed to evaluate strings as code: the page that loads heic2any (iPhone photo conversion), whose
//     decoder (Emscripten) builds functions with new Function. Every other page keeps scripts strict. The exception is
//     worked out from the pages themselves (a page that loads heic2any), never typed by hand.
//   * Styles may be inline: the app builds a lot of styled markup in JS. That is the weaker half of the policy
//     and a deliberate trade-off; it cannot run code.
//   * The page may talk only to this site, our Supabase project and OpenStreetMap's place-name lookup.
//   * Images and media come from this site, the Supabase storage of our project, data: and blob: addresses.
//   * Fonts come only from this site (self-hosted, see fonts/ and css/fonts.css).
//   * Workers: this site, and blob: because heic2any builds its photo decoder that way (a blob: worker can only be
//     created by a script that is already allowed to run).
//   * Nothing may frame the site, plugins are off, and <base> and form targets are pinned to this site.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

// The Supabase project the live site talks to, read from the one place it is written down.
export function supabaseOrigin() {
  const m = /const SUPABASE_URL = '(https:\/\/[^']+)'/.exec(read('js/supabase-config.js'));
  if (!m) throw new Error('js/supabase-config.js no longer has a one-line SUPABASE_URL constant');
  return m[1];
}

// Inline <script> elements that actually run (a data block such as application/ld+json does not).
export function inlineScripts() {
  const out = [];
  for (const file of htmlFiles()) {
    for (const m of read(file).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const attrs = m[1];
      if (/\bsrc\s*=/.test(attrs)) continue;
      const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
      if (type && !/^(module|(text|application)\/(javascript|ecmascript))$/i.test(type[1])) continue;
      out.push({ file, body: m[2] });
    }
  }
  return out;
}

export const sha256 = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

export function inlineScriptHashes() {
  return [...new Set(inlineScripts().map((s) => sha256(s.body)))].sort();
}

export function contentSecurityPolicy(hashes = inlineScriptHashes(), supabase = supabaseOrigin(), { allowEval = false, cdn = false } = {}) {
  return [
    "default-src 'self'",
    `script-src 'self'${cdn ? ' https://cdn.jsdelivr.net' : ''} ${hashes.join(' ')}${allowEval ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabase}`,
    `media-src 'self' blob: ${supabase}`,
    "font-src 'self'",
    `connect-src 'self' ${supabase} https://nominatim.openstreetmap.org`,
    // heic2any (iPhone photo conversion) runs its decoder in a worker it builds from a blob: address.
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export const OTHER_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Camera, microphone and location are used by the app itself; everything else is switched off.
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), bluetooth=(), serial=(), hid=(), midi=(), display-capture=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// Fonts are named by family and range, not by content, so they are cached for a month, not for good.
export const FONT_CACHE = 'public, max-age=2592000';

// Pages that load the HEIC converter, and so need to be allowed to evaluate strings as code.
export function evalPages() {
  return htmlFiles().filter((f) => /<script\b[^>]*\bsrc=["'][^"']*heic2any/i.test(read(f)));
}

// Pages that load any script from the outside CDN (today only the one with the HEIC converter). Every other page
// is not allowed to run a script from anywhere but this site: the Supabase client is served from js/vendor/.
export function cdnPages() {
  return htmlFiles().filter((f) => /<script\b[^>]*\bsrc=["']https:\/\/cdn\.jsdelivr\.net\//i.test(read(f)));
}

export function htmlFiles() {
  return readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();
}

// Every address a page can be reached at. Netlify serves both /entries and /entries.html, and / for the landing page.
export function pagePaths(file) {
  const base = file.replace(/\.html$/, '');
  return base === 'index' ? ['/', '/index.html'] : [`/${base}.html`, `/${base}`];
}

// One policy per page (never two rules that both set it: browsers enforce every policy they are sent, and
// Netlify combines the values of rules that overlap), plus the headers every file gets.
export function netlifyToml(hashes = inlineScriptHashes()) {
  const lines = [
    '# Generated by scripts/csp.mjs -- do not edit by hand; run `node scripts/csp.mjs --write`.',
    '# A test (tests/security-headers.test.mjs) fails if this file differs from what the script produces.',
    '[build]',
    '  publish = "."',
    '',
    '# Sent with every file.',
    '[[headers]]',
    '  for = "/*"',
    '  [headers.values]',
    ...Object.entries(OTHER_HEADERS).map(([k, v]) => `    ${k} = ${JSON.stringify(v)}`),
    '',
    '# Apple fetches this file with no extension; it must come back as JSON.',
    '[[headers]]',
    '  for = "/.well-known/apple-app-site-association"',
    '  [headers.values]',
    '    Content-Type = "application/json"',
    '',
    '[[headers]]',
    '  for = "/fonts/*"',
    '  [headers.values]',
    `    Cache-Control = ${JSON.stringify(FONT_CACHE)}`,
    '',
    '# The Content-Security-Policy, one rule per page address.',
  ];
  const needsEval = new Set(evalPages());
  const needsCdn = new Set(cdnPages());
  const policyFor = (file) => contentSecurityPolicy(hashes, supabaseOrigin(), { allowEval: needsEval.has(file), cdn: needsCdn.has(file) });
  for (const file of htmlFiles()) {
    for (const path of pagePaths(file)) {
      lines.push('[[headers]]', `  for = ${JSON.stringify(path)}`, '  [headers.values]',
        `    Content-Security-Policy = ${JSON.stringify(policyFor(file))}`, '');
    }
  }
  return lines.join('\n');
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).pathname === new URL(import.meta.url).pathname) {
  const want = netlifyToml();
  const have = readFileSync(new URL('netlify.toml', ROOT), 'utf8');
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('netlify.toml', ROOT), want);
    console.log(`netlify.toml written (${inlineScriptHashes().length} inline script hashes)`);
  } else if (process.argv.includes('--check')) {
    if (want !== have) { console.error('netlify.toml is out of date: run node scripts/csp.mjs --write'); process.exit(1); }
    console.log('netlify.toml is up to date');
  } else {
    console.log(want);
  }
}
