// End-to-end flows in a real browser (audit item 2.5): the app as a person uses it, against the demo build (an in-memory copy of
// dev/seed.js, so nothing here can reach a real project). Each test opens pages, clicks and types, and checks what appears.
//
//   node --test tests/e2e/*.e2e.mjs        (needs Google Chrome and python3; CHROME=/path/to/chrome if it is elsewhere)
//
// Unit tests prove the pieces; these prove the pieces are wired together: that a page loads its script, that a button does what
// its label says, that a saved entry shows up where it should, and that nothing throws on the way.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Browser, startDemoServer, browserAvailable } from './lib.mjs';

const skip = browserAvailable() ? false : 'Google Chrome not found (set CHROME=...)';
let server, b;

before(async () => {
  if (skip) return;
  server = await startDemoServer();
  b = await Browser.launch();
});
after(async () => {
  if (b) await b.close();
  if (server) server.stop();
});

const go = (path) => b.goto(`${server.base}/${path}${path.includes('?') ? '&' : '?'}demo=in`);
// the demo as the admin account (migration 055): the admin pages only, no journal
const goAdmin = (path) => b.goto(`${server.base}/${path}${path.includes('?') ? '&' : '?'}demo=admin`);
const resetDemo = async () => { await b.goto(`${server.base}/entries.html?demo=in`); await b.eval(`sessionStorage.removeItem('__atewithme_demo'); sessionStorage.removeItem('__atewithme_demo_mfa')`); };
const noErrors = () => assert.deepEqual([b.errors, b.failed], [[], []], 'no script errors or failed requests');

test('the journal lists the first page of entries, with a pager', { skip }, async () => {
  await resetDemo();
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length === 20`, '20 cards on the first page');
  assert.match(await b.text('#entries-pager'), /Showing 1–20 of \d+/);
  assert.match(await b.text('#feed-greeting'), /Alok/);
  noErrors();
});

test('search narrows the list, and a nonsense search says so', { skip }, async () => {
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length === 20`, 'the list');
  const all = await b.eval(`Number(document.querySelector('#entries-pager').innerText.match(/of (\\d+)/)[1])`);
  await b.type('#search-input', 'butter chicken');
  await b.waitFor(`(() => { const m = document.querySelector('#entries-pager').innerText.match(/of (\\d+)/); return m && Number(m[1]) < ${all}; })()`, 'fewer results');
  const first = await b.eval(`document.querySelector('#entries-list .entry-card').innerText.toLowerCase()`);
  assert.match(first, /butter chicken/);
  await b.type('#search-input', 'zzzz-no-such-dish-zzzz');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length === 0 && !document.querySelector('#no-results-state').hidden`, 'the no-results message');
  noErrors();
});

test('opening an entry shows its story, who it is shared by, and the reaction buttons', { skip }, async () => {
  await go('entry-view.html?id=seed-810');
  await b.waitFor(`document.querySelector('#story-content') && document.querySelector('#story-content').innerText.includes('Butter Chicken')`, 'the story');
  const text = await b.text('#story-content');
  assert.match(text, /Shared by Priya/);
  assert.match(text, /Dosa Corner/);
  assert.equal(await b.count('.react-btn'), 3);
  noErrors();
});

test('logging a new entry with just a dish name saves it, and it can then be found', { skip }, async () => {
  await resetDemo();
  await go('entry.html');
  await b.waitFor(`document.querySelector('#cap-text')`, 'the form');
  await b.type('#cap-text', 'E2E test pad thai');
  await b.click('#cap-save-btn');
  await b.waitFor(`!/entry\\.html/.test(location.pathname)`, 'to leave the form after saving');
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length > 0`, 'the list');
  await b.type('#search-input', 'e2e test pad thai');
  await b.waitFor(`document.querySelector('#entries-list .entry-card') && document.querySelector('#entries-list .entry-card').innerText.toLowerCase().includes('e2e test pad thai')`, 'the new entry in the search');
  noErrors();
});

test('an entry can be reopened for editing and the change is kept', { skip }, async () => {
  await go('entries.html');
  await b.type('#search-input', 'e2e test pad thai');
  await b.waitFor(`document.querySelector('#entries-list .entry-card')`, 'the entry');
  const id = await b.eval(`document.querySelector('#entries-list .entry-card').dataset.entryId`);
  await go(`entry.html?id=${id}`);
  await b.waitFor(`document.querySelector('#cap-text') && document.querySelector('#cap-text').value.includes('E2E test pad thai')`, 'the saved dish name in the form');
  await b.type('#cap-text', 'E2E test pad thai (edited)');
  await b.click('#cap-save-btn');
  await b.waitFor(`!/entry\\.html/.test(location.pathname)`, 'to leave the form after saving');
  await go(`entry-view.html?id=${id}`);
  await b.waitFor(`document.querySelector('#story-content') && document.querySelector('#story-content').innerText.includes('(edited)')`, 'the edited name on the story page');
  noErrors();
});

test('the wishlist: add something, see it, and see the form check an empty title', { skip }, async () => {
  await resetDemo();
  await go('wishlist.html');
  await b.waitFor(`document.querySelector('#add-wish-toggle')`, 'the page');
  const before = await b.count('#wish-open-list > *');
  await b.click('#add-wish-toggle');
  await b.click('#wish-save-btn');
  assert.match((await b.text('#wish-status')) || '', /\S/, 'saving with nothing typed says why it did not');
  await b.type('#wish-title', 'E2E dish to try');
  await b.click('#wish-save-btn');
  await b.waitFor(`document.querySelector('#wish-open-list').innerText.includes('E2E dish to try')`, 'the new wish in the list');
  assert.ok((await b.count('#wish-open-list > *')) > before);
  noErrors();
});

test('trips: the list shows the trips, and a trip page shows its meals and stats', { skip }, async () => {
  await go('trips.html');
  await b.waitFor(`document.querySelectorAll('#trips-list a, #trips-list .ranking-row').length >= 5`, 'five trips');
  await go('trip-view.html?id=t-rome-2024');
  await b.waitFor(`document.querySelector('#trip-name') && document.querySelector('#trip-name').innerText.includes('Rome')`, 'the trip name');
  await b.waitFor(`document.querySelectorAll('#trip-entries-list .entry-card, #trip-entries-list > *').length >= 10`, 'the trip meals');
  noErrors();
});

test('the story page, rankings and patterns load with data and without errors', { skip }, async () => {
  await go('stats.html');
  await b.waitFor(`document.querySelector('#stats-content') && document.querySelector('#stats-content').innerText.length > 200`, 'the numbers');
  noErrors();
  await go('ranking.html');
  await b.waitFor(`document.querySelector('#collections-content') && document.querySelector('#collections-content').innerText.length > 100`, 'the highlights');
  noErrors();
  await go('patterns.html');
  await b.waitFor(`document.querySelector('main').innerText.length > 200`, 'the patterns');
  noErrors();
});

test('notifications: the unread count is shown and "mark all as read" clears it', { skip }, async () => {
  await resetDemo();
  await go('notifications.html');
  await b.waitFor(`document.querySelector('#notif-unread-count') && /\\d/.test(document.querySelector('#notif-unread-count').innerText)`, 'the unread count');
  await b.click('#notif-mark-all');
  await b.waitFor(`document.querySelector('#notif-unread-count').innerText.replace(/\\D/g, '') === '' || document.querySelector('#notif-unread-count').innerText.replace(/\\D/g, '') === '0'`, 'no unread');
  noErrors();
});

test('profile: the name can be changed and saved, and the page asks for no address and no family', { skip }, async () => {
  await resetDemo();
  await go('profile.html');
  await b.waitFor(`document.querySelector('#profile-name') && document.querySelector('#profile-name').value === 'Alok'`, 'the profile');
  assert.equal(await b.count('#family-list, #add-family-btn, #profile-home-address'), 0, 'no family list and no home address on the page');
  await b.type('#profile-name', 'Alok E2E');
  await b.click('#save-profile-btn');
  await b.waitFor(`document.querySelector('#saved-toast') && !document.querySelector('#saved-toast').hidden && document.querySelector('#saved-toast').innerText.trim().length > 0`, 'the saved message');
  await go('profile.html');
  await b.waitFor(`document.querySelector('#profile-name').value === 'Alok E2E'`, 'the new name after a reload');
  noErrors();
});

test('the birthday and anniversary are a month and a day only, never a year, and are kept after a reload', { skip }, async () => {
  await resetDemo();
  await go('profile.html');
  await b.waitFor(`document.querySelector('#profile-birthday-month') && document.querySelector('#profile-birthday-month').options.length === 13 && document.querySelector('#profile-birthday-month').value === '09'`, 'the saved birthday in the pickers');
  assert.equal(await b.count('input[type=date]'), 0, 'no date box that could hold a year');
  await b.eval(`(() => { const m = document.querySelector('#profile-birthday-month'); m.value = '03'; m.dispatchEvent(new Event('change')); const d = document.querySelector('#profile-birthday-day'); d.value = '14'; d.dispatchEvent(new Event('change')); })()`);
  await b.click('#save-profile-btn');
  await b.waitFor(`document.querySelector('#saved-toast') && !document.querySelector('#saved-toast').hidden && document.querySelector('#saved-toast').innerText.trim().length > 0`, 'the saved message');
  await go('profile.html');
  await b.waitFor(`document.querySelector('#profile-birthday-month').value === '03' && document.querySelector('#profile-birthday-day').value === '14'`, 'the new birthday after a reload');
  noErrors();
});

test('every signed-in page loads without a script error or a failed request', { skip }, async () => {
  await resetDemo();
  const pages = ['entries.html', 'entry.html', 'entry-view.html?id=seed-810', 'stats.html', 'patterns.html', 'ranking.html', 'trips.html',
    'trip-view.html?id=t-rome-2024', 'wishlist.html', 'recommend.html', 'ask.html', 'year.html', 'profile.html', 'notifications.html', 'dedupe.html'];
  const bad = [];
  for (const p of pages) {
    await go(p);
    await new Promise((r) => setTimeout(r, 1500));
    const empty = await b.eval(`(document.querySelector('main') ? document.querySelector('main').innerText.trim().length : 0) < 20`);
    if (b.errors.length || b.failed.length || empty) bad.push({ page: p, errors: b.errors.slice(0, 3), failed: b.failed.slice(0, 3), empty });
  }
  assert.deepEqual(bad, []);
});

test('the public pages load and the sign-in form asks for an email and a password', { skip }, async () => {
  await b.goto(`${server.base}/login.html?demo=out`);
  await b.waitFor(`document.querySelector('#login-email')`, 'the sign-in form');
  assert.ok(await b.exists('#login-password'));
  for (const p of ['index.html?demo=out', 'privacy.html', 'terms.html', 'contact.html', 'help.html', 'delete-account.html', 'accessibility.html']) {
    await b.goto(`${server.base}/${p}`);
    await b.waitFor(`document.querySelector('main') && document.querySelector('main').innerText.trim().length > 100`, `${p} to have content`);
    assert.deepEqual(b.errors, [], p);
  }
});

test('the Help page links to the Contact page and every footer has the legal links', { skip }, async () => {
  await b.goto(`${server.base}/help.html`);
  await b.waitFor(`document.querySelector('footer')`, 'the footer');
  const links = await b.eval(`[...document.querySelectorAll('footer a')].map((a) => a.getAttribute('href'))`);
  for (const want of ['privacy.html', 'terms.html', 'contact.html', 'help.html', 'delete-account.html']) {
    assert.ok(links.some((l) => l.includes(want)), `footer links to ${want}`);
  }
});

test('sign-in and sign-up forms say what is wrong before asking the server', { skip }, async () => {
  await b.goto(`${server.base}/login.html?demo=out`);
  await b.waitFor(`document.querySelector('#toggle-mode-btn')`, 'the form');
  await b.click('#toggle-mode-btn');                                   // to "create an account"
  await b.type('#login-email', 'someone@example.com');
  await b.type('#login-password', 'short');
  await b.type('#login-password-confirm', 'short');
  await b.click('#login-btn');
  assert.match(await b.text('#login-status'), /10|characters|short|password/i, 'a short password is explained');
  await b.type('#login-password', 'a-long-enough-pass-1');
  await b.type('#login-password-confirm', 'a-different-pass-2');
  await b.click('#login-btn');
  assert.match(await b.text('#login-status'), /match/i, 'two different passwords are caught');
  await b.type('#login-password-confirm', 'a-long-enough-pass-1');
  await b.click('#login-btn');
  assert.match(await b.text('#login-status'), /18|agree|terms/i, 'the two boxes are required');
  await b.eval(`document.querySelector('#legal-age').click(); document.querySelector('#legal-terms').click();`);
  await b.type('#login-email', 'throwaway@mailinator.com');
  await b.click('#login-btn');
  await b.waitFor(`/can't be used to sign up|regular email/i.test(document.querySelector('#login-status').innerText)`, 'a throwaway address to be refused');
  assert.deepEqual(b.errors, []);
});

test('moving between pages does not download the journal again, and a change is still seen at once', { skip }, async () => {
  await resetDemo();
  await b.eval(`new Promise((resolve) => { const r = indexedDB.deleteDatabase('atewithme-journal'); r.onsuccess = r.onerror = r.onblocked = () => resolve(true); })`);   // earlier tests left a copy
  const rows = () => b.eval('window.__demoStats ? window.__demoStats.entryRows : -1');
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length === 20`, 'the list');
  assert.ok((await rows()) > 900, 'the first page downloads the whole journal');
  await new Promise((r) => setTimeout(r, 400));                  // the copy is written in the background
  await go('stats.html');
  await b.waitFor(`document.querySelector('#stats-content') && document.querySelector('#stats-content').innerText.length > 200`, 'the numbers');
  assert.equal(await rows(), 0, 'the next page used the copy');
  await go('trips.html');
  await b.waitFor(`document.querySelectorAll('#trips-list a, #trips-list .ranking-row').length >= 5`, 'the trips');
  assert.equal(await rows(), 0, 'and so did the one after');

  // log a meal: the very next page must show it (the copy is out of date, so the journal is downloaded again)
  await go('entry.html');
  await b.type('#cap-text', 'E2E cache check dish');
  await b.click('#cap-save-btn');
  await b.waitFor(`!/entry\\.html/.test(location.pathname)`, 'to leave the form');
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length > 0`, 'the list');
  assert.ok((await rows()) > 900, 'the journal changed, so it was downloaded again');
  await b.type('#search-input', 'e2e cache check dish');
  await b.waitFor(`document.querySelector('#entries-list .entry-card') && document.querySelector('#entries-list .entry-card').innerText.toLowerCase().includes('e2e cache check dish')`, 'the new meal');
  noErrors();
});

test('signing out removes the saved copy of the journal', { skip }, async () => {
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length > 0`, 'the list');
  await new Promise((r) => setTimeout(r, 400));
  const kept = () => b.eval(`new Promise((resolve) => { const o = indexedDB.open('atewithme-journal'); o.onsuccess = () => { try { const r = o.result.transaction('copies').objectStore('copies').count(); r.onsuccess = () => resolve(r.result); } catch (e) { resolve(-1); } }; o.onerror = () => resolve(-1); })`);
  assert.ok((await kept()) > 0, 'a copy is kept while signed in');
  await b.eval(`AteWithMeStorage.clearLocalCopies()`);
  assert.equal(await kept(), 0, 'and gone after signing out');
});

test('the cover photo can be chosen and the photos reordered, and the choice is kept', { skip }, async () => {
  await resetDemo();
  await go('entry.html?id=demo-photo-fine');
  await b.waitFor(`document.querySelector('#cap-photos .cap-thumb img')`, 'the editor with three photos');
  const stored = () => b.eval(`AteWithMeStorage.getEntry('demo-photo-fine').then((e) => e.photos.map((p) => p.path.split('/').pop()).join(','))`);
  assert.equal(await stored(), 'seed-4.jpg,seed-5.jpg,seed-6.jpg');
  await b.clickText('button', 'photos & video');
  await b.waitFor(`document.querySelectorAll('#mp-grid .photo-tile-wrap').length === 3`, 'the three photos in the sheet');
  assert.equal(await b.count('#mp-grid .photo-cover-badge'), 1, 'one photo is marked as the cover');
  assert.equal(await b.count('#mp-grid [data-cover]'), 2, 'the others offer "Make cover"');
  assert.ok(await b.eval(`document.querySelector('#mp-grid [data-move="0"][data-dir="-1"]').disabled`), 'the cover cannot move earlier');
  await b.click('#mp-grid [data-cover="2"]');                                          // the third photo becomes the cover
  await b.waitFor(`document.querySelector('#mp-grid .photo-tile-wrap:first-child .photo-cover-badge')`, 'the new cover first');
  assert.match(await b.text('#mp-status'), /now the cover/);
  await b.click('#mp-grid [data-move="2"][data-dir="-1"]');                            // and the last photo moves up one
  await b.waitFor(`/position 2 of 3/.test(document.querySelector('#mp-status').innerText)`, 'the move to be announced');
  await b.click('#cap-save-btn');
  await b.waitFor(`!/entry\\.html/.test(location.pathname)`, 'to leave the form');
  await go('entries.html');
  await b.waitFor(`AteWithMeStorage.getEntry('demo-photo-fine').then((e) => e.photos.map((p) => p.path.split('/').pop()).join(',') === 'seed-6.jpg,seed-5.jpg,seed-4.jpg')`, 'the new order to be saved, the third photo first');
  assert.equal(await stored(), 'seed-6.jpg,seed-5.jpg,seed-4.jpg');
  noErrors();
});

test('an entry with one photo shows no cover controls (it looks as before)', { skip }, async () => {
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length > 0`, 'the list');
  const id = await b.eval(`Promise.all([AteWithMeStorage.getCurrentUserId(), AteWithMeStorage.listEntries({ photos: 'none' })]).then(([me, l]) => (l.find((e) => e.ownerId === me && (e.photos || []).length === 1) || {}).id || null)`);
  if (!id) return;                                       // the demo has no entry with exactly one photo: nothing to check
  await go(`entry.html?id=${id}`);
  await b.waitFor(`document.querySelector('#cap-photos .cap-thumb')`, 'the editor');
  await b.clickText('button', 'photos & video');
  await b.waitFor(`document.querySelectorAll('#mp-grid .photo-tile-wrap').length === 1`, 'the sheet');
  assert.equal(await b.count('#mp-grid .photo-order'), 0);
});

test('Continue with Google: a new account goes to the age and Terms page, then into the journal; closing Google\'s window says so calmly', { skip }, async () => {
  await resetDemo();
  await b.goto(`${server.base}/login.html?demo=out`);
  await b.waitFor(`document.querySelector('[data-social-provider="google"]') && !document.querySelector('[data-social-provider="google"]').hidden`, 'the Google button');
  assert.equal(await b.eval(`!!document.querySelector('[data-social-provider="apple"]')`), false, 'no Apple button until it is set up');
  await b.click('[data-social-provider="google"]');
  // the demo's Google answers at once: back on the sign-in page with a code, then the page that asks for the age and the Terms
  await b.waitFor(`/agree\\.html/.test(location.pathname)`, 'the age and Terms page');
  assert.equal(await b.eval(`localStorage.getItem('atewithme:oauth-return')`), null, 'the waiting record is used up');
  assert.equal(await b.eval(`Object.keys(localStorage).filter((k) => k.startsWith('atewithme-oauth')).length`), 0, 'the second client kept nothing');
  await b.click('#agree-btn');
  assert.match(await b.text('#agree-status'), /tick both boxes/i, 'nothing is agreed to by default');
  await b.click('#legal-age');
  await b.click('#legal-terms');
  await b.click('#agree-btn');
  await b.waitFor(`/entries\\.html/.test(location.pathname)`, 'the journal');
  // closing Google's window
  await b.goto(`${server.base}/login.html?demo=oauth-denied`);
  await b.goto(`${server.base}/login.html?demo=out`);
  await b.waitFor(`document.querySelector('[data-social-provider="google"]') && !document.querySelector('[data-social-provider="google"]').hidden`, 'the Google button');
  await b.click('[data-social-provider="google"]');
  await b.waitFor(`/cancelled/.test(document.getElementById('login-status').innerText)`, 'the calm message');
  assert.equal(await b.eval(`document.getElementById('login-status').classList.contains('error')`), false, 'not shown as an error');
  assert.equal(await b.eval(`location.search`), '', 'the code is gone from the address');
  assert.equal(await b.eval(`document.querySelector('[data-social-provider="google"]').disabled`), false, 'the button works again');
  await b.goto(`${server.base}/login.html?demo=in`);
  noErrors();
});

test('sign-in with an authenticator app set up asks for the code after the password, and only a right code lets the person in', { skip }, async () => {
  await resetDemo();
  await b.goto(`${server.base}/login.html?demo=mfa`);
  await b.waitFor(`document.querySelector('#login-email')`, 'the sign-in page');
  await b.type('#login-email', 'admin@example.com');
  await b.type('#login-password', 'a-long-enough-pass-1');
  await b.click('#login-btn');
  await b.waitFor(`document.querySelector('#second-factor-code')`, 'the code box');
  assert.equal(await b.eval(`getComputedStyle(document.querySelector('#password-wrap')).display`), 'none', 'the password fields are put away');
  assert.match(await b.url(), /login\.html/, 'not let in yet');
  await b.type('#second-factor-code', '000000');
  await b.click('#second-factor-verify');
  await b.waitFor(`/didn't work/.test(document.querySelector('.upload-status.error') ? document.querySelector('.upload-status.error').innerText : '')`, 'the refusal');
  assert.match(await b.url(), /login\.html/, 'a wrong code does not let anyone in');
  await b.type('#second-factor-code', '123 456');
  await b.click('#second-factor-verify');
  await b.waitFor(`/entries\\.html/.test(location.pathname)`, 'to be let in after a right code');
  noErrors();
});

test('the admin screens ask for the code when the second step is required and only the password was given', { skip }, async () => {
  await resetDemo();
  await b.goto(`${server.base}/insights.html?demo=mfa-in`);
  await b.waitFor(`getComputedStyle(document.querySelector('#admin-code-step')).display === 'block'`, 'the code box on Insights');
  assert.notEqual(await b.eval(`getComputedStyle(document.querySelector('#insights-denied')).display`), 'block', 'not told it is not their page');
  assert.notEqual(await b.eval(`getComputedStyle(document.querySelector('#insights-body')).display`), 'block', 'no numbers before the code');
  await b.type('#second-factor-code', '123456');
  await b.click('#second-factor-verify');
  await b.waitFor(`getComputedStyle(document.querySelector('#insights-body')).display === 'block'`, 'the numbers after the code');
  await b.waitFor(`/^On\\./.test(document.querySelector('#admin-2fa-sub').innerText)`, 'the card saying it is on');
  // the Rate limits page asks the same way
  await b.goto(`${server.base}/limits.html?demo=mfa-in`);
  await b.waitFor(`getComputedStyle(document.querySelector('#admin-code-step')).display === 'block'`, 'the code box on Rate limits');
  noErrors();
});

test('an admin can set up an authenticator app, switch the requirement on, and switch it off again', { skip }, async () => {
  await resetDemo();
  await goAdmin('insights.html');
  await b.waitFor(`document.querySelector('#admin-2fa-setup')`, 'the set-up button');
  assert.match(await b.text('#admin-2fa-sub'), /password is all that stands/);
  await b.click('#admin-2fa-setup');
  await b.waitFor(`document.querySelector('.admin-2fa-qr') && document.querySelector('#admin-2fa-secret')`, 'the picture and the key');
  assert.equal(await b.text('#admin-2fa-secret'), 'DEMOSECRET234567');
  await b.type('#admin-2fa-code', '111111');
  await b.click('#admin-2fa-confirm');
  await b.waitFor(`/didn't work/.test(document.querySelector('#admin-2fa-status').innerText)`, 'a wrong first code to be refused');
  await b.type('#admin-2fa-code', '123456');
  await b.click('#admin-2fa-confirm');
  await b.waitFor(`document.querySelector('#admin-2fa-on')`, 'the require button after a right code');
  await b.click('#admin-2fa-on');
  await b.waitFor(`document.querySelector('#admin-2fa-off') && /^On\\./.test(document.querySelector('#admin-2fa-sub').innerText)`, 'the requirement to be on');
  await b.click('#admin-2fa-off');
  await b.waitFor(`document.querySelector('#admin-2fa-on')`, 'the requirement to be off again');
  noErrors();
});

test('cancelling a half-done setup leaves no unfinished authenticator behind', { skip }, async () => {
  await resetDemo();
  await goAdmin('insights.html');
  await b.click('#admin-2fa-setup');
  await b.waitFor(`document.querySelector('#admin-2fa-cancel')`, 'the cancel link');
  await b.click('#admin-2fa-cancel');
  await b.waitFor(`document.querySelector('#admin-2fa-setup')`, 'back to the start');
  assert.equal(await b.eval(`JSON.parse(sessionStorage.getItem('__atewithme_demo_mfa')).factors.length`), 0);
});

test('Insights shows a warning line only when the AI model is gone', { skip }, async () => {
  await resetDemo();
  await goAdmin('insights.html');
  await b.waitFor(`getComputedStyle(document.querySelector('#insights-body')).display === 'block'`, 'Insights');
  assert.equal(await b.eval(`document.querySelector('#ai-model-status').hidden`), true, 'no line while the model is fine');
  await b.goto(`${server.base}/insights.html?demo=ai-model-gone`);
  await b.waitFor(`document.querySelector('#ai-model-status') && !document.querySelector('#ai-model-status').hidden`, 'the warning');
  assert.match(await b.text('#ai-model-status'), /problem with its model.*GEMINI_MODEL/);
  await goAdmin('insights.html');                                     // ?demo=admin puts everything back
  await b.waitFor(`getComputedStyle(document.querySelector('#insights-body')).display === 'block'`, 'Insights again');
  assert.equal(await b.eval(`document.querySelector('#ai-model-status').hidden`), true);
  noErrors();
});

test('an admin account gets the admin pages only: no journal, no "New entry", no explore menu (migration 055)', { skip }, async () => {
  await resetDemo();
  // asking for the journal lands on Insights
  await goAdmin('entries.html');
  await b.waitFor(`/insights\\.html/.test(location.pathname)`, 'to be sent from the journal to Insights');
  await b.waitFor(`getComputedStyle(document.querySelector('#insights-body')).display === 'block'`, 'the numbers');
  // so does a page for making an entry, a photo page and the notifications page
  for (const page of ['entry.html', 'photo-finds.html', 'notifications.html', 'trips.html']) {
    await b.goto(`${server.base}/${page}`);
    await b.waitFor(`/insights\\.html/.test(location.pathname)`, `${page} to send the admin account to Insights`);
  }
  // the header and the phone tab bar hold only admin things
  assert.equal(await b.eval(`[...document.querySelectorAll('#site-header a')].map((a) => a.getAttribute('href')).filter((h) => /entr|stats|notif/.test(h)).length`), 0, 'no journal links in the header');
  assert.equal(await b.eval(`document.querySelectorAll('.nav-new, #nav-bell, .nav-search, #explore-btn, #explore-pop').length`), 0, 'no New entry, bell, search or explore menu');
  assert.deepEqual(await b.eval(`[...document.querySelectorAll('#tab-bar a')].map((a) => a.getAttribute('href'))`), ['insights.html', 'profile.html']);
  // its own profile still opens, and an ordinary person is untouched
  await b.goto(`${server.base}/profile.html`);
  await b.waitFor(`document.querySelector('#nav-sign-out') && /profile\\.html/.test(location.pathname)`, 'the admin profile page to stay open');
  await go('entries.html');
  await b.waitFor(`document.querySelectorAll('#entries-list .entry-card').length === 20`, 'an ordinary person still gets the journal');
  assert.ok(await b.eval(`!!document.querySelector('.nav-new')`), 'and the New entry button');
  noErrors();
});
