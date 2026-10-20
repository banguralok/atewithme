// When the entry page cannot show a photo (audit item 1.5).
//
// Before: a photo whose file is gone (or whose link could not be made) was drawn as <img src="">, an empty box with
// no word about it. Now the place where the photo would be says so in plain words and offers "Try again".
//
// A photo's place on the page is a "slot": an element with data-photo-slot ("hero" or "gallery"), data-photo-path
// (the file) and data-photo-state:
//   photo          the picture, drawn as <img data-photo-img>
//   photo-retried  the picture after a "Try again" gave a new link
//   down           no link could be made, or the picture would not load: "can't be shown right now" + Try again
//   busy           asking again
//   still          asked again and it still does not work: say so, Try again stays
//   missing        the service says the file is not there (or the photo has no file): "no longer available"
// Nothing here ever asks again by itself: a photo that failed is asked for again only when the person presses the
// button, so a dead link can never turn into a loop of requests.
//
// entry-view.js draws each slot as a bare skeleton (the <img> when there is a link); attach() then fills in the
// notice for the slots that start without one, and listens for pictures that fail to load and for "Try again".
const AteWithMePhotoFallback = (() => {
  const TEXT = {
    down: "This photo can't be shown right now.",
    still: "Still can't load this photo. Check your connection, then try again.",
    missing: 'This photo is no longer available.',
    busy: 'Trying…',
  };
  const BADGE = {
    down: 'Photo unavailable',
    still: 'Still unavailable',
    missing: 'Photo no longer available',
    busy: 'Trying…',
  };
  const RETRY = 'Try again';

  // The state a slot moves to. Pure, so the rules can be tested without a page.
  function nextState(state, event) {
    if (state === 'missing') return 'missing';                    // nothing can change a file that is not there
    if (event === 'failed') {
      if (state === 'photo') return 'down';
      if (state === 'photo-retried') return 'still';              // a link we just made did not work either
      return state;
    }
    if (event === 'retry') return state === 'down' || state === 'still' ? 'busy' : state;
    if (state !== 'busy') return state;
    if (event === 'link') return 'photo-retried';
    if (event === 'gone') return 'missing';
    if (event === 'unreachable') return 'still';
    return state;
  }

  function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text) n.textContent = text;
    return n;
  }

  function icon() {
    const span = node('span', 'photo-missing-icon');
    span.setAttribute('aria-hidden', 'true');
    span.setAttribute('data-icon', 'camera');
    return span;
  }

  function retryButton(className) {
    const button = node('button', className, RETRY);
    button.type = 'button';
    button.setAttribute('data-photo-retry', '');
    return button;
  }

  // What stands where the photo would be, for a state that cannot show it.
  function buildNotice(kind, state) {
    let root;
    if (kind === 'hero') {
      // Two pills in the hero's badge row (the words, then the button), grouped so they stay together.
      root = node('span', 'story-badge-group');
      const words = node('span', 'story-badge story-badge-photo');
      const status = node('span', '', BADGE[state]);
      status.setAttribute('role', 'status');
      words.append(icon(), status);
      root.append(words);
      if (state !== 'missing') root.append(retryButton('story-badge story-badge-btn'));
    } else {
      root = node('div', 'story-photo-missing');
      const words = node('p', '', TEXT[state]);
      words.setAttribute('role', 'status');
      root.append(icon(), words);
      if (state !== 'missing') root.append(retryButton('toggle-link'));
    }
    root.setAttribute('data-photo-notice', state);
    if (state === 'busy') root.querySelector('[data-photo-retry]').setAttribute('aria-disabled', 'true');
    if (typeof AteWithMeIcons !== 'undefined') AteWithMeIcons.hydrate(root);
    return root;
  }

  // Change the notice that is already there instead of replacing it, so the status line keeps announcing the
  // change and the button a keyboard user just pressed is still the one they are on.
  function updateNotice(notice, kind, state) {
    notice.setAttribute('data-photo-notice', state);
    notice.querySelector('[role="status"]').textContent = (kind === 'hero' ? BADGE : TEXT)[state];
    const button = notice.querySelector('[data-photo-retry]');
    if (!button) return;
    if (state === 'missing') button.remove();                           // nothing to press for a file that is not there
    else button.setAttribute('aria-disabled', state === 'busy' ? 'true' : 'false');
  }

  // Put the "can't be shown" notice in the slot (and the dish-coloured block where the hero picture was).
  function showUnavailable(slot, state) {
    const kind = slot.getAttribute('data-photo-slot');
    const existing = slot.querySelector('[data-photo-notice]');
    if (kind === 'hero') {
      const media = slot.querySelector('.story-hero-photo, .story-hero-placeholder');
      if (media && media.tagName === 'IMG') {
        const block = node('div', 'story-hero-placeholder');
        block.style.setProperty('--h', slot.getAttribute('data-photo-hue') || '0');
        media.replaceWith(block);
      }
      if (existing) updateNotice(existing, kind, state);
      else {
        const badges = slot.querySelector('.story-badges');
        if (badges) { const fresh = buildNotice(kind, state); badges.prepend(fresh); takeFocus(slot, fresh); }
      }
    } else if (existing) {
      updateNotice(existing, kind, state);
    } else {
      const picture = slot.querySelector('img[data-photo-img]');
      const fresh = buildNotice(kind, state);
      if (picture) picture.replaceWith(fresh); else slot.prepend(fresh);
      takeFocus(slot, fresh);
    }
    slot.setAttribute('data-photo-state', state);
  }

  // A press can end in a new link whose picture then fails to load: the notice that was being pressed is gone by
  // then, so the new one takes over the keyboard focus (only when the person was on the old one).
  function takeFocus(slot, notice) {
    if (!slot.hasAttribute('data-photo-refocus')) return;
    slot.removeAttribute('data-photo-refocus');
    const button = notice.querySelector('[data-photo-retry]');
    if (button && typeof button.focus === 'function') button.focus();
  }

  // Draw the picture again from a new link.
  function showPhoto(slot, url) {
    const kind = slot.getAttribute('data-photo-slot');
    const img = node('img', kind === 'hero' ? 'story-hero-photo' : '');
    img.alt = '';
    img.setAttribute('data-photo-img', '');
    img.addEventListener('load', () => slot.removeAttribute('data-photo-refocus'));
    img.src = url;
    if (kind === 'hero') {
      const media = slot.querySelector('.story-hero-photo, .story-hero-placeholder');
      if (media) media.replaceWith(img); else slot.prepend(img);
      const notice = slot.querySelector('[data-photo-notice]');
      if (notice) notice.remove();
    } else {
      const old = slot.querySelector('img[data-photo-img], [data-photo-notice]');
      if (old) old.replaceWith(img); else slot.prepend(img);
    }
    slot.setAttribute('data-photo-state', nextState('busy', 'link'));
  }

  // root: the element holding the slots. options.refresh(path) -> { url } | { reason: 'missing' | 'unavailable' }
  function attach(root, options) {
    const refresh = options && options.refresh;
    const slotOf = (n) => (n && typeof n.closest === 'function' ? n.closest('[data-photo-slot]') : null);

    function failed(img) {
      const slot = slotOf(img);
      if (!slot) return;
      showUnavailable(slot, nextState(slot.getAttribute('data-photo-state') || 'photo', 'failed'));
    }

    // A picture that fails to load: errors do not bubble, so listen while they travel down.
    root.addEventListener('error', (e) => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.hasAttribute('data-photo-img')) failed(t);
    }, true);

    root.addEventListener('click', async (e) => {
      const button = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-photo-retry]') : null;
      const slot = slotOf(button);
      if (!button || !slot) return;
      const state = slot.getAttribute('data-photo-state');
      if (state !== 'down' && state !== 'still') return;           // a second press while asking does nothing
      const onIt = typeof document !== 'undefined' && document.activeElement && typeof slot.contains === 'function' && slot.contains(document.activeElement);
      if (onIt) slot.setAttribute('data-photo-refocus', '');
      showUnavailable(slot, nextState(state, 'retry'));
      let result;
      try {
        result = typeof refresh === 'function' ? await refresh(slot.getAttribute('data-photo-path')) : null;
      } catch (err) {
        result = null;
      }
      if (result && result.url) showPhoto(slot, result.url);
      else showUnavailable(slot, nextState('busy', result && result.reason === 'missing' ? 'gone' : 'unreachable'));
    });

    // Slots that start without a picture get their notice now.
    root.querySelectorAll('[data-photo-slot][data-photo-state="down"], [data-photo-slot][data-photo-state="missing"]').forEach((slot) => {
      showUnavailable(slot, slot.getAttribute('data-photo-state'));
    });
    // Pictures that had already failed before this ran.
    root.querySelectorAll('img[data-photo-img]').forEach((img) => {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) failed(img);
    });
  }

  return { TEXT, BADGE, RETRY, nextState, buildNotice, attach };
})();
