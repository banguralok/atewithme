// confirm.html — the page the emailed links open (sign-up confirmation, sign-in link, password reset). The email carries a one-time
// token (token_hash) and what it is for (type); here it is exchanged for a session with verifyOtp, then the person is sent on.
// The same link works in a browser and, once the iPhone app is installed, opens inside the app (js/app-links.js), where the
// session is then kept. A used, expired or damaged link says so and points to the sign-in page; it never shows a half-signed-in state.
const AteWithMeConfirm = (() => {
  // what each kind of link is for, and where the person goes once it has worked
  const NEXT = {
    signup: 'entries.html',
    email: 'entries.html',
    magiclink: 'entries.html',
    invite: 'entries.html',
    recovery: 'reset-password.html',
    email_change: 'profile.html',
  };
  const TOKEN = /^[A-Za-z0-9_-]{8,200}$/;

  // null for anything that is not a well-formed link of ours
  function parse(search) {
    let q; try { q = new URLSearchParams(String(search || '')); } catch (err) { return null; }
    const tokenHash = (q.get('token_hash') || '').trim();
    const type = (q.get('type') || '').trim();
    if (!TOKEN.test(tokenHash) || !Object.prototype.hasOwnProperty.call(NEXT, type)) return null;
    return { tokenHash, type, next: NEXT[type] };
  }

  const MESSAGES = {
    bad: 'This link is not complete. Open the link from your email again, or sign in and ask for a new one.',
    used: 'This link has already been used or has expired. Sign in, or ask for a new link from the sign-in page.',
    ok: 'Your email is confirmed. Taking you in…',
  };

  // Never throws. Returns { ok, next } or { ok:false, message }.
  async function verify(client, search) {
    const link = parse(search);
    if (!link) return { ok: false, message: MESSAGES.bad };
    try {
      const { data, error } = await client.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
      if (error || !data || !data.session) return { ok: false, message: MESSAGES.used };
      return { ok: true, next: link.next, message: MESSAGES.ok };
    } catch (err) {
      return { ok: false, message: MESSAGES.used };
    }
  }

  return { NEXT, parse, verify, MESSAGES };
})();

if (typeof document !== 'undefined' && document.getElementById('confirm-status')) {
  document.addEventListener('DOMContentLoaded', async () => {
    const status = document.getElementById('confirm-status');
    const title = document.getElementById('confirm-title');
    const help = document.getElementById('confirm-help');
    const fallback = document.getElementById('confirm-fallback');
    const result = await AteWithMeConfirm.verify(supabaseClient, window.location.search);
    if (result.ok) {
      title.textContent = 'Email confirmed';
      help.textContent = '';
      status.textContent = result.message;
      // the one-time token must not stay in the address bar or the history
      try { window.history.replaceState(null, '', window.location.pathname); } catch (err) { /* nothing to clean */ }
      window.location.replace(result.next);
    } else {
      title.textContent = 'This link did not work';
      help.textContent = '';
      status.textContent = result.message;
      status.classList.add('error');
      fallback.hidden = false;
    }
  });
}
