// Links to atewithme.com that the iPhone app is asked to open (universal links: the emailed confirmation link, see
// .well-known/apple-app-site-association). The app is a shell that loads the live site, so when iOS hands it a link the page
// that is already showing must go to the link's page itself. Only our confirm page is ever followed, and only on our own address.
// In a browser, or when the app is not installed, none of this runs and the link opens as an ordinary page.
const AteWithMeAppLinks = (() => {
  const HOSTS = new Set(['atewithme.com', 'www.atewithme.com']);
  const PATHS = new Set(['/confirm', '/confirm.html']);

  // The page to go to for a link, or null for anything else (another host, another page, not https, not a link).
  function target(address) {
    let url; try { url = new URL(String(address || '')); } catch (err) { return null; }
    if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || !PATHS.has(url.pathname)) return null;
    return `confirm.html${url.search}`;
  }

  function plugin(win) {
    const cap = win && win.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    try { if (typeof cap.registerPlugin === 'function') return cap.registerPlugin('App'); } catch (err) { /* try the next */ }
    return (cap.Plugins && cap.Plugins.App) || null;
  }

  async function start(win) {
    const app = plugin(win);
    if (!app) return false;
    // iOS keeps handing getLaunchUrl() the same link for as long as the app runs, so a link is followed ONCE per app session: without
    // this, a person who has just confirmed would be sent back to the (now used) link every time a page loaded.
    const KEY = 'atewithme:followed-app-link';
    const seen = (address) => { try { return win.sessionStorage.getItem(KEY) === address; } catch (err) { return false; } };
    const remember = (address) => { try { win.sessionStorage.setItem(KEY, address); } catch (err) { /* the check above then lets it through once more */ } };
    const follow = (address) => {
      const page = target(address);
      if (!page || /\/confirm(\.html)?$/.test(win.location.pathname) || seen(address)) return;
      remember(address);
      win.location.replace(page);
    };
    if (typeof app.addListener === 'function') app.addListener('appUrlOpen', (event) => follow(event && event.url));
    // the app was started by the link itself (it had been closed)
    if (typeof app.getLaunchUrl === 'function') {
      try { const launch = await app.getLaunchUrl(); if (launch && launch.url) follow(launch.url); } catch (err) { /* started normally */ }
    }
    return true;
  }

  return { target, start };
})();

if (typeof window !== 'undefined' && typeof document !== 'undefined') AteWithMeAppLinks.start(window);
