// Shared wrapper around the browser's Contact Picker API — Chrome/Android
// only, feature-detected everywhere it's offered, same pattern as voice
// capture in Smart Entry (`window.SpeechRecognition`). Two callers use this
// today: inviting someone new (js/invite.js, one contact at a time) and
// tagging who you ate with from your phone's contacts (js/entry-who.js,
// several at once) — same underlying native picker, different use of the
// names it hands back.
const AteWithMeContacts = (() => {
  // Two ways to reach a contact picker:
  //  - the browser's own Contact Picker API (Chrome on Android), as before;
  //  - the iPhone app's native picker (ios/App/App/ContactsPickerPlugin.swift), from build 2 of the app. It is iOS's own picker: it runs
  //    outside the app, needs no permission, and hands back only the contact or contacts the person taps. Build 1 does not have it, so
  //    the build is asked once when this script loads and the answer kept: callers want a plain yes or no at once (isSupported), and
  //    they ask when a person opens "Share with" or "Who was with you", long after this has settled.
  let nativePicker = null;

  function capacitor() { return typeof window !== 'undefined' && window.Capacitor ? window.Capacitor : null; }
  function plugin(name) {
    const c = capacitor();
    if (!c) return null;
    // the same three places js/social-login.js looks: the Android bridge, the shared register, the iPhone bridge's own list
    try { if (typeof capacitorExports !== 'undefined' && capacitorExports && typeof capacitorExports.registerPlugin === 'function') return capacitorExports.registerPlugin(name); } catch (err) { /* next */ }
    try { if (typeof c.registerPlugin === 'function') return c.registerPlugin(name); } catch (err) { /* next */ }
    return (c.Plugins && c.Plugins[name]) || null;
  }

  async function detectNative() {
    try {
      const c = capacitor();
      if (!c || typeof c.isNativePlatform !== 'function' || !c.isNativePlatform() || c.getPlatform() !== 'ios') return;
      const app = plugin('App');
      const picker = plugin('ContactsPicker');
      if (!app || !picker || typeof app.getInfo !== 'function' || typeof picker.pick !== 'function') return;
      const info = await app.getInfo();
      if (Number(info && info.build) >= 2) nativePicker = picker;
    } catch (err) { /* no native picker: the typing box stays */ }
  }
  const detected = detectNative();

  function isSupported() {
    if (!nativePicker && !('contacts' in navigator && 'ContactsManager' in window)) return false;
    // Profile setting, default on — js/profile.js's `contactsAccessEnabled`.
    // Both callers (js/invite.js, js/entry-who.js) already gate their button
    // on isSupported(), so turning this off here is the one place needed to
    // hide the feature everywhere it appears.
    if (typeof AteWithMeProfile !== 'undefined') {
      const profile = AteWithMeProfile.get();
      if (profile && profile.contactsAccessEnabled === false) return false;
    }
    return true;
  }

  const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 254) : '');

  // Never throws — a cancelled picker or an unsupported browser both just
  // mean "fall back to typing it in," not an error worth surfacing.
  async function pick({ multiple = false } = {}) {
    await detected;
    if (!isSupported()) return [];
    try {
      if (nativePicker) {
        const result = await nativePicker.pick({ multiple: multiple === true });
        const list = result && Array.isArray(result.contacts) ? result.contacts : [];
        return list.filter((c) => c && typeof c === 'object').map((c) => ({ name: text(c.name), tel: text(c.tel), email: text(c.email) }));
      }
      const contacts = await navigator.contacts.select(['name', 'tel', 'email'], { multiple });
      return (contacts || []).map((c) => ({
        name: (c.name && c.name[0]) || '',
        tel: (c.tel && c.tel[0]) || '',
        email: (c.email && c.email[0]) || '',
      }));
    } catch (e) {
      return [];
    }
  }

  return { isSupported, pick, ready: () => detected };
})();
