// Fixes after the first outside user's feedback (2026-12-12), on the iPhone app and the home page:
//  1. Explore: the page behind the open menu could still be scrolled. It is locked while the menu is open.
//  2. Here (location): build 1 of the iPhone app had no location permission text, so iOS never asked and the button waited 20 seconds.
//     Build 2 and later carry the text (Android carries its permissions); build 1 now says so at once, and the in-app "denied"
//     message names the app's own settings, not Safari's.
//  3. The home page says the iPhone app is on the App Store, with a link and a QR code for people on a computer.
// What a test cannot reach: a real iPhone (permission prompt), and the QR code scanning from a phone; the QR was decoded back
// to the exact address with CoreImage when it was made, and that is checked again by hand on the live page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const STORE_URL = 'https://apps.apple.com/app/atewithme/id6846138771';

test('Explore: the page behind the open menu is locked, and lets go when it closes', () => {
  const css = read('css/style.css');
  assert.match(css, /html:has\(\.explore-pop:popover-open\),\s*html:has\(\.explore-pop:popover-open\) body \{ overflow: hidden; \}/);
  assert.match(css, /\.explore-pop \{ overscroll-behavior: contain; \}/);
  // the lock is tied to the OPEN state only, so closing the menu releases the page
  assert.doesNotMatch(css, /html:has\(\.explore-pop\)\s*[{,]/);
});

test('iPhone: the location permission text exists and says it is only for the Here button', () => {
  const plist = read('ios/App/App/Info.plist');
  assert.match(plist, /<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>[^<]*only when you tap Here[^<]*<\/string>/);
  assert.doesNotMatch(plist, /NSLocationAlways/, 'no background location');
});

test('Android: coarse and fine location are declared (nothing else about location)', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.ACCESS_COARSE_LOCATION/);
  assert.match(manifest, /android\.permission\.ACCESS_FINE_LOCATION/);
  assert.doesNotMatch(manifest, /ACCESS_BACKGROUND_LOCATION/);
});

test('Here: build 1 of the iPhone app is told at once, later builds ask; the denied message names the app', () => {
  const js = read('js/capture.js');
  const gate = js.slice(js.indexOf('async function locationUnavailableInThisApp()'), js.indexOf('async function locate(btn)'));
  assert.match(gate, /getPlatform\(\) !== 'ios'\) return false/, 'only the iPhone app');
  assert.match(gate, /app\.getInfo\(\)/);
  assert.match(gate, /Number\(info && info\.build\) < 2/, 'build 1 only');
  assert.match(gate, /catch \(err\) \{ return false; \}/, 'if anything is unknown, ask as before');
  const locate = js.slice(js.indexOf('async function locate(btn)'), js.indexOf('async function locate(btn)') + 1400);
  assert.ok(locate.indexOf('locationUnavailableInThisApp()') > -1 && locate.indexOf('locationUnavailableInThisApp()') < locate.indexOf('getCurrentPosition'), 'checked before asking');
  assert.match(locate, /just type the place/);
  const denied = js.slice(js.indexOf('function geoFailureMessage(err)'), js.indexOf('function geoFailureMessage(err)') + 1200);
  assert.match(denied, /err\.code === 1 && inApp[\s\S]*Settings → 8w\/me → Location → While Using the App/);
});

test('Home page: the App Store link goes to the real page and the QR code is a local file, not a third-party service', () => {
  const html = read('index.html');
  assert.ok(html.includes(`href="${STORE_URL}"`), 'link to the App Store page');
  assert.match(html, /<img src="icons\/app-store-qr\.svg"[^>]*alt="[^"]+"/);
  assert.ok(!/api\.qrserver|chart\.googleapis|qr-code-generator|goqr/i.test(html), 'no outside QR service');
  assert.ok(existsSync(new URL('../icons/app-store-qr.svg', import.meta.url)));
  const svg = read('icons/app-store-qr.svg');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 43 43"/, '35 modules plus a 4-module quiet zone each side');
  assert.match(svg, /role="img" aria-label="[^"]+"/);
  assert.ok(!/<script|onload|href=/i.test(svg), 'a picture and nothing else');
});

test('Home page: the block is hidden on a phone, and removed inside the app itself', () => {
  const css = read('css/style.css');
  assert.match(css, /@media \(hover: none\), \(max-width: 720px\) \{ \.lp-qr \{ display: none; \} \}/);
  const gate = read('js/index-gate.js');
  assert.match(gate, /getElementById\('lp-store'\)[\s\S]*block\.remove\(\)/);
  assert.match(read('index.html'), /js\/index-gate\.js\?v=4/, 'the new script is fetched, not the cached one');
});

test('pages that changed ask for the new files', () => {
  assert.match(read('entry.html'), /js\/capture\.js\?v=7/);
  for (const page of ['index.html', 'entry.html', 'entries.html', 'profile.html']) {
    assert.match(read(page), /css\/style\.css\?v=23/, `${page} asks for the new stylesheet`);
  }
});

test('Explore on a phone rises from the bottom bar and is solid, so the page behind never shows through it (video, 2026-12-12)', () => {
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const block = css.match(/@media \(max-width: 860px\) \{\s*\.explore-pop \{[^}]*\}\s*\}/);
  assert.ok(block, 'a phone-width rule for .explore-pop');
  assert.match(block[0], /inset: auto auto calc\(104px \+ env\(safe-area-inset-bottom\)\) 50%/, 'anchored above the dock, not at the top of the screen');
  assert.match(block[0], /background: var\(--surface-solid\)/, 'opaque');
  assert.match(block[0], /backdrop-filter: none/, 'no see-through blur');
  assert.match(block[0], /overflow-y: auto/, 'a long list scrolls inside the menu');
});

test('graph: every thing that shows is linked to You, brightly, whichever kinds are switched on (feedback 2026-12-12)', () => {
  const view = readFileSync(new URL('../js/graph-view.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(view, /M\.nodes\.forEach\(\(n\) => \{\s*const id = `you>\$\{n\.id\}`;\s*if \(E\.edges\.has\(id\)\) return;/, 'a drawn line from You to every thing that has none');
  assert.match(view, /class: 'kg-edge is-hub is-tie'/);
  assert.doesNotMatch(view.slice(view.indexOf("M.nodes.forEach((n) => {\n        const id = `you>")), /M\.edges\.push|S\.sim\.links/, 'drawn only: the layout is not changed');
  assert.match(view, /if \(show && ed\.tie\) show = !linked\.has\(ed\.b\) \|\| ed\.b === S\.selected;/, 'shown for a thing with no other visible link, and for the selected thing');
  assert.match(view, /if \(S\.vis\.size\) refreshEdges\(\);/, 'selecting a thing brings out its own line to You');
  assert.match(css, /\.kg-edge\.is-hub \{\s*stroke: color-mix\(in oklab, var\(--kg-you, var\(--accent\)\) 82%, transparent\);\s*stroke-width: 1\.8px; opacity: \.9;/, 'bright, in the colour of You');
  assert.doesNotMatch(css, /\.kg-edge\.is-hub \{ opacity: \.55; \}/, 'no longer faint');
  assert.match(readFileSync(new URL('../stats.html', import.meta.url), 'utf8'), /js\/graph-view\.js\?v=4/);
});
