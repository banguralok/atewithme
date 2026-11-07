// Shared session gate, included on every page that requires sign-in
// (after js/supabase-config.js). Redirects to login.html if there's
// no active session.

// A password-reset link's URL carries #...&type=recovery&... — if it lands
// here instead of on reset-password.html (e.g. because the redirect URL
// wasn't on Supabase's allowlist), the session it creates would otherwise
// look like an ordinary sign-in and this page would just let it through
// without ever asking for a new password. Catching it here means that
// mistake can happen on the dashboard side and the app still does the
// right thing instead of silently granting a stale-password login.
function redirectIfPasswordRecovery() {
  if (window.location.hash.includes('type=recovery')) {
    window.location.href = `reset-password.html${window.location.hash}`;
    return true;
  }
  return false;
}

// The page to come back to after signing in (or after agreeing to the Terms), in the one shape js/login.js
// accepts: a plain page name of this app plus its query (entry.html?id=...), with no leading slash or folder.
// (It used to be sent as "/entry.html", which the sign-in page refuses, so everyone landed on the journal instead.)
function pageToComeBackTo() {
  const here = String(window.location.pathname || '').split('/').pop() + (window.location.search || '');
  return /^[a-z][a-z0-9-]*\.html/i.test(here) ? here : null;
}

// ---------- accounts are for people 18 or older, and the person agrees to the Terms (migration 038) ----------
// VERSION is the "Last updated" date on terms.html and privacy.html and the version in the database
// (current_legal_version()). When the Terms change in a way people must agree to again, all three change together
// (tests/legal-gate.test.mjs fails until they do) and everyone is asked once more on their next visit.
const AteWithMeLegal = (() => {
  const VERSION = '2026-11-07';
  const MIN_AGE = 18;
  const CACHE_PREFIX = 'atewithme:legal-ok:';

  // What the sign-up request carries (the database refuses an account without it).
  function signUpData() {
    return { age_confirmed: true, legal_version: VERSION };
  }

  // Both boxes must be ticked, and only a real "true" counts: anything else (a missing box, a word) is not a tick.
  function checkAnswers(ageTicked, termsTicked) {
    if (ageTicked !== true && termsTicked !== true) {
      return { ok: false, focus: 'age', reason: `Please tick both boxes to continue: that you are ${MIN_AGE} or older, and that you agree to the Terms and the Privacy Policy.` };
    }
    if (ageTicked !== true) {
      return { ok: false, focus: 'age', reason: `8w/me is for people who are ${MIN_AGE} or older. Please confirm your age to continue.` };
    }
    if (termsTicked !== true) {
      return { ok: false, focus: 'terms', reason: 'Please agree to the Terms and the Privacy Policy to continue.' };
    }
    return { ok: true };
  }

  function remember(userId) {
    try { sessionStorage.setItem(CACHE_PREFIX + userId, VERSION); } catch (e) { /* a courtesy to save a request */ }
  }

  // True only when we are sure this person has not yet agreed to this version. If the answer cannot be had (no
  // connection, or the table is not there yet) the person is let through: the gate must never lock people out
  // because of a hiccup, and the database holds the line for new accounts on its own.
  async function needsAgreement(session) {
    const userId = session && session.user && session.user.id;
    if (!userId) return false;
    try { if (sessionStorage.getItem(CACHE_PREFIX + userId) === VERSION) return false; } catch (e) { /* ask */ }
    try {
      const { data, error } = await supabaseClient
        .from('legal_acceptances').select('version').eq('user_id', userId).eq('version', VERSION).limit(1);
      if (error) return false;
      if (data && data.length) { remember(userId); return false; }
      return true;
    } catch (e) {
      return false;
    }
  }

  // The agreement page's one action. Returns { ok: true } or { ok: false, reason }.
  async function accept(ageTicked, termsTicked) {
    const check = checkAnswers(ageTicked, termsTicked);
    if (!check.ok) return check;
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const userId = sessionData && sessionData.session && sessionData.session.user.id;
    if (!userId) return { ok: false, reason: 'You were signed out. Please sign in again.' };
    const { error } = await supabaseClient.rpc('accept_legal_terms', {
      p_version: VERSION, p_age_confirmed: true, p_terms_agreed: true,
    });
    if (error) {
      const text = String(error.message || '');
      if (/legal_version_stale/.test(text)) {
        return { ok: false, reason: 'The Terms were updated while this page was open. Please reload the page, read them again and tick the boxes.' };
      }
      return { ok: false, reason: "We couldn't save that. Check your connection and try again." };
    }
    remember(userId);
    return { ok: true };
  }

  // A disposable-mail address is refused (migration 041): said plainly, before and after asking the auth service.
  const EMAIL_REFUSAL = "That email service can't be used to sign up. Please use your regular email address.";

  // The message for a sign-up the database refused: for want of the confirmation (an out-of-date page), or
  // because the address is from a disposable-mail service.
  function signUpRefusal(error) {
    const said = String((error && error.message) || '');
    if (/legal_confirmation_required/.test(said)) return 'This page is out of date. Please reload it, tick both boxes and try again.';
    if (/email_domain_not_allowed/.test(said)) return EMAIL_REFUSAL;
    return null;
  }

  return { VERSION, MIN_AGE, EMAIL_REFUSAL, signUpData, checkAnswers, needsAgreement, accept, signUpRefusal };
})();

async function requireAuth() {
  if (redirectIfPasswordRecovery()) return null;
  const { data, error } = await supabaseClient.auth.getSession();
  if (error || !data.session) {
    const here = pageToComeBackTo();
    window.location.href = here ? `login.html?redirect=${encodeURIComponent(here)}` : 'login.html';
    return null;
  }
  // Everyone must have agreed to the current Terms and confirmed their age: anyone who has not goes to the
  // agreement page first (and straight back to where they were afterwards). That page itself is exempt.
  if (!/(^|\/)agree(\.html)?$/.test(String(window.location.pathname || ''))) {
    if (await AteWithMeLegal.needsAgreement(data.session)) {
      const here = pageToComeBackTo();
      window.location.href = here ? `agree.html?redirect=${encodeURIComponent(here)}` : 'agree.html';
      return null;
    }
  }
  return data.session;
}

async function currentUserId() {
  const { data } = await supabaseClient.auth.getSession();
  return data.session ? data.session.user.id : null;
}

async function signOut(redirectTo) {
  // The copy of the journal and the photo links this browser keeps for the person go with the session (js/storage.js).
  try { if (typeof AteWithMeStorage !== 'undefined' && AteWithMeStorage.clearLocalCopies) await AteWithMeStorage.clearLocalCopies(); } catch (e) { /* they also expire */ }
  await supabaseClient.auth.signOut();
  window.location.href = redirectTo || 'index.html';
}
