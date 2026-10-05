// The header is built from the visitor's actual session, not from whether
// the page happens to be gated. A stranger on the landing page gets a brand
// and a way in; a signed-in person gets the app nav — on every page.
function buildSiteHeader(isSignedIn) {
  // On a gated page we're already signed in, so send the brand link
  // straight to My Entries. On the public landing page the brand should
  // stay where it is rather than bouncing anyone out of the page.
  const brandHref = (typeof requireAuth !== 'undefined') ? 'entries.html' : 'index.html';

  const brand = `
    <a class="brand" href="${brandHref}">
      <img class="brand-icon" src="icons/header-icon.png" alt="8w/me">
    </a>
  `;

  if (!isSignedIn) {
    // Logged out: no app links, because every one of them would only bounce
    // this visitor to a login screen they never asked for.
    return `
      ${brand}
      <nav class="nav-links">
        <a href="login.html">Sign in</a>
        <a class="nav-cta" href="login.html?redirect=${encodeURIComponent('smart-entry.html')}">${AteWithMeIcons.svg('sparkle')} Get Started</a>
      </nav>
    `;
  }

  const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
  const avatar = (profile && profile.avatar) || '👤';
  const profileLabel = (profile && profile.name) ? profile.name : 'Profile';
  // Shown only to an admin. The page itself is protected by the database,
  // not by this link being absent — hiding it just keeps the nav honest.
  const insightsLink = (profile && profile.isAdmin)
    ? `<a href="insights.html" class="nav-quick">${AteWithMeIcons.svg('chart')} Insights</a>`
    : '';

  return `
    ${brand}
    <div id="site-search" class="site-search"></div>
    <nav class="nav-links">
      <a href="entries.html">${AteWithMeIcons.svg('book')} My Entries</a>
      <a href="quick-log.html" class="nav-quick">${AteWithMeIcons.svg('bolt')} Quick Log</a>
      <a href="entry.html" class="nav-quick">${AteWithMeIcons.svg('form')} Full Form</a>
      ${insightsLink}
      <a class="nav-cta" href="smart-entry.html">${AteWithMeIcons.svg('sparkle')} New Entry</a>
      <a href="notifications.html" class="nav-bell" id="nav-bell" title="Notifications">${AteWithMeIcons.svg('bell')}<span class="nav-bell-badge" id="nav-bell-badge" style="display: none;"></span></a>
      <a href="profile.html" class="nav-avatar" title="${profileLabel}">${avatar}</a>
      <a href="#" id="nav-sign-out" title="Sign out">${AteWithMeIcons.svg('exit')}</a>
    </nav>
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
  return `
    ${tab('entries.html', 'book', 'Entries')}
    ${tab('quick-log.html', 'bolt', 'Quick log')}
    <a href="smart-entry.html" class="tab tab-new" aria-label="New entry">${AteWithMeIcons.svg('plus')}</a>
    ${tab('stats.html', 'chart', 'Stats', ['stats.html', 'patterns.html', 'ranking.html', 'year.html'])}
    ${tab('profile.html', 'person', 'You')}
  `;
}

const SITE_FOOTER = `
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
    if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.start();
    if (typeof AteWithMeProfile !== 'undefined') {
      const profile = await AteWithMeProfile.load();
      // Every gated page funnels through here, which makes this the one
      // place a paused account needs to be caught — except the page that
      // handles the paused state itself, or this would redirect-loop.
      const onPausedPage = /account-paused\.html$/.test(window.location.pathname);
      if (profile && profile.accountPaused && !onPausedPage) {
        window.location.href = 'account-paused.html';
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
    if (isSignedIn && !document.getElementById('tab-bar')) {
      const bar = document.createElement('nav');
      bar.id = 'tab-bar';
      bar.className = 'tab-bar';
      bar.setAttribute('aria-label', 'Main');
      bar.innerHTML = buildTabBar();
      document.body.appendChild(bar);
    }
    const signOutBtn = document.getElementById('nav-sign-out');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        // signOut() lives in js/auth.js, which public pages don't load —
        // so sign out directly there and return to the landing page.
        if (typeof signOut !== 'undefined') {
          signOut();
        } else if (typeof supabaseClient !== 'undefined') {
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
          badge.style.display = 'inline-flex';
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

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  });
}
