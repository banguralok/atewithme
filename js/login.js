document.addEventListener('DOMContentLoaded', () => {
  // A password-reset link that lands here instead of on reset-password.html
  // (see js/auth.js) would otherwise just sign in silently below — bail out
  // to the real reset flow before anything else runs.
  if (redirectIfPasswordRecovery()) return;

  const emailInput = document.getElementById('login-email');
  const passwordInput = document.getElementById('login-password');
  const passwordWrap = document.getElementById('password-wrap');
  const passwordConfirmWrap = document.getElementById('password-confirm-wrap');
  const passwordConfirmInput = document.getElementById('login-password-confirm');
  const loginBtn = document.getElementById('login-btn');
  const toggleBtn = document.getElementById('toggle-mode-btn');
  const statusEl = document.getElementById('login-status');
  const helpEl = document.getElementById('login-help');
  const forgotPasswordWrap = document.getElementById('forgot-password-wrap');
  const forgotPasswordBtn = document.getElementById('forgot-password-btn');
  const passwordStrengthHint = document.getElementById('password-strength-hint');
  const legalWrap = document.getElementById('legal-confirm-wrap');
  const ageBox = document.getElementById('legal-age');
  const termsBox = document.getElementById('legal-terms');

  AteWithMePwToggle.attach(passwordInput);
  AteWithMePwToggle.attach(passwordConfirmInput);

  let mode = 'password';
  let inviteId = new URLSearchParams(window.location.search).get('invite');
  // Where to go after a sign-in that left the page and came back (Google): the address no longer says, so it is remembered (js/social-login.js).
  let returnRedirect = null;

  // The "redirect" URL param is attacker-controlled (anyone can craft a link
  // with any value here), so it must never be handed to window.location.href
  // as-is — that would let a crafted link send a signed-in visitor straight
  // to another site right after they authenticate. Only a plain, same-site
  // page name from this app is accepted; anything else (a full URL, a
  // "//host" trick, or a non-.html path) falls back to the ordinary page.
  function safeRedirectTarget(raw) {
    if (typeof raw === 'string' && /^[a-z][a-z0-9-]*\.html(?:[?#][^\s]*)?$/i.test(raw)) {
      return raw;
    }
    return 'entries.html';
  }

  // If an invite id is on the URL, claim it right after authenticating — this
  // covers both "brand new signup" and "already had an account, just signed
  // in" with the same call, and works whether or not it resolves to a share
  // (a stale/already-claimed invite just falls back to the normal target).
  // Following an invitation is a request, not access (migration 034): the person lands where they can
  // answer it. A request waiting for them goes to the bell (Accept, Always accept, Decline); only one that
  // is already accepted (they always accept this sender) opens the entry.
  async function resolveRedirect(fallback) {
    if (!inviteId) return fallback;
    const { data } = await supabaseClient.rpc('claim_pending_invites', { p_invite_id: inviteId });
    const rows = data || [];
    // An invitation expires after a while (migration 037): the answer says so, and the next page tells the person.
    if (rows.some((r) => r.share_status === 'expired')) {
      try { sessionStorage.setItem('atewithme:notice', 'invite-expired'); } catch (e) { /* the notice is a courtesy */ }
    }
    const claimed = rows.find((r) => r.claimed_entry_id && r.share_status !== 'expired' && r.share_status !== 'other_email');
    // An invitation sent to an email address works for that address only (migration 040): the answer says so,
    // unless something else was claimed (then the person is taken there and the note would only confuse).
    if (!claimed && !rows.some((r) => r.share_status === 'expired') && rows.some((r) => r.share_status === 'other_email')) {
      try { sessionStorage.setItem('atewithme:notice', 'invite-other-email'); } catch (e) { /* the notice is a courtesy */ }
    }
    if (!claimed) return fallback;
    if (claimed.share_status === 'accepted') return `entry-view.html?id=${encodeURIComponent(claimed.claimed_entry_id)}`;
    if (claimed.share_status === 'pending') return 'notifications.html';
    return fallback;
  }

  function showStatus(message, isError) {
    statusEl.textContent = message;
    statusEl.classList.toggle('error', !!isError);
  }

  // Self-signup replaces invite-by-email for now, while a beta group
  // signs up directly from a shared URL — magic-link invites have a
  // free-tier send-rate limit that can't be worked around on demand.
  // The magic-link mode (setMode('link') / sendLink()) is left intact
  // below, just not reachable from the UI, so it's a one-line change to
  // bring back once invite-by-email is wanted again.
  function setMode(next) {
    mode = next;
    showStatus('', false);
    passwordStrengthHint.textContent = '';
    passwordConfirmInput.value = '';
    passwordConfirmWrap.style.display = mode === 'signup' ? 'block' : 'none';
    // The two boxes are shown only when creating an account, and are always unticked to begin with.
    legalWrap.style.display = mode === 'signup' ? 'block' : 'none';
    ageBox.checked = false;
    termsBox.checked = false;
    forgotPasswordWrap.style.display = mode === 'password' ? 'block' : 'none';
    if (mode === 'password') {
      passwordWrap.style.display = 'block';
      loginBtn.textContent = 'Sign In';
      toggleBtn.textContent = "✨ New here? Create an account";
      helpEl.textContent = 'Sign in with your password.';
    } else if (mode === 'signup') {
      passwordWrap.style.display = 'block';
      loginBtn.textContent = 'Create Account';
      toggleBtn.textContent = '🔑 Already have an account? Sign in';
      helpEl.textContent = `Pick a password (${AteWithMePasswordPolicy.MIN_LENGTH}+ characters) to create your 8w/me account.`;
    } else {
      // link mode — kept for later, not wired to any visible toggle right now.
      passwordWrap.style.display = 'none';
      loginBtn.textContent = '✉️ Send Me a Link';
      toggleBtn.textContent = '🔑 Use my password instead';
      helpEl.textContent = "We'll email a one-time sign-in link — no password needed.";
    }
  }

  passwordInput.addEventListener('input', () => {
    if (mode !== 'signup') return;
    const label = AteWithMePasswordPolicy.strengthLabel(passwordInput.value);
    passwordStrengthHint.textContent = label ? `Strength: ${label}` : '';
  });

  async function forgotPassword() {
    const email = emailInput.value.trim();
    if (!email) {
      showStatus('Enter your email above first, then tap "Forgot your password?" again.', true);
      return;
    }
    forgotPasswordBtn.disabled = true;
    showStatus('', false);
    const redirectTo = `${window.location.origin}${window.location.pathname.replace('login.html', 'reset-password.html')}`;
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
    forgotPasswordBtn.disabled = false;
    if (error) {
      const detail = error.status === 429
        ? "Too many attempts — Supabase's free tier rate-limits these emails. Wait a few minutes and try again."
        : `Couldn't send a reset email (${error.status || '?'}: ${error.message || 'unknown error'}).`;
      showStatus(detail, true);
    } else {
      showStatus('✅ Check your email for a password reset link.', false);
    }
  }

  forgotPasswordBtn.addEventListener('click', forgotPassword);

  // Already signed in? Skip straight past this page.
  // Someone with an authenticator app set up (audit item 12.2) has passed the password only: the code comes next, and only then is
  // the person let in. The box replaces the password fields; "Use a different account" signs the half-signed-in session out.
  const codeStep = document.getElementById('code-step');
  async function showCodeStep() {
    ['password-wrap', 'password-confirm-wrap', 'forgot-password-wrap', 'legal-confirm-wrap'].forEach((id) => { const e = document.getElementById(id); if (e) e.style.display = 'none'; });
    emailInput.closest('.field-group').style.display = 'none';
    document.querySelector('.wizard-actions').style.display = 'none';
    helpEl.textContent = 'One more step: enter the code from your authenticator app.';
    codeStep.style.display = 'block';
    AteWithMeSecondFactor.mountCodePrompt(codeStep, {
      onDone: async () => {
        if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.markActive();
        const params = new URLSearchParams(window.location.search);
        window.location.href = await resolveRedirect(safeRedirectTarget(returnRedirect || params.get('redirect')));
      },
      cancelText: 'Use a different account',
      onCancel: async () => { await supabaseClient.auth.signOut(); window.location.href = 'login.html'; },
    });
  }

  // ---------- Continue with Google (js/social-login.js) ----------
  // The provider has checked the address, so there is nothing to confirm by email. The age and Terms are asked right after, on
  // agree.html, which every signed-in page sends a person to until they have agreed. A brand-new account then goes to set up its profile,
  // as one made with the email form does.
  const socialWrap = document.getElementById('social-signin');
  const socialButtons = Array.from(document.querySelectorAll('[data-social-provider]'));
  function setSocialBusy(busy) { socialButtons.forEach((b) => { b.disabled = busy; }); }

  async function afterSocialSignIn(result) {
    if (result.ignored) return;
    setSocialBusy(false);
    if (!result.ok) { showStatus(result.reason, !result.cancelled); return; }
    returnRedirect = result.context.redirect;
    if (result.context.invite) inviteId = result.context.invite;
    showStatus('Signing you in…', false);
    if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.markActive();
    if (await AteWithMeSecondFactor.needsCode()) { showCodeStep(); return; }
    const target = await resolveRedirect(safeRedirectTarget(returnRedirect));
    let destination = target;
    try {
      const { data: profile } = await supabaseClient.from('profiles').select('name').eq('id', result.session.user.id).maybeSingle();
      if (!profile || !profile.name) destination = `profile.html?welcome=1&next=${encodeURIComponent(target)}`;
    } catch (err) { /* the ordinary page is fine */ }
    window.location.href = destination;
  }

  if (socialWrap && socialButtons.length) {
    socialButtons.forEach((button) => {
      const provider = button.getAttribute('data-social-provider');
      if (!AteWithMeSocial.isEnabled(provider)) return;
      button.addEventListener('click', async () => {
        setSocialBusy(true);
        showStatus('', false);
        const params = new URLSearchParams(window.location.search);
        const started = await AteWithMeSocial.start(provider, { redirect: params.get('redirect'), invite: inviteId });
        if (!started.ok) { showStatus(started.reason, true); }
        // On the website the page is leaving now; in the apps the phone's browser has opened over it. Either way the buttons come back
        // (a person can close that browser, or press Back).
        if (!started.ok || AteWithMeSocial.isNativeApp()) setSocialBusy(false);
      });
    });
    // A button is shown only for a provider the project has switched on, so nothing half set up is ever offered.
    AteWithMeSocial.availableProviders().then((on) => {
      socialButtons.forEach((button) => { if (on.includes(button.getAttribute('data-social-provider'))) { button.hidden = false; socialWrap.hidden = false; } });
    });
    // Back to this page from the browser's history: the buttons work again.
    window.addEventListener('pageshow', (event) => { if (event.persisted) setSocialBusy(false); });
    // The website: the provider sent the person back here with a code in the address.
    const comingBack = AteWithMeSocial.pendingWebCallback();
    if (comingBack) {
      AteWithMeSocial.cleanAddress();
      setSocialBusy(true);
      showStatus('Signing you in…', false);
      AteWithMeSocial.complete(comingBack).then(afterSocialSignIn);
    }
    // The apps: the phone's browser hands the app a link of its own when the person is done.
    AteWithMeSocial.listenForAppLink(afterSocialSignIn);
  }

  supabaseClient.auth.getSession().then(async ({ data }) => {
    if (data.session) {
      if (await AteWithMeSecondFactor.needsCode()) { showCodeStep(); return; }
      const params = new URLSearchParams(window.location.search);
      window.location.href = await resolveRedirect(safeRedirectTarget(params.get('redirect')));
    }
  });

  if (inviteId) {
    setMode('signup');
    helpEl.textContent = "👋 Someone would like to share a food memory with you on 8w/me. Create an account (or sign in) to see their request — you choose whether to accept.";
  } else {
    // Signed out for inactivity (js/idle-timeout.js). The page that was open saved what it held first and
    // asked to come back to itself, so signing in lands exactly where the person was.
    const reason = new URLSearchParams(window.location.search).get('reason');
    const backTo = safeRedirectTarget(new URLSearchParams(window.location.search).get('redirect'));
    const backToEntry = /^entry\.html\?/.test(backTo);
    if (reason === 'idle') {
      showStatus(backToEntry
        ? "You were signed out after 15 minutes of inactivity. Anything you had written is saved (as a draft if the entry was not finished). Sign back in and you will be right back in your entry."
        : "You were signed out after 15 minutes of inactivity. Sign back in to pick up where you left off.", false);
    } else if (reason === 'idle-unsaved') {
      showStatus("You were signed out after 15 minutes of inactivity, and your last change could not be saved before that (no connection?). Sign back in and check your entry.", true);
    }
  }

  async function signInWithPassword() {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) return;

    loginBtn.disabled = true;
    loginBtn.textContent = 'Signing in...';
    showStatus('', false);

    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });

    if (error) {
      showStatus(`Couldn't sign in: ${error.message}`, true);
      loginBtn.disabled = false;
      loginBtn.textContent = 'Sign In';
    } else {
      // Signing in is activity — see js/idle-timeout.js.
      if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.markActive();
      if (await AteWithMeSecondFactor.needsCode()) { showCodeStep(); return; }
      const params = new URLSearchParams(window.location.search);
      window.location.href = await resolveRedirect(safeRedirectTarget(params.get('redirect')));
    }
  }

  async function signUp() {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const confirmPassword = passwordConfirmInput.value;
    if (!email || !password) return;
    const check = AteWithMePasswordPolicy.validate(password, email);
    if (!check.ok) {
      showStatus(check.reason, true);
      return;
    }
    if (password !== confirmPassword) {
      showStatus("Those two passwords don't match.", true);
      return;
    }
    // Both boxes are required (js/auth.js): 18 or older, and the Terms and Privacy Policy. The database refuses
    // an account without them too (migration 038), so this is the friendly version of a rule that cannot be skipped.
    const answers = AteWithMeLegal.checkAnswers(ageBox.checked === true, termsBox.checked === true);
    if (!answers.ok) {
      showStatus(answers.reason, true);
      (answers.focus === 'terms' ? termsBox : ageBox).focus();
      return;
    }

    // A disposable-mail address is refused by the database when the account is made (migration 041); the refusal comes back as
    // 'email_domain_not_allowed' and AteWithMeLegal.signUpRefusal turns it into a plain sentence below. There is deliberately no question
    // asked first: it would have to be a function a signed-out stranger could call, which would let anyone read the blocked list (migration 050).

    loginBtn.disabled = true;
    loginBtn.textContent = 'Creating account...';
    showStatus('', false);

    const { data, error } = await supabaseClient.auth.signUp({ email, password, options: { data: AteWithMeLegal.signUpData() } });

    if (error) {
      showStatus(AteWithMeLegal.signUpRefusal(error) || `Couldn't create that account: ${error.message}`, true);
      loginBtn.disabled = false;
      loginBtn.textContent = 'Create Account';
      return;
    }

    // Supabase doesn't return an error for a duplicate email — to avoid
    // leaking which emails are registered, signUp() instead "succeeds" with
    // a user object that has no identities and no session. Without this
    // check that silently fell through to the success branch below, which
    // is how someone re-signing up with an existing email ended up being
    // told "Account created" and dropped into a stray, empty profile.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setMode('password');
      loginBtn.disabled = false;
      passwordInput.value = '';
      passwordInput.focus();
      showStatus('An account already exists for that email — sign in instead.', true);
      return;
    }

    if (data.session) {
      // No email confirmation required on this project — go straight in.
      if (typeof AteWithMeIdleTimeout !== 'undefined') AteWithMeIdleTimeout.markActive();
      const next = await resolveRedirect('entries.html');
      window.location.href = `profile.html?welcome=1&next=${encodeURIComponent(next)}`;
    } else {
      showStatus('✅ Account created — check your email to confirm before signing in.', false);
      loginBtn.disabled = false;
      loginBtn.textContent = 'Create Account';
    }
  }

  async function sendLink() {
    const email = emailInput.value.trim();
    if (!email) return;

    loginBtn.disabled = true;
    loginBtn.textContent = 'Sending...';
    showStatus('', false);

    const redirectTo = `${window.location.origin}${window.location.pathname.replace('login.html', 'entries.html')}`;

    const { error } = await supabaseClient.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: redirectTo,
      },
    });

    if (error) {
      const detail = error.status === 429
        ? "Too many attempts — Supabase's free tier rate-limits sign-in emails. Wait a few minutes and try again."
        : `Couldn't send a link (${error.status || '?'}: ${error.message || 'unknown error'}). Check the email, or check Supabase's Auth logs for detail.`;
      showStatus(detail, true);
      loginBtn.disabled = false;
      loginBtn.textContent = '✉️ Send Me a Link';
    } else {
      showStatus('✅ Check your email for a sign-in link.', false);
      loginBtn.textContent = '✉️ Link Sent';
    }
  }

  function submit() {
    if (mode === 'password') signInWithPassword();
    else if (mode === 'signup') signUp();
    else sendLink();
  }

  toggleBtn.addEventListener('click', () => setMode(mode === 'password' ? 'signup' : 'password'));
  loginBtn.addEventListener('click', submit);
  [emailInput, passwordInput, passwordConfirmInput].forEach((el) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });
  });
});
