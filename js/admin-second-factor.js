// The "Protect the admin login" card on the Insights page (audit item 12.2). It shows where the admin's second step stands and lets the
// admin set it up and switch the requirement on or off. The requirement itself is enforced by the database (migration 047), not by this
// page: with it on, an admin session that has only typed the password is not an admin to any admin screen or function.
//
// States: the requirement is on; an authenticator app is set up but the requirement is off; nothing is set up yet.
const AteWithMeAdminSecondFactor = (() => {
  const doc = document;
  const make = (tag, props = {}, text) => { const e = doc.createElement(tag); Object.assign(e, props); if (text) e.textContent = text; return e; };

  function say(statusEl, text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', !!isError);
  }

  async function setRequired(on) {
    const { error } = await supabaseClient.rpc('admin_set_second_factor_required', { p_on: on });
    if (!error) return { ok: true };
    const text = String(error.message || '');
    if (/no_authenticator_set_up/.test(text)) return { ok: false, message: 'Set up an authenticator app first.' };
    if (/second_step_required|admin_required/.test(text)) return { ok: false, message: 'Enter the code from your authenticator app first.' };
    return { ok: false, message: "That didn't work. Check your connection and try again." };
  }

  async function render(cardEl) {
    const body = cardEl.querySelector('#admin-2fa-body');
    const sub = cardEl.querySelector('#admin-2fa-sub');
    const status = cardEl.querySelector('#admin-2fa-status');
    const state = await AteWithMeSecondFactor.adminState();
    if (!state) { cardEl.hidden = true; return; }
    cardEl.hidden = false;
    body.textContent = '';
    say(status, '');
    const again = () => render(cardEl);

    if (state.required) {
      sub.textContent = 'On. The admin screens answer only to a sign-in that has passed the code from your authenticator app, so a stolen password alone does nothing.';
      const off = make('button', { type: 'button', className: 'btn-ghost admin-2fa-btn', id: 'admin-2fa-off' }, 'Turn the requirement off');
      off.addEventListener('click', async () => {
        off.disabled = true;
        const r = await setRequired(false);
        if (r.ok) again(); else { say(status, r.message, true); off.disabled = false; }
      });
      body.append(off);
      return;
    }

    if (state.enrolled) {
      sub.textContent = 'Your authenticator app is set up, but the admin screens do not ask for it yet. Turn the requirement on so that a stolen password alone does nothing.';
      const needCode = state.level !== 'aal2';
      const on = make('button', { type: 'button', className: 'btn btn-primary admin-2fa-btn', id: 'admin-2fa-on' }, 'Require the code for the admin screens');
      on.addEventListener('click', async () => {
        if (needCode) {
          body.textContent = '';
          AteWithMeSecondFactor.mountCodePrompt(body, { onDone: async () => { const r = await setRequired(true); if (r.ok) again(); else say(status, r.message, true); }, intro: 'First, prove it is you: type the code from your authenticator app.' });
          return;
        }
        on.disabled = true;
        const r = await setRequired(true);
        if (r.ok) again(); else { say(status, r.message, true); on.disabled = false; }
      });
      body.append(on);
      return;
    }

    sub.textContent = 'Right now a password is all that stands between a stranger and these screens. An authenticator app (Google Authenticator, Authy, 1Password and similar) adds a six-digit code that changes every 30 seconds.';
    const set = make('button', { type: 'button', className: 'btn btn-primary admin-2fa-btn', id: 'admin-2fa-setup' }, 'Set up an authenticator app');
    set.addEventListener('click', async () => {
      set.disabled = true;
      const s = await AteWithMeSecondFactor.startSetup();
      if (!s.ok) { say(status, s.message, true); set.disabled = false; return; }
      body.textContent = '';
      const steps = make('ol', { className: 'admin-2fa-steps' });
      steps.append(make('li', {}, 'Open your authenticator app and add an account by scanning this picture, or by typing the key under it.'),
        make('li', {}, 'Type the six-digit code the app now shows, and press Confirm.'));
      const qr = make('img', { className: 'admin-2fa-qr', width: 180, height: 180, alt: 'A square code to scan with your authenticator app' });
      if (s.qr) qr.src = s.qr;
      const key = make('p', { className: 'field-sublabel' }, 'Or type this key: ');
      key.append(make('code', { id: 'admin-2fa-secret' }, s.secret || ''));
      const input = make('input', { type: 'text', id: 'admin-2fa-code', className: 'text-input', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 14, placeholder: '123 456' });
      input.setAttribute('aria-label', 'Six-digit code from your authenticator app');
      const confirm = make('button', { type: 'button', className: 'btn btn-primary admin-2fa-btn', id: 'admin-2fa-confirm' }, 'Confirm');
      const cancel = make('button', { type: 'button', className: 'wizard-link-start', id: 'admin-2fa-cancel' }, 'Cancel');
      cancel.addEventListener('click', async () => { await AteWithMeSecondFactor.cancelSetup(s.factorId); again(); });
      const submit = async () => {
        confirm.disabled = true; say(status, 'Checking…');
        const r = await AteWithMeSecondFactor.finishSetup(s.factorId, input.value);
        if (r.ok) { say(status, 'Your authenticator app is set up.'); again(); return; }
        say(status, r.message, true); confirm.disabled = false; input.focus();
      };
      confirm.addEventListener('click', submit);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      body.append(steps, qr, key, input, confirm, cancel);
      input.focus();
    });
    body.append(set);
  }

  return { render, setRequired };
})();
