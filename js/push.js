// Push notifications on a phone or in a browser (migration 054, audit row 18.75): turning them on for this device, turning them off, and
// the person's choices (which kinds, quiet hours). The sending is done by the send-push function; this file only registers the device.
//   * Browsers (Android, desktop, and an iPhone once the site is on its Home Screen): the browser's own push service, through the service
//     worker. The permission is asked only when the person taps the button.
//   * The apps: the phone's own push service, through Capacitor's PushNotifications plugin. It is looked up the way the photo feature finds
//     its plugin (js/food-photos.js); until the plugin is in the app (it needs a Firebase project for Android and the Apple developer
//     account for iPhone) the apps are simply not offered notifications.
// Nothing here is asked on page load; a page that wants the card calls status() and shows it only if available.
const AteWithMePush = (() => {
  const TOKEN_KEY = 'atewithme:push-token';
  const PAGE_OK = /^[a-z][a-z0-9-]*\.html(?:\?[A-Za-z0-9=&_-]*)?$/;

  function cap() { return typeof window !== 'undefined' && window.Capacitor ? window.Capacitor : null; }
  function nativePlatform() {
    const c = cap();
    if (!c || typeof c.isNativePlatform !== 'function' || !c.isNativePlatform() || typeof c.getPlatform !== 'function') return null;
    const p = c.getPlatform();
    return p === 'ios' || p === 'android' ? p : null;
  }
  function nativePlugin() {
    const c = cap();
    if (!c || !nativePlatform()) return null;
    if (typeof capacitorExports !== 'undefined' && capacitorExports && typeof capacitorExports.registerPlugin === 'function') {
      try { return capacitorExports.registerPlugin('PushNotifications'); } catch (err) { /* next */ }
    }
    if (c.Plugins && c.Plugins.PushNotifications) return c.Plugins.PushNotifications;
    return null;
  }
  const platform = () => nativePlatform() || 'web';
  const timeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (err) { return 'UTC'; } };
  const store = () => { try { return window.localStorage; } catch (err) { return null; } };

  // An iPhone browser gives push to a site only once it is on the Home Screen and opened from there.
  function needsHomeScreen() {
    if (platform() !== 'web' || typeof navigator === 'undefined') return false;
    const ua = String(navigator.userAgent || '');
    const iphone = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && Number(navigator.maxTouchPoints) > 1);
    if (!iphone) return false;
    const standalone = navigator.standalone === true || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
    return !standalone;
  }
  function webSupported() {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && typeof Notification !== 'undefined'
      && !!(typeof AteWithMePushConfig !== 'undefined' && AteWithMePushConfig.vapidPublicKey);
  }
  const available = () => (platform() === 'web' ? webSupported() : nativePlugin() !== null);

  function keyBytes(base64Url) {
    const padded = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
  }

  async function rpc(name, args) {
    const { error } = await supabaseClient.rpc(name, args);
    if (error) throw new Error(error.message || String(error));
  }

  // ---------- what is true now ----------
  async function webSubscription() {
    if (!('serviceWorker' in navigator)) return null;
    try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch (err) { return null; }
  }
  async function permission() {
    if (platform() === 'web') return typeof Notification !== 'undefined' ? Notification.permission : 'denied';
    const plugin = nativePlugin();
    if (!plugin || typeof plugin.checkPermissions !== 'function') return 'default';
    try { const r = await plugin.checkPermissions(); return r.receive === 'granted' ? 'granted' : r.receive === 'denied' ? 'denied' : 'default'; } catch (err) { return 'default'; }
  }
  async function status() {
    const kind = platform();
    const info = { platform: kind, available: available(), needsHomeScreen: needsHomeScreen(), permission: 'default', subscribed: false };
    if (!info.available) return info;
    info.permission = await permission();
    if (kind === 'web') info.subscribed = info.permission === 'granted' && (await webSubscription()) !== null;
    else { const s = store(); info.subscribed = info.permission === 'granted' && !!(s && s.getItem(TOKEN_KEY)); }
    return info;
  }

  // ---------- turning it on and off ----------
  async function enableWeb() {
    if (!webSupported()) return { ok: false, reason: 'unavailable' };
    const answer = await Notification.requestPermission();
    if (answer !== 'granted') return { ok: false, reason: answer === 'denied' ? 'denied' : 'dismissed' };
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(AteWithMePushConfig.vapidPublicKey) });
    const json = typeof sub.toJSON === 'function' ? sub.toJSON() : {};
    const keys = json.keys || {};
    if (!json.endpoint || !keys.p256dh || !keys.auth) return { ok: false, reason: 'failed' };
    await rpc('register_push_device', { p_kind: 'web', p_token: json.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_tz: timeZone() });
    return { ok: true };
  }
  async function enableNative() {
    const plugin = nativePlugin();
    if (!plugin) return { ok: false, reason: 'unavailable' };
    const asked = await plugin.requestPermissions();
    if (asked.receive !== 'granted') return { ok: false, reason: asked.receive === 'denied' ? 'denied' : 'dismissed' };
    const token = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no token')), 15000);
      plugin.addListener('registration', (t) => { clearTimeout(timer); resolve(t && t.value); });
      plugin.addListener('registrationError', () => { clearTimeout(timer); reject(new Error('registration failed')); });
      plugin.register();
    });
    if (!token) return { ok: false, reason: 'failed' };
    await rpc('register_push_device', { p_kind: platform(), p_token: String(token), p_p256dh: null, p_auth: null, p_tz: timeZone() });
    const s = store(); if (s) s.setItem(TOKEN_KEY, String(token));
    return { ok: true };
  }
  async function enable() {
    try { return platform() === 'web' ? await enableWeb() : await enableNative(); } catch (err) { return { ok: false, reason: 'failed' }; }
  }
  async function disable() {
    try {
      if (platform() === 'web') {
        const sub = await webSubscription();
        if (sub) { const endpoint = sub.endpoint; try { await sub.unsubscribe(); } catch (err) { /* the server copy goes anyway */ } await rpc('remove_push_device', { p_token: endpoint }); }
      } else {
        const s = store(); const token = s && s.getItem(TOKEN_KEY);
        if (token) { await rpc('remove_push_device', { p_token: token }); s.removeItem(TOKEN_KEY); }
      }
      return { ok: true };
    } catch (err) { return { ok: false, reason: 'failed' }; }
  }

  // ---------- choices ----------
  async function getPrefs() {
    const { data, error } = await supabaseClient.rpc('get_notification_prefs');
    if (error) throw new Error(error.message || String(error));
    const r = Array.isArray(data) ? data[0] : data;
    return { activity: r.activity === true, nudges: r.nudges === true, memories: r.memories === true, places: r.places === true, quietStart: Number(r.quiet_start), quietEnd: Number(r.quiet_end) };
  }
  async function setPrefs(p) {
    await rpc('set_notification_prefs', { p_activity: !!p.activity, p_nudges: !!p.nudges, p_memories: !!p.memories, p_places: !!p.places, p_quiet_start: Number(p.quietStart), p_quiet_end: Number(p.quietEnd), p_tz: timeZone() });
  }

  // "9 PM" for an hour of the day
  const hourLabel = (h) => `${((Number(h) + 11) % 12) + 1} ${Number(h) < 12 ? 'AM' : 'PM'}`;
  // Where the person changes the permission after refusing it
  const settingsHint = () => (platform() === 'ios' ? 'in the iPhone Settings app, under 8w/me, Notifications'
    : platform() === 'android' ? 'in Android settings, under Apps, 8w/me, Notifications' : "in your browser's site settings for this website");
  // A page of this app and nothing else: the only places a tap on a notification may go
  const safePage = (value) => (typeof value === 'string' && PAGE_OK.test(value) ? value : 'notifications.html');

  return { platform, available, needsHomeScreen, status, enable, disable, getPrefs, setPrefs, hourLabel, settingsHint, safePage, keyBytes };
})();
