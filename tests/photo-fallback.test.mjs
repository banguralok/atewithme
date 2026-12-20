// A photo that cannot be shown (audit item 1.5). Before, its place on the entry page was an empty box
// (<img src="">). Now it says so in plain words and offers "Try again", and nothing ever asks again by itself.
// The markup the page draws, the states and the retry, the answer storage gives for one photo's link, and the
// other screens (a photo with no link looks like no photo there) are pinned here.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { makeDom } from './helpers/mini-dom.mjs';
import { loadStorage, ME, plain } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function loadFallback(dom) {
  const ctx = vm.createContext({ document: dom.document });
  vm.runInContext(`${read('js/photo-fallback.js')}\nthis.F = AteWithMePhotoFallback;`, ctx);
  return ctx.F;
}

// ---------- the rules ----------
test('a photo slot moves between states by fixed rules', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const table = {
    failed: { photo: 'down', 'photo-retried': 'still', down: 'down', still: 'still', busy: 'busy', missing: 'missing' },
    retry: { photo: 'photo', 'photo-retried': 'photo-retried', down: 'busy', still: 'busy', busy: 'busy', missing: 'missing' },
    link: { busy: 'photo-retried', down: 'down', still: 'still', photo: 'photo', missing: 'missing' },
    gone: { busy: 'missing', down: 'down', still: 'still', photo: 'photo', missing: 'missing' },
    unreachable: { busy: 'still', down: 'down', still: 'still', photo: 'photo', missing: 'missing' },
  };
  for (const [event, row] of Object.entries(table)) {
    for (const [from, to] of Object.entries(row)) assert.equal(F.nextState(from, event), to, `${from} + ${event}`);
  }
  assert.equal(F.nextState('missing', 'link'), 'missing', 'a file that is not there stays not there');
});

test('the words are plain, and only a state worth another try offers a button', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  assert.match(F.TEXT.down, /can't be shown right now/);
  assert.match(F.TEXT.missing, /no longer available/);
  assert.match(F.TEXT.still, /Still can't load/);
  assert.equal(F.RETRY, 'Try again');
  for (const kind of ['hero', 'gallery']) {
    for (const [state, button] of [['down', true], ['still', true], ['busy', true], ['missing', false]]) {
      const notice = F.buildNotice(kind, state);
      assert.equal(notice.querySelectorAll('[data-photo-retry]').length, button ? 1 : 0, `${kind} ${state}`);
      assert.equal(notice.getAttribute('data-photo-notice'), state);
    }
    assert.equal(F.buildNotice(kind, 'busy').querySelector('[data-photo-retry]').getAttribute('aria-disabled'), 'true', 'asking: the button says it is busy');
  }
});

// ---------- the slots ----------
function heroSlot(dom, state) {
  const { el } = dom;
  const media = state === 'photo'
    ? el('img', { class: 'story-hero-photo', src: 'https://files.example/a.jpg', 'data-photo-img': '' })
    : el('div', { class: 'story-hero-placeholder' });
  const badges = el('div', { class: 'story-badges' }, [el('span', { class: 'story-badge' })]);
  const slot = el('div', { class: 'story-hero', 'data-photo-slot': 'hero', 'data-photo-path': 'u/e/a.jpg', 'data-photo-hue': '26', 'data-photo-state': state },
    [media, el('div', { class: 'story-hero-overlay' }, [badges])]);
  return { slot, badges, root: el('div', {}, [slot]) };
}

function gallerySlot(dom, state, caption) {
  const { el } = dom;
  const kids = state === 'photo' ? [el('img', { src: 'https://files.example/b.jpg', alt: '', 'data-photo-img': '' })] : [];
  if (caption) kids.push(el('p', { class: 'story-photo-caption' }));
  const slot = el('div', { class: 'story-gallery-item', 'data-photo-slot': 'gallery', 'data-photo-path': 'u/e/b.jpg', 'data-photo-state': state }, kids);
  return { slot, root: el('div', {}, [slot]) };
}

const retryButton = (slot) => slot.querySelector('[data-photo-retry]');
const said = (slot) => (slot.querySelector('[data-photo-notice]') || { textContent: '' }).textContent;

test('a hero with no link says so beside its badges, with a button, and draws no picture', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const { slot, badges, root } = heroSlot(dom, 'down');
  F.attach(root, { refresh: async () => ({}) });
  assert.equal(slot.querySelector('img'), null);
  assert.match(said(slot), /Photo unavailable/);
  assert.ok(retryButton(slot));
  assert.ok(badges.querySelector('[data-photo-notice]'), 'inside the badge row, where the overlay cannot cover it');
  assert.equal(badges.kids[0].getAttribute('data-photo-notice'), 'down', 'first in the row');
  assert.ok(slot.querySelector('.story-hero-placeholder'), 'the dish-coloured block stays');
});

test('a hero or gallery photo with no file at all says "no longer available" and offers nothing to press', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const h = heroSlot(dom, 'missing');
  const g = gallerySlot(dom, 'missing');
  F.attach(h.root, { refresh: async () => assert.fail('nothing to ask for') });
  F.attach(g.root, { refresh: async () => assert.fail('nothing to ask for') });
  assert.match(said(h.slot), /no longer available/);
  assert.match(said(g.slot), /no longer available/);
  assert.equal(retryButton(h.slot), null);
  assert.equal(retryButton(g.slot), null);
});

test('a gallery photo with no link gets a tile before its caption', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const { slot, root } = gallerySlot(dom, 'down', true);
  F.attach(root, { refresh: async () => ({}) });
  assert.match(said(slot), /can't be shown right now/);
  assert.equal(slot.kids[0].className, 'story-photo-missing');
  assert.equal(slot.kids[1].className, 'story-photo-caption', 'the caption stays under it');
});

test('Try again with a new link draws the picture and removes the notice (hero and gallery)', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const asked = [];
  const refresh = async (path) => { asked.push(path); return { url: 'https://files.example/new.jpg' }; };
  const h = heroSlot(dom, 'down');
  const g = gallerySlot(dom, 'down', true);
  F.attach(h.root, { refresh });
  F.attach(g.root, { refresh });
  await dom.fire(h.root, 'click', retryButton(h.slot));
  await dom.fire(g.root, 'click', retryButton(g.slot));
  assert.deepEqual(asked, ['u/e/a.jpg', 'u/e/b.jpg'], 'each asked for its own file, once');
  const heroImg = h.slot.querySelector('img');
  assert.equal(heroImg.src, 'https://files.example/new.jpg');
  assert.equal(heroImg.className, 'story-hero-photo');
  assert.equal(h.slot.querySelector('[data-photo-notice]'), null);
  assert.equal(h.slot.querySelector('.story-hero-placeholder'), null);
  assert.equal(h.slot.getAttribute('data-photo-state'), 'photo-retried');
  assert.equal(g.slot.querySelector('img').src, 'https://files.example/new.jpg');
  assert.equal(g.slot.kids[0].tagName, 'IMG', 'before the caption again');
  assert.equal(g.slot.kids[1].className, 'story-photo-caption');
});

test('Try again that finds the file is gone says so for good', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  let asked = 0;
  const { slot, root } = gallerySlot(dom, 'down');
  F.attach(root, { refresh: async () => { asked += 1; return { reason: 'missing' }; } });
  await dom.fire(root, 'click', retryButton(slot));
  assert.match(said(slot), /no longer available/);
  assert.equal(retryButton(slot), null);
  assert.equal(slot.getAttribute('data-photo-state'), 'missing');
  assert.equal(asked, 1);
});

test('Try again that cannot reach the service says so and can be pressed again', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const answers = [{ reason: 'unavailable' }, { reason: 'unavailable' }, { url: 'https://files.example/ok.jpg' }];
  let asked = 0;
  const { slot, root } = gallerySlot(dom, 'down');
  F.attach(root, { refresh: async () => answers[asked++] });
  await dom.fire(root, 'click', retryButton(slot));
  assert.match(said(slot), /Still can't load/);
  assert.ok(retryButton(slot));
  await dom.fire(root, 'click', retryButton(slot));
  assert.match(said(slot), /Still can't load/);
  await dom.fire(root, 'click', retryButton(slot));
  assert.equal(slot.querySelector('img').src, 'https://files.example/ok.jpg');
  assert.equal(asked, 3, 'one request per press, never more');
});

test('the status line and the button are kept, not replaced, as the state changes', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const answers = [{ reason: 'unavailable' }, { reason: 'missing' }];
  let asked = 0;
  for (const make of [() => gallerySlot(dom, 'down'), () => heroSlot(dom, 'down')]) {
    const { slot, root } = make();
    asked = 0;
    F.attach(root, { refresh: async () => answers[asked++] });
    const status = slot.querySelector('[role="status"]');
    const button = retryButton(slot);
    await dom.fire(root, 'click', button);                       // can't reach: still
    assert.equal(slot.querySelector('[role="status"]'), status, 'the same status line, so a screen reader hears the change');
    assert.equal(retryButton(slot), button, 'the same button, so focus is not lost');
    assert.equal(button.getAttribute('aria-disabled'), 'false', 'ready to be pressed again');
    assert.match(status.textContent, /Still/);
    await dom.fire(root, 'click', button);                       // the file is gone: nothing left to press
    assert.equal(slot.querySelector('[role="status"]'), status);
    assert.match(status.textContent, /no longer available/);
    assert.equal(retryButton(slot), null);
  }
});

test('a press that ends in a picture that will not load leaves the keyboard focus on the new button', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const { slot, root } = gallerySlot(dom, 'down');
  F.attach(root, { refresh: async () => ({ url: 'https://files.example/broken.jpg' }) });
  const button = retryButton(slot);
  button.focus();
  await dom.fire(root, 'click', button);                        // a link came back: the picture is drawn
  assert.equal(slot.getAttribute('data-photo-state'), 'photo-retried');
  await dom.fire(root, 'error', slot.querySelector('img'));      // ...and it will not load
  const fresh = retryButton(slot);
  assert.ok(fresh && fresh !== button);
  assert.equal(dom.document.activeElement, fresh, 'the person is still on a Try again button');
  assert.equal(slot.hasAttribute('data-photo-refocus'), false);
  // someone who was not on the button (mouse, touch) is not pulled onto it
  const other = gallerySlot(dom, 'down');
  dom.document.activeElement = null;
  F.attach(other.root, { refresh: async () => ({ url: 'https://files.example/broken.jpg' }) });
  await dom.fire(other.root, 'click', retryButton(other.slot));
  await dom.fire(other.root, 'error', other.slot.querySelector('img'));
  assert.equal(dom.document.activeElement, null);
});

test('a service that throws is treated as unreachable, not as a crash', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const { slot, root } = gallerySlot(dom, 'down');
  F.attach(root, { refresh: async () => { throw new Error('boom'); } });
  await dom.fire(root, 'click', retryButton(slot));
  assert.match(said(slot), /Still can't load/);
  assert.ok(retryButton(slot));
});

test('pressing twice while it is asking asks once', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  let asked = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { slot, root } = gallerySlot(dom, 'down');
  F.attach(root, { refresh: () => { asked += 1; return gate; } });
  const button = retryButton(slot);
  const first = dom.fire(root, 'click', button);
  assert.match(said(slot), /Trying/);
  assert.equal(retryButton(slot), button, 'the same button stays (a keyboard user is still on it)');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  await dom.fire(root, 'click', button);          // pressed again while asking
  release({ url: 'https://files.example/late.jpg' });
  await first;
  assert.equal(asked, 1);
  assert.equal(slot.querySelector('img').src, 'https://files.example/late.jpg');
});

test('a picture that fails to load is replaced by the notice; one that fails again after Try again stops there', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  let asked = 0;
  const h = heroSlot(dom, 'photo');
  F.attach(h.root, { refresh: async () => { asked += 1; return { url: 'https://files.example/again.jpg' }; } });
  await dom.fire(h.root, 'error', h.slot.querySelector('img'));
  assert.equal(h.slot.getAttribute('data-photo-state'), 'down');
  assert.match(said(h.slot), /Photo unavailable/);
  const block = h.slot.querySelector('.story-hero-placeholder');
  assert.ok(block && block.style.props['--h'] === '26', 'the dish-coloured block comes back with its own colour');
  await dom.fire(h.root, 'click', retryButton(h.slot));
  assert.equal(asked, 1);
  assert.equal(h.slot.getAttribute('data-photo-state'), 'photo-retried');
  await dom.fire(h.root, 'error', h.slot.querySelector('img'));      // the new link does not load either
  assert.equal(h.slot.getAttribute('data-photo-state'), 'still');
  assert.match(said(h.slot), /Still unavailable/);
  assert.equal(asked, 1, 'a failed picture is never asked for again by itself');
  await dom.fire(h.root, 'error', h.slot.querySelector('.story-badges'));   // an error from something else: ignored
  assert.equal(h.slot.getAttribute('data-photo-state'), 'still');
});

test('a load error from an image that is not a slot photo is left alone', async () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const { el } = dom;
  const avatar = el('img', { src: 'https://files.example/avatar.png' });
  const g = gallerySlot(dom, 'photo');
  g.slot.append(avatar);                 // inside a slot, but not the slot's own photo
  F.attach(g.root, { refresh: async () => ({}) });
  await dom.fire(g.root, 'error', avatar);
  assert.equal(g.slot.getAttribute('data-photo-state'), 'photo');
  assert.ok(g.slot.querySelector('img'));
});

test('a picture that had already failed before the page was wired is caught', () => {
  const dom = makeDom();
  const F = loadFallback(dom);
  const g = gallerySlot(dom, 'photo');
  const img = g.slot.querySelector('img');
  img.complete = true;
  img.naturalWidth = 0;
  F.attach(g.root, { refresh: async () => ({}) });
  assert.equal(g.slot.getAttribute('data-photo-state'), 'down');
  const fine = gallerySlot(dom, 'photo');
  fine.slot.querySelector('img').complete = true;
  fine.slot.querySelector('img').naturalWidth = 800;
  F.attach(fine.root, { refresh: async () => ({}) });
  assert.equal(fine.slot.getAttribute('data-photo-state'), 'photo', 'a good picture is left as it is');
});

test('the module builds its pieces with DOM calls, never from text a person or the database wrote', () => {
  const text = read('js/photo-fallback.js');
  assert.doesNotMatch(text, /innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/);
  assert.match(text, /textContent/);
  assert.doesNotMatch(text, /setTimeout|setInterval/, 'nothing here asks again on a timer');
});

// ---------- the entry page draws the slots ----------
function loadEntryPage() {
  const ctx = vm.createContext({ document: { addEventListener() {} }, window: { addEventListener() {}, location: { search: '' } }, console, URLSearchParams });
  for (const f of ['js/escape.js', 'js/icons.js', 'js/labels.js', 'js/entry-view.js']) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}
const baseEntry = (photos, extra = {}) => ({ id: 'e1', ownerId: 'o1', food: 'Dosa', photos, videos: [], ...extra });
const pageCtx = { isOwner: true, directory: [], connections: [], shareUserIds: new Set(), ownerName: null, invites: [] };

test('a photo with a link is drawn as before, plus markers the fallback uses', () => {
  const ctx = loadEntryPage();
  const html = ctx.buildStoryHtml(baseEntry([{ path: 'u/e/1.jpg', url: 'https://files.example/1.jpg' }, { path: 'u/e/2.jpg', url: 'https://files.example/2.jpg', caption: 'Second' }]), pageCtx);
  assert.match(html, /<img class="story-hero-photo" src="https:\/\/files\.example\/1\.jpg" alt="" data-photo-img>/);
  assert.match(html, /<div class="story-gallery-item" data-photo-slot="gallery" data-photo-path="u\/e\/2\.jpg" data-photo-state="photo">\s*<img src="https:\/\/files\.example\/2\.jpg" alt="" data-photo-img>/);
  assert.match(html, /data-photo-slot="hero" data-photo-path="u\/e\/1\.jpg" data-photo-hue="\d+" data-photo-state="photo"/);
  assert.doesNotMatch(html, /story-hero-placeholder/);
  assert.doesNotMatch(html, /No Photo/);
});

test('a photo with no link is never drawn as an empty picture; its slot is marked for the notice', () => {
  const ctx = loadEntryPage();
  const html = ctx.buildStoryHtml(baseEntry([{ path: 'u/e/1.jpg', url: null }, { path: 'u/e/2.jpg', url: null, caption: 'Second' }, { path: 'u/e/3.jpg', url: 'https://files.example/3.jpg' }]), pageCtx);
  assert.doesNotMatch(html, /<img[^>]*src=""/, 'no empty picture anywhere');
  assert.doesNotMatch(html, /src="null"|src="undefined"/);
  assert.match(html, /data-photo-slot="hero" data-photo-path="u\/e\/1\.jpg"[^>]*data-photo-state="down"/);
  assert.match(html, /<div class="story-hero-placeholder" style="--h: \d+"><\/div>/, 'the dish-coloured block stands in');
  assert.match(html, /data-photo-path="u\/e\/2\.jpg" data-photo-state="down">\s*<p class="story-photo-caption">Second<\/p>/);
  assert.doesNotMatch(html, /No Photo/, 'it has a photo, so it is not the "no photo" look');
  assert.equal([...html.matchAll(/data-photo-img/g)].length, 1, 'only the good photo is a picture');
});

test('a photo with no file path is marked missing, and a path from the database is escaped', () => {
  const ctx = loadEntryPage();
  const html = ctx.buildStoryHtml(baseEntry([{ path: '"><img src=x onerror=alert(1)>', url: null }, { url: null }]), pageCtx);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /data-photo-path="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(html, /data-photo-slot="gallery" data-photo-path="" data-photo-state="missing"/);
});

test('an entry with no photos still shows "No Photo" and has no photo slot', () => {
  const ctx = loadEntryPage();
  const html = ctx.buildStoryHtml(baseEntry([]), pageCtx);
  assert.match(html, /No Photo/);
  assert.doesNotMatch(html, /data-photo-slot/);
});

test('a video or recipe file with no link is named, not offered as a download that goes nowhere', () => {
  const ctx = loadEntryPage();
  const html = ctx.buildStoryHtml(baseEntry([], {
    videos: [{ kind: 'file', name: 'clip.mp4', type: 'video/mp4', url: null }, { kind: 'file', name: 'ok.mp4', type: 'video/mp4', url: 'https://files.example/ok.mp4' }],
    ingredientsFile: { name: 'recipe.pdf', type: 'application/pdf', url: null },
  }), pageCtx);
  assert.match(html, /clip\.mp4 <em>\(this file can't be opened right now\)<\/em>/);
  assert.match(html, /recipe\.pdf <em>\(this file can't be opened right now\)<\/em>/);
  assert.doesNotMatch(html, /href=""/);
  assert.match(html, /<a href="https:\/\/files\.example\/ok\.mp4" download="ok\.mp4">/, 'a file that has a link is unchanged');
});

test('the entry page wires the fallback after drawing, and loads the module first', () => {
  const view = read('js/entry-view.js');
  assert.match(view, /container\.innerHTML = buildStoryHtml\([^)]*\);[\s\S]{0,400}AteWithMePhotoFallback\.attach\(container, \{ refresh: \(path\) => AteWithMeStorage\.refreshPhotoLink\(path\) \}\)/);
  const page = read('entry-view.html');
  assert.ok(page.indexOf('js/photo-fallback.js') > 0 && page.indexOf('js/photo-fallback.js') < page.indexOf('js/entry-view.js'));
});

// ---------- asking storage again for one photo's link ----------
function storageWith(answers) {
  const calls = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    storage: { from: () => ({ createSignedUrl: async (path) => { calls.push(path); return answers[Math.min(calls.length - 1, answers.length - 1)]; } }) },
  };
  const { api } = loadStorage(client, { setTimeout: (fn) => { fn(); return 0; } });
  return { api, calls };
}

test('refreshPhotoLink returns the new link, or says why there is none', async () => {
  let s = storageWith([{ data: { signedUrl: 'https://files.example/new' }, error: null }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { url: 'https://files.example/new' });
  assert.deepEqual(s.calls, ['u/e/1.jpg']);

  for (const error of [
    { message: 'Object not found', statusCode: '404' },
    { message: 'Object not found', status: 400 },
    { message: 'Bad Request', statusCode: '404' },
    { message: 'Either the object does not exist or you do not have access to it', statusCode: '400' },
  ]) {
    s = storageWith([{ data: null, error }]);
    assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { reason: 'missing' }, JSON.stringify(error));
    assert.equal(s.calls.length, 1, 'a file that is not there is not asked for again');
  }
  s = storageWith([{ data: null, error: { message: 'x' } }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('')), { reason: 'missing' });
  assert.deepEqual(plain(await s.api.refreshPhotoLink(null)), { reason: 'missing' });
  assert.equal(s.calls.length, 0, 'no file name, nothing to ask');
});

test('refreshPhotoLink asks again after a busy service, and calls a service that stays down unavailable', async () => {
  let s = storageWith([{ data: null, error: { message: 'Too many connections', statusCode: '429' } }, { data: { signedUrl: 'https://files.example/ok' }, error: null }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { url: 'https://files.example/ok' });
  assert.equal(s.calls.length, 2);
  s = storageWith([{ data: null, error: { message: 'fetch failed' } }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { reason: 'unavailable' });
  assert.equal(s.calls.length, 4, 'one try and three more, then it gives up (the same patience as the first load)');
  s = storageWith([{ data: null, error: { message: 'Internal error', statusCode: '500' } }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { reason: 'unavailable' });
  s = storageWith([{ data: { signedUrl: null }, error: null }]);
  assert.deepEqual(plain(await s.api.refreshPhotoLink('u/e/1.jpg')), { reason: 'unavailable' }, 'an empty answer is not a link');
});

// ---------- the other screens ----------
test('every card-sized screen draws a cover only when it has a link, otherwise it looks like no photo', () => {
  for (const file of ['entries-list.js', 'occasions.js', 'ranking.js']) {
    const text = read(`js/${file}`);
    assert.match(text, /const photoLink = photo && \(photo\.thumbUrl \|\| photo\.url\);/, file);
    assert.match(text, /photoLink\s*\n?\s*\? `<img[^`]*src="\$\{escapeHtml\(photoLink\)\}"/, file);
  }
  // the main entry card already decided by the link itself
  assert.match(read('js/entries-list.js'), /const photo = entry\.photos && entry\.photos\[0\] && \(entry\.photos\[0\]\.thumbUrl \|\| entry\.photos\[0\]\.url\);/);
  assert.match(read('js/trips.js'), /\.map\(\(e\) => e\.photos\[0\]\.thumbUrl \|\| e\.photos\[0\]\.url\)\.filter\(Boolean\)/);
  assert.match(read('js/year-review.js'), /stats\.photos\.map\(\(p\) => p\.thumbUrl \|\| p\.url\)\.filter\(Boolean\)/);
  const trip = read('js/trip-view.js');
  assert.match(trip, /if \(cover\) \{[\s\S]*?<img src="\$\{escapeHtml\(cover\)\}"/);
  assert.doesNotMatch(trip, /hasPhoto/, 'the old rule drew an empty box for a photo with no link');
  assert.match(trip, /entry-plate[^`]*No Photo/);
});

test('the ranking row shows the plain placeholder for a photo with no link, and the picture when it has one', () => {
  const dom = makeDom();
  const ctx = vm.createContext({ document: { addEventListener() {} }, window: {}, AteWithMeIcons: { svg: () => '<svg></svg>' }, console, URLSearchParams });
  vm.runInContext(read('js/escape.js'), ctx);
  vm.runInContext(read('js/ranking.js'), ctx);
  const row = (photos) => ctx.miniEntryRowHtml({ id: 'e1', food: 'Dosa', photos });
  assert.match(row([{ thumbUrl: null, url: null }]), /ranking-thumb-placeholder/);
  assert.doesNotMatch(row([{ thumbUrl: null, url: null }]), /<img/);
  assert.match(row([{ thumbUrl: null, url: 'https://files.example/full.jpg' }]), /<img class="ranking-thumb" src="https:\/\/files\.example\/full\.jpg"/);
  assert.match(row([{ thumbUrl: 'https://files.example/small.jpg', url: 'https://files.example/full.jpg' }]), /src="https:\/\/files\.example\/small\.jpg"/, 'the small copy is still preferred');
  assert.match(row([]), /ranking-thumb-placeholder/);
  assert.ok(dom);
});

test('the entry editor shows a photo whose file is gone as a tile with the remove button, not an empty picture', () => {
  const text = read('js/capture.js');
  assert.match(text, /\(p\.url \|\| p\.dataUrl\)\s*\n?\s*\? `<img src="\$\{esc\(p\.url \|\| p\.dataUrl\)\}" alt="Photo \$\{i \+ 1\}">`\s*\n?\s*: `<span class="photo-gone"/);
  assert.match(text, /photo-tile">\$\{\(p\.url \|\| p\.dataUrl\)\s*\n?\s*\? `<img src="\$\{esc\(p\.url \|\| p\.dataUrl\)\}" alt="">`\s*\n?\s*: `<span class="photo-gone">/);
  assert.match(text, /data-photo-rm="\$\{i\}"/, 'the remove button is still there');
  assert.match(text, /data-rm="\$\{i\}"/);
});

test('the styles for the notice exist', () => {
  const css = read('css/style.css');
  for (const rule of ['.story-photo-missing {', '.story-badge-group { display: contents; }', 'button.story-badge-btn', '.photo-gone {']) assert.ok(css.includes(rule), rule);
  // the hero grows to fit only in the four states that show a notice; a hero with a picture is not touched
  const grows = css.match(/\.story-hero:is\(([^)]*)\) \{ display: grid; grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.ok(grows, 'the hero grows to fit its title and badges when a notice is shown');
  assert.deepEqual([...grows[1].matchAll(/data-photo-state="([\w-]+)"/g)].map((m) => m[1]).sort(), ['busy', 'down', 'missing', 'still']);
});
