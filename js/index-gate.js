// index.html is public: logged-out visitors see the marketing page, and so
// should logged-in ones. The only time we bounce straight into the app is
// when the visit IS an auth callback — someone arriving from a magic-link
// or confirmation email, where showing the pitch again would be wrong.
//
// Everything else (typing the URL, a bookmark, the brand logo, a shared
// link) renders the landing page and simply re-points the call-to-action
// at the journal instead of at first-entry onboarding.

// Captured at parse time, on purpose: supabase-js strips the auth hash from
// the URL asynchronously once it has consumed it, so by DOMContentLoaded it
// may already be gone. This script runs immediately after supabase-config.js,
// before that async cleanup fires.
const ARRIVED_FROM_AUTH = (() => {
  const hash = window.location.hash || '';
  const query = window.location.search || '';
  return (
    hash.includes('access_token=') ||
    hash.includes('refresh_token=') ||
    hash.includes('error_description=') ||
    /[?&]code=/.test(query) ||
    /[?&]welcome=/.test(query) ||
    /[?&]app=1/.test(query)
  );
})();

document.addEventListener('DOMContentLoaded', async () => {
  const { data } = await supabaseClient.auth.getSession();
  if (!data.session) return;

  const { data: profile } = await supabaseClient
    .from('profiles')
    .select('name')
    .eq('id', data.session.user.id)
    .single();

  const needsWelcome = !profile || !profile.name;
  // An admin account has no journal (migration 055): it goes to the admin pages. A failed lookup means a normal person.
  let isAdminAccount = false;
  try {
    const { data: access } = await supabaseClient.rpc('bb_my_access');
    const row = Array.isArray(access) ? access[0] : access;
    isAdminAccount = !!(row && row.is_admin);
  } catch (err) { isAdminAccount = false; }
  const destination = isAdminAccount ? 'insights.html' : (needsWelcome ? 'profile.html?welcome=1' : 'entries.html');

  // Genuine auth callback — send them into the app.
  if (ARRIVED_FROM_AUTH) {
    window.location.replace(destination);
    return;
  }

  // Ordinary visit while signed in: keep the landing page, retarget the CTAs.
  const label = isAdminAccount ? 'Open the admin pages' : (needsWelcome ? 'Finish setting up' : 'Open my journal');
  document
    .querySelectorAll('a[data-cta]')
    .forEach((cta) => {
      cta.setAttribute('href', destination);
      cta.textContent = label;
    });
});

// "Now on the App Store" (and its QR code) is for people on the website. Inside the app itself it is noise.
(() => {
  const native = typeof window.Capacitor !== 'undefined' && typeof window.Capacitor.isNativePlatform === 'function'
    && window.Capacitor.isNativePlatform();
  const block = document.getElementById('lp-store');
  if (native && block) block.remove();
})();
