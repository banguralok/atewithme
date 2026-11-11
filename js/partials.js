// Shared chrome: the floating top bar, the phone dock, the Explore menu, the
// theme switch and the footer. Built from the visitor's real session, not from
// whether the page happens to be gated — a stranger on the landing page gets a
// brand and a way in; a signed-in person gets the app nav on every page.

// ---------- theme ----------
// The inline script in each page's <head> sets data-theme/data-pin before first
// paint. This is the live half: the two-state switch (system ↔ the opposite,
// pinned) and following the OS when it changes while nothing is pinned.
const AteWithMeTheme = (() => {
  const KEY = 'atewithme:theme';
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  const system = () => (mq && mq.matches ? 'dark' : 'light');
  function pinned() {
    try {
      const v = localStorage.getItem(KEY);
      return (v === 'light' || v === 'dark') ? v : null;
    } catch (err) { return null; }
  }
  function label() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.querySelectorAll('.theme-toggle').forEach((btn) => {
      btn.setAttribute('aria-label', `Switch to ${next} theme`);
      btn.setAttribute('title', `Switch to ${next} theme`);
    });
  }
  function apply() {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="color-scheme"]');
    const pin = pinned();
    if (pin) { root.dataset.pin = pin; if (meta) meta.content = pin; }
    else { delete root.dataset.pin; if (meta) meta.content = 'light dark'; }
    root.dataset.theme = pin || system();
    label();
  }
  function toggle() {
    try {
      if (pinned()) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, system() === 'dark' ? 'light' : 'dark');
    } catch (err) { /* private mode: the switch just doesn't persist */ }
    apply();
  }
  if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  return { apply, toggle, label };
})();

const EXPLORE_ITEMS = [
  { href: 'stats.html', icon: 'chart', title: 'Stats', sub: 'Your food story in numbers' },
  { href: 'patterns.html', icon: 'grid', title: 'Patterns', sub: 'When, what & where you eat' },
  { href: 'ranking.html', icon: 'trophy', title: 'Rankings', sub: 'Hall of fame & favourites' },
  { href: 'trips.html', icon: 'suitcase', title: 'Trips', sub: 'Meals grouped by journey' },
  { href: 'wishlist.html', icon: 'bookmark', title: 'Want to try', sub: 'Places & dishes on your list' },
  { href: 'recommend.html', icon: 'compass', title: 'Where to eat', sub: 'Ideas from people you trust' },
  { href: 'ask.html', icon: 'chat', title: 'Ask your journal', sub: 'Chat with everything you logged' },
  { href: 'year.html', icon: 'calendar', title: 'Your year', sub: 'A year in review' },
];

function themeToggleHtml() {
  return `<button type="button" class="icon-btn theme-toggle" id="theme-toggle">
    ${AteWithMeIcons.svg('sun', 'icn-sun')}${AteWithMeIcons.svg('moon', 'icn-moon')}
  </button>`;
}

function brandHtml(href) {
  return `
    <a class="brand" href="${href}" aria-label="8w/me home">
      <img class="brand-logo logo-light" src="icons/logo-sm.png" alt="8w/me" width="76" height="44">
      <img class="brand-logo logo-dark" src="icons/logo-dark-sm.png" alt="" aria-hidden="true" width="76" height="44">
    </a>
  `;
}

// An admin account is only for admin work (migration 055): it has no journal, so it gets the admin pages, its own profile and the
// sign-in and agreement pages, and every other page sends it to Insights. The database refuses it any entry, photo or share anyway;
// this keeps the screens honest.
const ADMIN_ACCOUNT_PAGES = ['insights.html', 'limits.html', 'profile.html', 'agree.html', 'account-paused.html', 'login.html', 'reset-password.html'];
function adminMayOpen(page) { return ADMIN_ACCOUNT_PAGES.includes(page); }

function buildSiteHeader(isSignedIn) {
  // On a gated page we're already signed in, so send the brand link
  // straight to My Entries. On the public landing page it stays put.
  const brandHref = (typeof requireAuth !== 'undefined') ? 'entries.html' : 'index.html';
  const page = window.location.pathname.split('/').pop() || 'index.html';
  const here = (...pages) => (pages.includes(page) ? ' aria-current="page"' : '');

  if (!isSignedIn) {
    // Logged out: no app links, because every one of them would only bounce
    // this visitor to a login screen they never asked for.
    return `
      ${brandHtml(brandHref)}
      <nav class="nav-links" aria-label="Primary">
        <a href="index.html#how">How it works</a>
        <a href="index.html#features">Features</a>
        <a href="index.html#privacy">Privacy</a>
      </nav>
      <div class="nav-tools">
        ${themeToggleHtml()}
        <a class="btn btn-ghost btn-sm" href="login.html">Sign in</a>
        <a class="btn btn-primary btn-sm" href="login.html?redirect=${encodeURIComponent('entry.html')}">Get started</a>
      </div>
    `;
  }

  const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
  const avatar = (profile && profile.avatar) || '👤';
  const profileLabel = (profile && profile.name) ? profile.name : 'Profile';
  if (profile && profile.isAdmin) {
    // Only the admin pages: no search, no journal links, no bell, no "New entry".
    return `
      ${brandHtml('insights.html')}
      <nav class="nav-links" aria-label="Primary">
        <a href="insights.html"${here('insights.html')}>Insights</a>
        <a href="limits.html"${here('limits.html')}>Limits</a>
      </nav>
      <div class="nav-tools">
        ${themeToggleHtml()}
        <a href="profile.html" class="nav-avatar" title="${escapeHtml(profileLabel)}" aria-label="${escapeHtml(profileLabel)} — account">${escapeHtml(avatar)}</a>
        <button type="button" class="icon-btn nav-signout" id="nav-sign-out" title="Sign out" aria-label="Sign out">${AteWithMeIcons.svg('exit')}</button>
      </div>
    `;
  }
  // Shown only to an admin. The page itself is protected by the database,
  // not by this link being absent — hiding it just keeps the nav honest.
  const insightsLink = (profile && profile.isAdmin)
    ? `<a href="insights.html"${here('insights.html')}>Insights</a>`
    : '';

  return `
    ${brandHtml(brandHref)}
    <button type="button" class="nav-search" data-open-palette aria-label="Search or jump to" aria-keyshortcuts="Control+K Meta+K">
      ${AteWithMeIcons.svg('search')}
      <span class="nav-search-text">Search meals, people, places…</span>
      <kbd data-kbd>Ctrl K</kbd>
    </button>
    <nav class="nav-links" aria-label="Primary">
      <a href="entries.html"${here('entries.html', 'entry-view.html')}>Entries</a>
      <a href="stats.html"${here('stats.html')}>Stats</a>
      <button type="button" class="nav-link" id="explore-btn" popovertarget="explore-pop" aria-haspopup="true">
        Explore ${AteWithMeIcons.svg('chev-down')}
      </button>
      ${insightsLink}
    </nav>
    <div class="nav-tools">
      ${themeToggleHtml()}
      <a href="notifications.html" class="icon-btn nav-bell" id="nav-bell" aria-label="Notifications">
        ${AteWithMeIcons.svg('bell')}<span class="nav-bell-badge" id="nav-bell-badge" style="display: none;"></span>
      </a>
      <a href="profile.html" class="nav-avatar" title="${escapeHtml(profileLabel)}" aria-label="${escapeHtml(profileLabel)} — profile">${escapeHtml(avatar)}</a>
      <a class="btn btn-primary btn-sm nav-new" href="entry.html">${AteWithMeIcons.svg('plus')} New entry</a>
      <button type="button" class="icon-btn nav-signout" id="nav-sign-out" title="Sign out" aria-label="Sign out">${AteWithMeIcons.svg('exit')}</button>
    </div>
  `;
}

function buildExplorePopover() {
  return `
    <div class="explore-grid">
      ${EXPLORE_ITEMS.map((it) => `
        <a class="explore-item" href="${escapeHtml(it.href)}">
          <span class="tile-ico">${AteWithMeIcons.svg(it.icon)}</span>
          <span><strong>${escapeHtml(it.title)}</strong><span>${escapeHtml(it.sub)}</span></span>
        </a>`).join('')}
    </div>
  `;
}

// Phone layout: the header's links collapse and these five sit at the bottom
// of the screen instead, within thumb reach (CSS shows it only on narrow
// screens). The centre button is the main action: a new entry.
function buildTabBar() {
  const path = window.location.pathname.split('/').pop() || 'index.html';
  const tab = (href, icon, label, match) => {
    const on = (match || [href]).includes(path) ? ' aria-current="page"' : '';
    return `<a href="${href}" class="tab"${on}>${AteWithMeIcons.svg(icon)}<span>${label}</span></a>`;
  };
  const me = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
  if (me && me.isAdmin) {
    return `
    ${tab('insights.html', 'chart', 'Insights', ['insights.html', 'limits.html'])}
    ${tab('profile.html', 'person', 'Account')}
  `;
  }
  return `
    ${tab('entries.html', 'book', 'Entries', ['entries.html', 'entry-view.html'])}
    <button type="button" class="tab" popovertarget="explore-pop" id="dock-explore">${AteWithMeIcons.svg('compass')}<span>Explore</span></button>
    <a href="entry.html" class="tab tab-new" aria-label="New entry">${AteWithMeIcons.svg('plus')}</a>
    ${tab('stats.html', 'chart', 'Stats', ['stats.html', 'patterns.html', 'ranking.html', 'year.html'])}
    ${tab('profile.html', 'person', 'You')}
  `;
}

// Privacy, Terms and Contact are linked from every page that has a footer (audit item 1.2). Plain page names, like the
// other internal links, so they work on the site and inside the Android shell.
const SITE_FOOTER = `
<nav class="footer-links" aria-label="About 8w/me"><a href="privacy.html">Privacy</a><a href="terms.html">Terms</a><a href="help.html">Help</a><a href="contact.html">Contact</a><a href="delete-account.html">Delete account</a><a href="contact.html#credits">Credits</a></nav>
<p>Made with 💛 for everyone who loves to eat.</p>
`;

document.addEventListener('DOMContentLoaded', async () => {
  let isSignedIn = false;

  // requireAuth (js/auth.js) is only loaded on gated pages — index.html and
  // login.html stay public, so the else branch handles those.
  if (typeof requireAuth !== 'undefined') {
    const session = await requireAuth();
    if (!session) return; // requireAuth() already redirected to login.html
    isSignedIn = true;
    if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.start(session);
    // Invitations addressed to this person's confirmed email become requests in their bell (once a session).
    if (typeof AteWithMeStorage !== 'undefined' && AteWithMeStorage.sweepInvitations) await AteWithMeStorage.sweepInvitations();
    if (typeof AteWithMeProfile !== 'undefined') {
      const profile = await AteWithMeProfile.load();
      // Every gated page funnels through here, which makes this the one
      // place a paused account needs to be caught — except the page that
      // handles the paused state itself, or this would redirect-loop.
      const onPausedPage = /account-paused\.html$/.test(window.location.pathname);
      // The agreement page (js/auth.js sends anyone who has not agreed to the Terms there) is exempt too: a paused
      // account sent from there to the paused page would be sent straight back, and so on for ever.
      const onAgreePage = /(^|\/)agree(\.html)?$/.test(window.location.pathname);
      if (profile && profile.accountPaused && !onPausedPage && !onAgreePage) {
        window.location.href = 'account-paused.html';
        return;
      }
      if (profile && profile.isAdmin && !adminMayOpen(window.location.pathname.split('/').pop() || '')) {
        window.location.replace('insights.html');
        return;
      }
    }
  } else if (typeof supabaseClient !== 'undefined') {
    // Public page: look, but never redirect.
    try {
      const { data } = await supabaseClient.auth.getSession();
      isSignedIn = !!(data && data.session);
    } catch (err) {
      isSignedIn = false;
    }
  }

  const header = document.getElementById('site-header');
  const footer = document.getElementById('site-footer');
  if (header) {
    header.innerHTML = buildSiteHeader(isSignedIn);
    document.querySelectorAll('[data-kbd]').forEach((el) => {
      el.textContent = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';
    });

    if (isSignedIn) {
      if (!document.getElementById('tab-bar')) {
        const bar = document.createElement('nav');
        bar.id = 'tab-bar';
        bar.className = 'tab-bar';
        bar.setAttribute('aria-label', 'Main');
        bar.innerHTML = buildTabBar();
        document.body.appendChild(bar);
      }
      if (!document.getElementById('explore-pop') && !(typeof AteWithMeProfile !== 'undefined' && AteWithMeProfile.get() && AteWithMeProfile.get().isAdmin)) {
        const pop = document.createElement('div');
        pop.id = 'explore-pop';
        pop.className = 'explore-pop';
        pop.setAttribute('popover', '');
        pop.innerHTML = buildExplorePopover();
        document.body.appendChild(pop);
      }
      // Browsers without the Popover API: the palette lists every destination too.
      if (!('popover' in HTMLElement.prototype)) {
        document.querySelectorAll('[popovertarget="explore-pop"]').forEach((btn) => {
          btn.addEventListener('click', () => { if (window.AteWithMeSearch) AteWithMeSearch.open(); });
        });
      }
    }

    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) themeBtn.addEventListener('click', () => AteWithMeTheme.toggle());
    AteWithMeTheme.label();

    const signOutBtn = document.getElementById('nav-sign-out');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        // signOut() lives in js/auth.js, which public pages don't load —
        // so sign out directly there and return to the landing page.
        if (typeof signOut !== 'undefined') {
          signOut();
        } else if (typeof supabaseClient !== 'undefined') {
          try { if (typeof AteWithMeStorage !== 'undefined' && AteWithMeStorage.clearLocalCopies) await AteWithMeStorage.clearLocalCopies(); } catch (err) { /* they also expire */ }
          await supabaseClient.auth.signOut().catch(() => {});
          window.location.href = 'index.html';
        }
      });
    }
    if (isSignedIn && typeof AteWithMeStorage !== 'undefined') {
      AteWithMeStorage.countPendingNotifications().then((count) => {
        const badge = document.getElementById('nav-bell-badge');
        if (badge && count > 0) {
          badge.textContent = count > 9 ? '9+' : String(count);
          badge.style.display = 'inline-block';
        }
      }).catch(() => {});
    }
  }
  if (footer) footer.innerHTML = SITE_FOOTER;

  // Every page-controller script waits for this instead of DOMContentLoaded
  // directly, so AteWithMeProfile.get() is guaranteed populated by the time
  // any page touches it — DOMContentLoaded listeners across separate
  // <script> tags don't wait for each other, so without this signal a
  // page's own script could run before the profile finished loading.
  document.dispatchEvent(new CustomEvent('atewithme:ready'));
});

// A save was refused because the person is going faster than the admin's speed limit allows (migration 035).
// One plain notice at a time, whichever page they are on.
(function () {
  let lastShown = 0;
  function showToast(text) {
    const toast = document.createElement('div');
    toast.className = 'streak-toast';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 400);
    }, 6000);
  }
  window.addEventListener('atewithme:rate-limited', () => {
    const now = Date.now();
    if (now - lastShown < 8000) return;
    lastShown = now;
    showToast("You're going a little fast. Wait a few minutes and try again.");
  });

  // A short note left by the page before this one (a fixed list of messages, never text from a link or the
  // database): the invitation just followed had expired (migration 037), or was sent to another email address (040).
  const NOTICES = {
    'invite-expired': 'That invitation has expired. Ask them to send you a new one.',
    'invite-other-email': 'That invitation was sent to a different email address. Sign in with that address, or ask them to send you a new one.',
  };
  document.addEventListener('atewithme:ready', () => {
    let key = null;
    try {
      key = sessionStorage.getItem('atewithme:notice');
      sessionStorage.removeItem('atewithme:notice');
    } catch (e) { return; }
    if (key && Object.prototype.hasOwnProperty.call(NOTICES, key)) showToast(NOTICES[key]);
  });
})();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  });
}
