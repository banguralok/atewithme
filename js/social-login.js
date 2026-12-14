// "Continue with Google" (and "Continue with Apple" once it is switched on): signing in without a password, on the website and in the
// iPhone and Android apps (audit item 6.6). The provider has already checked the email address, so no confirmation email is sent and
// nobody can sign up with an address that is not theirs. The age and Terms question is asked right after, on agree.html, which every
// signed-in page already sends a person to until they have agreed (js/auth.js); migration 052 lets the account exist before that.
//
// How it goes. The website: leave for the provider and come back to login.html with a one-time code in the address. The apps: Google
// refuses to run inside an embedded web view, so the sign-in opens in the phone's own browser (Capacitor's Browser plugin) and comes
// back through a link of the app's own (com.alokbangur.atewithme://login-callback), which the App plugin hands to this file.
// Either way the code is exchanged here, with the proof key made when the sign-in started (PKCE), so a link that other software on the
// phone catches is useless to it. The exchange uses a second, short-lived client (its own storage key, no refresh): its session is
// handed to the ordinary client, and what it stored is wiped. The ordinary client keeps the implicit flow, which the emailed links
// (confirm email, reset password) depend on.
const AteWithMeSocial = (() => {
  // Providers the page can offer, if the project has them switched on (availableProviders). Apple is left out until the Apple developer
  // account and its Supabase provider exist (add 'apple' here then, with Apple's own button; Apple requires it in the iPhone app once Google is offered).
  const PROVIDERS = ['google'];
  const APP_CALLBACK = 'com.alokbangur.atewithme://login-callback';
  const RETURN_KEY = 'atewithme:oauth-return';
  const OAUTH_STORAGE_KEY = 'atewithme-oauth';
  const RETURN_TTL_MS = 15 * 60 * 1000;
  // The same shape js/login.js and js/agree.js accept for "where to go afterwards": a plain page of this app, never another site.
  const REDIRECT_OK = /^[a-z][a-z0-9-]*\.html(?:[?#][^\s]*)?$/i;
  const INVITE_OK = /^[0-9a-f-]{8,64}$/i;
  const OPTIONS = { google: { queryParams: { prompt: 'select_account' } } };

  const MESSAGES = {
    cancelled: 'Sign-in was cancelled. You can try again, or use your email.',
    refused: "We couldn't create an account for that address. Try another one, or use your email.",
    failed: "Couldn't sign in that way. Try again, or use your email.",
    unavailable: 'That way of signing in is not available.',
  };

  function cap() { return typeof window !== 'undefined' && window.Capacitor ? window.Capacitor : null; }

  function nativePlatform() {
    const c = cap();
    if (!c || typeof c.isNativePlatform !== 'function' || !c.isNativePlatform() || typeof c.getPlatform !== 'function') return null;
    const platform = c.getPlatform();
    return platform === 'ios' || platform === 'android' ? platform : null;
  }
  const isNativeApp = () => nativePlatform() !== null;

  // The same three places the photo feature looks (js/food-photos.js): the Android bridge, then the iPhone bridge's own list.
  function nativePlugin(name) {
    const c = cap();
    if (!c || !isNativeApp()) return null;
    if (typeof capacitorExports !== 'undefined' && capacitorExports && typeof capacitorExports.registerPlugin === 'function') {
      try { return capacitorExports.registerPlugin(name); } catch (err) { /* try the next */ }
    }
    if (typeof c.registerPlugin === 'function') {
      try { return c.registerPlugin(name); } catch (err) { /* try the next */ }
    }
    return c.Plugins && c.Plugins[name] ? c.Plugins[name] : null;
  }

  const providers = () => PROVIDERS.slice();

  // The providers this Supabase project has actually switched on (its public settings answer), so a button is shown only when it will
  // work: nothing half set up is ever offered, and switching Google on in the dashboard is all it takes for the button to appear.
  async function availableProviders() {
    try {
      const get = typeof awmRetryingFetch === 'function' ? awmRetryingFetch : fetch;
      const res = await get(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
      if (!res || !res.ok) return [];
      const on = ((await res.json()) || {}).external || {};
      return PROVIDERS.filter((provider) => on[provider] === true);
    } catch (err) { return []; }
  }
  const isEnabled = (provider) => PROVIDERS.includes(provider);

  function redirectUrl() {
    if (isNativeApp()) return APP_CALLBACK;
    const url = new URL('login.html', window.location.href);
    return `${url.origin}${url.pathname}`;
  }

  // ---------- what to do once they are back ----------
  function readReturn() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(RETURN_KEY) || 'null');
      if (!saved || typeof saved !== 'object' || !Number.isFinite(saved.at)) return null;
      if (Date.now() - saved.at > RETURN_TTL_MS || saved.at > Date.now() + 60000) return null;
      return {
        redirect: typeof saved.redirect === 'string' && REDIRECT_OK.test(saved.redirect) ? saved.redirect : null,
        invite: typeof saved.invite === 'string' && INVITE_OK.test(saved.invite) ? saved.invite : null,
      };
    } catch (err) { return null; }
  }
  function rememberReturn(context) {
    const ctx = context || {};
    try {
      window.localStorage.setItem(RETURN_KEY, JSON.stringify({
        at: Date.now(),
        redirect: typeof ctx.redirect === 'string' && REDIRECT_OK.test(ctx.redirect) ? ctx.redirect : null,
        invite: typeof ctx.invite === 'string' && INVITE_OK.test(ctx.invite) ? ctx.invite : null,
      }));
      return true;
    } catch (err) { return false; }
  }
  function forgetReturn() { try { window.localStorage.removeItem(RETURN_KEY); } catch (err) { /* nothing to forget */ } }
  // True while a sign-in that THIS page started is waiting for its answer: a callback with nothing waiting is somebody else's link.
  const isWaiting = () => readReturn() !== null;
  function takeReturn() { const ret = readReturn(); forgetReturn(); return ret; }

  // ---------- the second client ----------
  let client = null;
  function oauthClient() {
    if (!client) {
      client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { flowType: 'pkce', storageKey: OAUTH_STORAGE_KEY, autoRefreshToken: false, detectSessionInUrl: false },
        global: typeof awmRetryingFetch === 'function' ? { fetch: awmRetryingFetch } : undefined,
      });
    }
    return client;
  }
  // The second client keeps its proof key and, after the exchange, a copy of the session in the browser's storage. The session now
  // belongs to the ordinary client: this copy goes, without telling the server (signing out would revoke the session).
  function wipeOauthStorage() {
    client = null;
    try {
      const store = window.localStorage;
      const keys = [];
      for (let i = 0; i < store.length; i += 1) { const k = store.key(i); if (k && k.startsWith(OAUTH_STORAGE_KEY)) keys.push(k); }
      keys.forEach((k) => store.removeItem(k));
    } catch (err) { /* nothing to wipe */ }
  }

  // ---------- starting ----------
  async function start(provider, context) {
    if (!isEnabled(provider)) return { ok: false, reason: MESSAGES.unavailable };
    const native = isNativeApp();
    const browser = native ? nativePlugin('Browser') : null;
    if (native && !browser) return { ok: false, reason: MESSAGES.failed };
    if (!rememberReturn(context)) return { ok: false, reason: MESSAGES.failed };
    try {
      const { data, error } = await oauthClient().auth.signInWithOAuth({
        provider,
        options: Object.assign({ redirectTo: redirectUrl(), skipBrowserRedirect: native }, OPTIONS[provider] || {}),
      });
      if (error || !data) throw error || new Error('no answer');
      if (native) {
        if (!data.url) throw new Error('no address');
        await browser.open({ url: data.url });
      }
      return { ok: true };
    } catch (err) {
      forgetReturn();
      wipeOauthStorage();
      return { ok: false, reason: MESSAGES.failed };
    }
  }

  // ---------- coming back ----------
  // What the address carries when the provider sends the person back: a code, or an error. Anything that is not our callback gives null.
  function parseCallback(address) {
    let url;
    try { url = new URL(String(address || '')); } catch (err) { return null; }
    // The apps: our own link. The website: our own sign-in page, on this site only.
    const ours = url.protocol === 'com.alokbangur.atewithme:'
      ? url.host === 'login-callback'
      : url.origin === window.location.origin && /(^|\/)login\.html$/.test(url.pathname);
    if (!ours) return null;
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const pick = (name) => url.searchParams.get(name) || hash.get(name) || null;
    const code = pick('code');
    const error = pick('error');
    if (!code && !error) return null;
    return { code, error, errorCode: pick('error_code'), description: pick('error_description') };
  }

  function explain(callback) {
    const said = `${callback.error || ''} ${callback.errorCode || ''} ${callback.description || ''}`.toLowerCase();
    if (/access_denied|cancel/.test(said) && !/database error/.test(said)) return MESSAGES.cancelled;
    // The database refused to make the account (a disposable-mail address, migration 041) or the auth service said so.
    if (/database error|email_domain_not_allowed|legal_confirmation_required|signup.*not allowed|signups not allowed/.test(said)) return MESSAGES.refused;
    return MESSAGES.failed;
  }

  // Finishes a sign-in the page started. Returns { ok: true, session, context } or { ok: false, reason } (or { ignored: true } when no
  // sign-in was waiting, in which case nothing is touched).
  async function complete(callback) {
    if (!callback) return { ok: false, ignored: true };
    const context = takeReturn();
    if (!context) return { ok: false, ignored: true };
    if (callback.error || !callback.code) {
      wipeOauthStorage();
      return { ok: false, reason: explain(callback), cancelled: explain(callback) === MESSAGES.cancelled };
    }
    try {
      const { data, error } = await oauthClient().auth.exchangeCodeForSession(callback.code);
      const session = data && data.session;
      if (error || !session) throw error || new Error('no session');
      const handed = await supabaseClient.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
      if (handed.error) throw handed.error;
      return { ok: true, session: handed.data && handed.data.session ? handed.data.session : session, context };
    } catch (err) {
      return { ok: false, reason: MESSAGES.failed };
    } finally {
      wipeOauthStorage();
    }
  }

  // The website: the provider sent the person back to login.html with a code (or an error) in the address.
  function pendingWebCallback() {
    if (isNativeApp() || !isWaiting()) return null;
    return parseCallback(window.location.href);
  }
  function cleanAddress() {
    try { window.history.replaceState(null, '', window.location.pathname); } catch (err) { /* the address stays as it is */ }
  }

  // The apps: the phone's browser handed the app a link of its own. Only our callback with a sign-in waiting is acted on.
  async function listenForAppLink(onResult) {
    const app = nativePlugin('App');
    if (!app || !isNativeApp()) return false;
    const handle = async (address) => {
      const callback = parseCallback(address);
      if (!callback || !isWaiting()) return;
      const browser = nativePlugin('Browser');
      if (browser && typeof browser.close === 'function') { try { await browser.close(); } catch (err) { /* it closes itself on Android */ } }
      onResult(await complete(callback));
    };
    if (typeof app.addListener === 'function') app.addListener('appUrlOpen', (event) => handle(event && event.url));
    // The app was started by the link itself (it had been closed while the person signed in).
    if (typeof app.getLaunchUrl === 'function') {
      try { const launch = await app.getLaunchUrl(); if (launch && launch.url) await handle(launch.url); } catch (err) { /* no launch link */ }
    }
    return true;
  }

  return { PROVIDERS, APP_CALLBACK, MESSAGES, providers, availableProviders, isEnabled, isNativeApp, nativePlugin, redirectUrl, start, parseCallback, explain, complete,
    pendingWebCallback, cleanAddress, listenForAppLink, isWaiting, rememberReturn, takeReturn };
})();
