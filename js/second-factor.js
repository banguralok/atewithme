// The second step of signing in: a six-digit code from an authenticator app (audit item 12.2). Used by the sign-in page, the admin
// screens and the "Protect the admin login" card on Insights.
//
// Supabase calls the strength of a session its "assurance level": aal1 is the password alone, aal2 is the password and a code. A person
// who has set up an authenticator app is at aal1 after typing the password and must pass the code step to reach aal2. For ordinary
// people the code step is offered nowhere yet; for an admin the database can be told to insist on aal2 for every admin screen and
// function (migration 047: public.admin_set_second_factor_required), so a stolen password alone does nothing.
const AteWithMeSecondFactor = (() => {
  // Six digits, however they were typed: "123 456", "123-456" and " 123456 " are all 123456. Anything else is not a code.
  function cleanCode(text) {
    const digits = String(text === undefined || text === null ? '' : text).replace(/[\s-]/g, '');
    return /^[0-9]{6}$/.test(digits) ? digits : null;
  }

  const mfa = () => (typeof supabaseClient !== 'undefined' && supabaseClient.auth && supabaseClient.auth.mfa) || null;

  // { current, next } of this session; both null when it cannot be told (then nothing is asked of the person).
  async function level() {
    try {
      const api = mfa();
      if (!api) return { current: null, next: null };
      const { data, error } = await api.getAuthenticatorAssuranceLevel();
      if (error || !data) return { current: null, next: null };
      return { current: data.currentLevel || null, next: data.nextLevel || null };
    } catch (e) { return { current: null, next: null }; }
  }

  // True when the person has set up an authenticator app but this session has not passed the code step yet.
  async function needsCode() {
    const l = await level();
    return l.current === 'aal1' && l.next === 'aal2';
  }

  async function verifiedFactor() {
    const api = mfa();
    if (!api) return null;
    const { data, error } = await api.listFactors();
    if (error || !data) return null;
    return (data.totp || []).find((f) => f.status === 'verified') || null;
  }

  function plainMessage(error) {
    const text = String((error && error.message) || error || '');
    if (/rate|too many|limit/i.test(text)) return 'Too many tries. Wait a minute and try again.';
    if (/invalid|expired|incorrect|mismatch|code/i.test(text)) return "That code didn't work. Use the newest code in your app (it changes every 30 seconds) and try again.";
    return "That didn't work. Check your connection and try again.";
  }

  // Checks a code against the person's authenticator app; on success this session becomes aal2.
  async function verify(rawCode) {
    const code = cleanCode(rawCode);
    if (!code) return { ok: false, message: 'Type the six digits from your authenticator app.' };
    try {
      const factor = await verifiedFactor();
      if (!factor) return { ok: false, message: 'No authenticator app is set up for this account.' };
      const { error } = await mfa().challengeAndVerify({ factorId: factor.id, code });
      if (error) return { ok: false, message: plainMessage(error) };
      return { ok: true };
    } catch (e) { return { ok: false, message: plainMessage(e) }; }
  }

  // Starts setting up an authenticator app: a picture to scan and the same thing as text to type. Any earlier attempt that was never
  // finished is removed first, so a half-done setup never blocks a new one.
  async function startSetup() {
    const api = mfa();
    if (!api) return { ok: false, message: 'Two-step sign-in is not available here.' };
    try {
      const { data: list } = await api.listFactors();
      for (const f of ((list && list.all) || []).filter((x) => x.factor_type === 'totp' && x.status === 'unverified')) {
        await api.unenroll({ factorId: f.id });
      }
      const { data, error } = await api.enroll({ factorType: 'totp', friendlyName: 'Authenticator app' });
      if (error || !data) return { ok: false, message: plainMessage(error) };
      return { ok: true, factorId: data.id, qr: data.totp && data.totp.qr_code, secret: data.totp && data.totp.secret };
    } catch (e) { return { ok: false, message: plainMessage(e) }; }
  }

  // Finishes the setup with the first code; the session becomes aal2.
  async function finishSetup(factorId, rawCode) {
    const code = cleanCode(rawCode);
    if (!code) return { ok: false, message: 'Type the six digits from your authenticator app.' };
    try {
      const { error } = await mfa().challengeAndVerify({ factorId, code });
      if (error) return { ok: false, message: plainMessage(error) };
      return { ok: true };
    } catch (e) { return { ok: false, message: plainMessage(e) }; }
  }

  // Gives up a setup that was started but not finished: the unfinished authenticator is removed.
  async function cancelSetup(factorId) {
    try {
      if (factorId) await mfa().unenroll({ factorId });
      return { ok: true };
    } catch (e) { return { ok: false, message: plainMessage(e) }; }
  }

  // Removes the authenticator app (needs a session that has passed the code step).
  async function removeFactor() {
    try {
      const factor = await verifiedFactor();
      if (!factor) return { ok: true };
      const { error } = await mfa().unenroll({ factorId: factor.id });
      return error ? { ok: false, message: plainMessage(error) } : { ok: true };
    } catch (e) { return { ok: false, message: plainMessage(e) }; }
  }

  // What the database says about the admin's second step: { required, enrolled, level }, or null for someone who is not on the admin list.
  async function adminState() {
    try {
      const { data, error } = await supabaseClient.rpc('admin_second_factor_state');
      if (error) return null;
      const row = Array.isArray(data) ? data[0] : data;
      return row ? { required: !!row.required, enrolled: !!row.enrolled, level: row.level || 'aal1' } : null;
    } catch (e) { return null; }
  }

  // An admin who must give a code before the admin screens will answer: on the admin list, the switch is on, and this session has not.
  async function adminNeedsCode() {
    const s = await adminState();
    return !!(s && s.required && s.level !== 'aal2');
  }

  // Draws the "enter your code" box into `container` and calls onDone() when the code was right.
  function mountCodePrompt(container, { onDone, intro, cancelText, onCancel } = {}) {
    container.textContent = '';
    const doc = container.ownerDocument;
    const make = (tag, props = {}, text) => { const e = doc.createElement(tag); Object.assign(e, props); if (text) e.textContent = text; return e; };
    const p = make('p', { className: 'field-sublabel' }, intro || 'Open your authenticator app and type the six-digit code for 8w/me.');
    const input = make('input', { type: 'text', id: 'second-factor-code', className: 'text-input', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 14, placeholder: '123 456' });
    input.setAttribute('aria-label', 'Six-digit code from your authenticator app');
    const status = make('p', { className: 'upload-status' });
    status.setAttribute('role', 'status');
    const button = make('button', { type: 'button', className: 'btn btn-primary', id: 'second-factor-verify' }, 'Verify');
    const row = make('div', { className: 'second-factor-row' });
    row.append(button);
    if (onCancel) {
      const cancel = make('button', { type: 'button', className: 'wizard-link-start', id: 'second-factor-cancel' }, cancelText || 'Cancel');
      cancel.addEventListener('click', onCancel);
      row.append(cancel);
    }
    container.append(p, input, status, row);
    async function submit() {
      button.disabled = true; status.classList.remove('error'); status.textContent = 'Checking…';
      const r = await verify(input.value);
      if (r.ok) { status.textContent = 'Verified.'; if (onDone) onDone(); return; }
      status.textContent = r.message; status.classList.add('error'); button.disabled = false; input.focus();
    }
    button.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    input.focus();
  }

  return { cleanCode, level, needsCode, verify, startSetup, finishSetup, cancelSetup, removeFactor, adminState, adminNeedsCode, mountCodePrompt };
})();
