// The Privacy Policy, the Terms and the Contact page (audit items 3.1, 3.4 to 3.6, 10.1, 10.2, 10.4, 10.5, 10.7,
// 10.9, 1.2). A policy that says something the app does not do is worse than no policy, so these tests pin the
// pages to the app: every outside service the code talks to is named, the numbers match the code, the details
// agree across the pages, and every page that has a footer links to all three.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { contentSecurityPolicy } from '../scripts/csp.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PAGES = { privacy: read('privacy.html'), terms: read('terms.html'), contact: read('contact.html') };
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const WORDS = Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, text(v)]));

const EMAIL = 'hello@atewithme.com';
const OFFICER = 'Alok Bangur';
const COMPANY = 'ATEWITHME';
const DATE = 'November 7, 2026';

test('the three pages exist, are public, and are built like the other pages', () => {
  for (const [name, html] of Object.entries(PAGES)) {
    assert.match(html, /<title>[^<]+— 8w\/me<\/title>/, name);
    assert.equal([...html.matchAll(/<h1[ >]/g)].length, 1, `${name}: one h1`);
    assert.match(html, /<header class="nav" id="site-header">/);
    assert.match(html, /<footer class="footer" id="site-footer">/);
    assert.doesNotMatch(html, /js\/auth\.js/, `${name} must be readable signed out`);
    assert.doesNotMatch(html, /\son(click|load|error|change|input|submit)\s*=/i);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.match(html, /<script src="js\/partials\.js/);
  }
});

test('no placeholder is left in the text people read', () => {
  for (const [name, words] of Object.entries(WORDS)) {
    assert.doesNotMatch(words, /\b(TODO|TBD|FIXME|lorem|ipsum|XXX)\b/i, name);
    assert.doesNotMatch(words, /\[[^\]]*\]/, `${name} has square-bracket placeholders`);
    assert.doesNotMatch(words, /\{\{|\}\}/, name);
  }
});

test('the company, the person and the email are the same on every page, and are the ones given', () => {
  for (const [name, words] of Object.entries(WORDS)) {
    assert.ok(words.includes(COMPANY), `${name} names ${COMPANY}`);
    assert.ok(words.includes(OFFICER), `${name} names the contact person`);
    assert.ok(words.includes(EMAIL), `${name} shows the email`);
    assert.ok(words.includes('New Jersey'), `${name} says where we are based`);
    assert.ok(words.includes(`Last updated: ${DATE}`), `${name} carries the same date`);
  }
  for (const [name, html] of Object.entries(PAGES)) {
    const emails = new Set([...html.matchAll(/mailto:([^"?]+)/g)].map((m) => m[1]));
    assert.deepEqual([...emails], [EMAIL], `${name}: every mail link goes to the one address`);
    const found = new Set(text(html).match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []);
    assert.deepEqual([...found], [EMAIL], `${name}: no other email address is shown`);
  }
  assert.match(WORDS.contact, /Contact person and Grievance Officer: Alok Bangur/);
  assert.match(WORDS.privacy, /our Grievance Officer, Alok Bangur, at hello@atewithme\.com/);
});

test('the minimum age is 18 on the terms, the policy, the sign-up form and the sign-in page, and nowhere says 13 as a permission', () => {
  assert.match(WORDS.terms, /must be 18 or older/);
  assert.match(WORDS.privacy, /must be 18 or older/);
  const login = text(read('login.html'));
  assert.match(login, /I am 18 or older\./, 'the sign-up form asks for the age');
  assert.match(login, /8w\/me is for people who are 18 or older/, 'the sign-in page says who the app is for');
  for (const [name, words] of Object.entries(WORDS)) assert.doesNotMatch(words, /at least 13|13 or older|13 years/, name);
});

test('every outside service the code talks to is named in the policy', () => {
  const csp = contentSecurityPolicy();
  const hosts = new Set([...csp.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]));
  const named = {
    'cdn.jsdelivr.net': 'jsDelivr',
    'nominatim.openstreetmap.org': 'OpenStreetMap',
  };
  for (const host of hosts) {
    const label = host.endsWith('.supabase.co') ? 'Supabase' : named[host];
    assert.ok(label, `the security policy allows ${host}: say in privacy.html what it receives, then add it to this test`);
    assert.ok(WORDS.privacy.includes(label), `privacy.html must name ${label}`);
  }
  // the AI service is called from our own server function, not the browser, so the policy above does not list it
  assert.match(read('supabase/functions/gemini-proxy/core.mjs'), /generativelanguage\.googleapis\.com/);
  assert.match(WORDS.privacy, /Google/);
  assert.match(WORDS.privacy, /Gemini/);
  assert.match(WORDS.privacy, /Netlify/);
  assert.match(WORDS.privacy, /Amazon Web Services in the United States \(Ohio\)/);
});

test('the numbers in the pages are the numbers in the code', () => {
  const ai = Number(/export const DAILY_AI_LIMIT = (\d+);/.exec(read('supabase/functions/gemini-proxy/core.mjs'))[1]);
  for (const page of ['privacy', 'terms']) assert.match(WORDS[page], new RegExp(`currently ${ai} a day`), `${page}: AI allowance`);
  const grace = Number(/const GRACE_PERIOD_DAYS = (\d+);/.exec(read('supabase/functions/run-scheduled-deletions/core.mjs'))[1]);
  assert.match(WORDS.privacy, new RegExp(`erased ${grace} days later`));
  assert.match(WORDS.privacy, new RegExp(`Deleting takes ${grace} days`));
  assert.match(WORDS.terms, new RegExp(`Deleting takes ${grace} days`));
  const m37 = read('supabase/migrations/037_invitations_and_offers_expire.sql');
  const invite = Number(/\('invite_expiry'[\s\S]*?'days', 'refuse', true, (\d+), /.exec(m37)[1]);
  const offer = Number(/\('offer_expiry'[\s\S]*?'days', 'refuse', true, (\d+), /.exec(m37)[1]);
  for (const page of ['privacy', 'terms']) {
    assert.match(WORDS[page], new RegExp(`works for ${invite} days`), `${page}: invitation expiry`);
    assert.match(WORDS[page], new RegExp(`removed after ${offer} days`), `${page}: unanswered request expiry`);
  }
  assert.match(WORDS.privacy, new RegExp(`links that expire after an hour`));
  assert.match(read('js/storage.js'), /createSignedUrl\(path, 3600\)/, 'the hour in the policy is the lifetime of a photo link');
});

test('the privacy policy covers each thing the app collects that a person might not expect', () => {
  const must = [
    ['usage events linked to the account', /Usage events:[^.]*linked to your account/],
    ['birthday and anniversary: month and day only', /month and day of your birthday and of your anniversary \(we never ask for the year\)/],
    ['no home address and no family names asked for', /We do not ask for your home address, and we do not ask for the names or dates of your spouse, children or other family/],
    ['invitation phone or email', /phone number or email address you (typed|picked|invited)/],
    ['coordinates sent to OpenStreetMap', /coordinates are sent to OpenStreetMap/],
    ['photos are stripped of camera data', /removes the hidden data a camera adds/],
    ['contacts picker receives only the picked contact', /only the contact you pick, never your address book/],
    ['AI: what is sent', /sends the text you typed/],
    ['AI photo switch', /AI photo analysis/],
    ['AI provider terms', /on free plans, use it to improve its products/],
    ['operator has technical access', /technical access to the database and files/],
    ['no backups today', /do not currently keep separate backups/],
    ['shared entries are handed over on deletion', /handed over in full/],
    ['invitations are deleted with the account', /the invitations you sent and any invitation you accepted \(with the phone number or email address in them\)/],
    ['photos of deleted entries go', /When you delete an entry, its photos are removed from storage within a week/],
    ['leftover photos and notifications about the person go', /photos left over from entries you had deleted earlier, and the notifications other people received about you/],
    ['the record of admin actions is disclosed', /A record of what administrators did \(what was changed and when, with the ids of the administrator and of the person or setting concerned, never entries or personal details\) is kept for security/],
    ['no advertising', /do not show ads/],
    ['browser storage', /offline copy of some pages and files/],
    ['the journal copy kept while signed in, and when it goes', /temporary copy of your journal[\s\S]{0,200}removed when you sign out or after about half an hour/],
    ['rights by email within 30 days', /answer within 30 days/],
    ['breach promise', /without undue delay/],
    ['not for under 18', /under 18/],
    ['the age and Terms confirmation is recorded', /we record that you confirmed you are 18 or older and agreed to the Terms and the Privacy Policy, which version, and the date and time/],
    ['...and is deleted with the account', /your age and Terms confirmation and the rest of your account data are deleted/],
  ];
  for (const [what, re] of must) assert.match(WORDS.privacy, re, `privacy.html must say: ${what}`);
});

test('the terms cover sharing between people, moderation, copyright, limits and the law', () => {
  const must = [
    ['accepted sharing stays', /cannot take back what they have already seen/],
    ['recipients keep it private', /treat it as private/],
    ['invitations need a legitimate number', /legitimately/],
    ['harassment and spam', /unwanted or repeated invitations/],
    ['bots and limits', /scrape the app, run bots or scripts/],
    ['fair-use limits', /Fair-use limits/],
    ['report and review within days', /usually within 3 days/],
    ['appeal', /think we were wrong/],
    ['copyright notice', /under penalty of perjury/],
    ['AI can be wrong', /can be wrong/],
    ['no medical advice', /medical, dietary, nutritional or other professional advice/],
    ['not liable', /not liable for indirect/],
    ['liability cap', /US\$50/],
    ['New Jersey law', /laws of the State of New Jersey/],
    ['New Jersey courts', /courts located in New Jersey/],
    ['export your own copy', /Export my journal/],
    ['two boxes at sign-up, and a record', /tick a box to confirm that you are, and a second box to agree to these Terms and the Privacy Policy; we keep a record of that/],
    ['existing accounts are asked, and everyone again when the Terms change', /An account made before we asked is asked to confirm both the next time it is used, and everyone is asked again/],
  ];
  for (const [what, re] of must) assert.match(WORDS.terms, re, `terms.html must say: ${what}`);
});

test('every link inside the pages goes somewhere that exists', () => {
  for (const [name, html] of Object.entries(PAGES)) {
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/<a [^>]*href="([^"#]*)(#[^"]*)?"/g)) {
      const [, file, hash] = m;
      if (/^(mailto:|https?:)/.test(file)) continue;
      if (file === '') { if (hash) assert.ok(ids.has(hash.slice(1)), `${name}: ${hash} is not on the page`); continue; }
      assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${name} links to a missing page ${file}`);
      if (hash) assert.match(read(file), new RegExp(`\\bid="${hash.slice(1)}"`), `${name} links to ${file}${hash}, which has no such section`);
    }
  }
});

test('the contents list of each long page matches its sections', () => {
  for (const name of ['privacy', 'terms']) {
    const html = PAGES[name];
    const toc = [...html.matchAll(/<li><a href="#([^"]+)">(\d+)\. ([^<]+)<\/a><\/li>/g)];
    const sections = [...html.matchAll(/<h2 id="([^"]+)">(\d+)\. ([^<]+)<\/h2>/g)];
    assert.ok(toc.length >= 14, name);
    assert.deepEqual(toc.map((m) => [m[1], m[2], m[3]]), sections.map((m) => [m[1], m[2], m[3]]), `${name}: the contents list and the headings differ`);
  }
});

// ---------- the links ----------
test('every page with a footer links to Privacy, Terms and Contact, and the sign-in pages link to them', () => {
  const partials = read('js/partials.js');
  const footer = /const SITE_FOOTER = `([\s\S]*?)`;/.exec(partials)[1];
  for (const [label, file] of [['Privacy', 'privacy.html'], ['Terms', 'terms.html'], ['Contact', 'contact.html']]) {
    assert.ok(footer.includes(`<a href="${file}">${label}</a>`), `the footer links to ${file}`);
  }
  assert.ok(footer.includes('<a href="contact.html#credits">Credits</a>'), 'the footer links to the credits');
  assert.match(PAGES.contact, /<h2 id="credits">/, 'the credits section the footer points to exists');
  const withFooter = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html')).filter((f) => /id="site-footer"/.test(read(f)));
  assert.ok(withFooter.length >= 18, 'the footer is on the main pages');
  for (const f of ['privacy.html', 'terms.html', 'contact.html', 'index.html', 'entries.html', 'profile.html']) assert.ok(withFooter.includes(f), `${f} has the footer`);
  // the footer is put on the page by partials.js: a footer that is never injected is no footer
  assert.match(partials, /const footer = document\.getElementById\('site-footer'\)/);
  assert.match(partials, /if \(footer\) footer\.innerHTML = SITE_FOOTER;/);
  const login = read('login.html');
  assert.match(text(login).replace(/ ([,.])/g, '$1'), /Read the Terms and the Privacy Policy\. Questions\? Contact us\./);
  assert.match(login, /<a href="terms\.html">Terms<\/a> and the <a href="privacy\.html">Privacy Policy<\/a>\. Questions/);
  assert.match(login, /<a href="terms\.html" target="_blank" rel="noopener">Terms<\/a> and the <a href="privacy\.html" target="_blank" rel="noopener">Privacy Policy<\/a>\./, 'the second box links to both');
  assert.match(login, /<a href="contact\.html">Contact us<\/a>/);
  const reset = read('reset-password.html');
  for (const file of ['terms.html', 'privacy.html', 'contact.html']) assert.ok(reset.includes(`href="${file}"`), `reset-password.html links to ${file}`);
});

test('the pages are public on the site and covered by the security policy', () => {
  const toml = read('netlify.toml');
  for (const page of ['privacy', 'terms', 'contact']) assert.ok(toml.includes(`for = "/${page}.html"`), `${page} has its security policy`);
  const redirects = read('_redirects');
  for (const page of ['privacy', 'terms', 'contact']) assert.doesNotMatch(redirects, new RegExp(`/${page}`), `${page} is not blocked`);
});

// ---------- credits and open-source notices (audit item 10.16) ----------
test('the credits name the map data, every typeface, and every outside or bundled piece of code', () => {
  const credits = PAGES.contact.slice(PAGES.contact.indexOf('<h2 id="credits">'), PAGES.contact.indexOf('</main>'));
  const words = text(credits);
  // the map credit the data's licence asks for, with its licence and a link to the notice
  assert.match(words, /Map data is © OpenStreetMap contributors/);
  assert.match(words, /Open Database Licence \(ODbL\)/);
  assert.match(credits, /href="https:\/\/www\.openstreetmap\.org\/copyright"/);
  // every typeface the site loads
  const families = new Set([...read('css/fonts.css').matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]));
  assert.ok(families.size >= 3, 'the site loads its three typefaces');
  for (const f of families) assert.ok(words.includes(f), `the credits name the typeface ${f}`);
  assert.match(words, /SIL Open Font License 1\.1/);
  assert.ok(existsSync(new URL('../fonts/LICENSES.md', import.meta.url)), 'the font note the credits point to exists');
  // every package loaded from the code network, and every vendored file
  const pages = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html'));
  const packages = new Set();
  for (const f of pages) for (const m of read(f).matchAll(/cdn\.jsdelivr\.net\/npm\/((?:@[\w-]+\/)?[\w.-]+)@/g)) packages.add(m[1]);
  assert.deepEqual([...packages].sort(), ['heic2any'], 'a new outside package must be credited here, then added to this test');
  assert.match(words, /Supabase JavaScript client/);
  assert.match(words, /heic2any \(MIT licence\)/);
  assert.match(words, /libheif decoder, which is available under the GNU Lesser General Public Licence/);
  const vendored = readdirSync(new URL('../js/vendor/', import.meta.url));
  assert.deepEqual(vendored.sort(), ['NOTICES.txt', 'capacitor-splash-screen.js', 'supabase-js-2.118.0.js'], 'a new bundled file must be credited here, then added to this test');
  assert.match(words, /Capacitor splash-screen helper/);
  assert.match(words, /MIT licence/);
});

test('the privacy policy says what the code network delivers: the photo converter, and not the Supabase client', () => {
  assert.match(WORDS.privacy, /delivers one open-source code library, the photo converter on the new-entry page \(the Supabase client that every page needs is served from our own site, not from jsDelivr\)/);
  assert.doesNotMatch(WORDS.privacy, /the Supabase client on every page/);
  const credits = WORDS.contact;
  assert.match(credits, /Capacitor splash-screen helper ?, both served from this site and used under the MIT licence/);
  assert.doesNotMatch(credits, /Supabase JavaScript client \(loaded from the jsDelivr network\)/);
});

test('the privacy policy and the terms keep their own map credit', () => {
  assert.match(WORDS.privacy, /Map data is © OpenStreetMap contributors/);
  assert.match(WORDS.terms, /OpenStreetMap contributors/);
});
