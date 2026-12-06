document.addEventListener('atewithme:ready', () => {
  const nameInput = document.getElementById('profile-name');
  const avatarChips = document.querySelectorAll('#avatar-chips .chip');
  // Birthday and anniversary are asked as a month and a day only, never a year. They are kept as the
  // text "MM-DD" here; AteWithMeProfile stores them with a placeholder year (see js/profile.js).
  const birthdayMonth = document.getElementById('profile-birthday-month');
  const birthdayDay = document.getElementById('profile-birthday-day');
  const anniversaryMonth = document.getElementById('profile-anniversary-month');
  const anniversaryDay = document.getElementById('profile-anniversary-day');
  const saveBtn = document.getElementById('save-profile-btn');
  const savedToast = document.getElementById('saved-toast');

  const newPasswordInput = document.getElementById('new-password');
  const newPasswordConfirmInput = document.getElementById('new-password-confirm');
  const setPasswordBtn = document.getElementById('set-password-btn');
  const passwordStatus = document.getElementById('password-status');
  const newPasswordStrengthHint = document.getElementById('new-password-strength-hint');
  AteWithMePwToggle.attach(newPasswordInput);
  AteWithMePwToggle.attach(newPasswordConfirmInput);

  const toggleSharing = document.getElementById('toggle-sharing');
  const toggleContacts = document.getElementById('toggle-contacts');
  const toggleAiPhotos = document.getElementById('toggle-ai-photos');
  const privacyStatus = document.getElementById('privacy-status');

  const pauseAccountBtn = document.getElementById('pause-account-btn');
  const pauseStatus = document.getElementById('pause-status');
  const showDeleteBtn = document.getElementById('show-delete-btn');
  const deleteConfirmWrap = document.getElementById('delete-confirm-wrap');
  const deleteConfirmInput = document.getElementById('delete-confirm-input');
  const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  const deleteStatus = document.getElementById('delete-status');

  let selectedAvatar = null;

  // ---------- Month and day pickers ----------
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];   // 29 for February: 29 February is a real birthday

  function fillMonthDay(monthEl, dayEl) {
    monthEl.innerHTML = '<option value="">Month</option>'
      + MONTH_NAMES.map((name, i) => `<option value="${String(i + 1).padStart(2, '0')}">${name}</option>`).join('');
    dayEl.innerHTML = '<option value="">Day</option>';
    monthEl.addEventListener('change', () => refillDays(monthEl, dayEl));
  }

  // Only the days the chosen month has; a day that no longer exists (31 once April is picked) is cleared.
  function refillDays(monthEl, dayEl) {
    const keep = dayEl.value;
    const count = monthEl.value ? DAYS_IN_MONTH[Number(monthEl.value) - 1] : 0;
    let html = '<option value="">Day</option>';
    for (let d = 1; d <= count; d++) html += `<option value="${String(d).padStart(2, '0')}">${d}</option>`;
    dayEl.innerHTML = html;
    if (keep && Number(keep) <= count) dayEl.value = keep;
  }

  function setMonthDay(monthEl, dayEl, stored) {
    const md = AteWithMeProfile.monthDayOf(stored);
    if (!md) return;
    monthEl.value = md.slice(0, 2);
    refillDays(monthEl, dayEl);
    dayEl.value = md.slice(3, 5);
  }

  // "MM-DD", or null when either half is missing (a month alone is not a date).
  function readMonthDay(monthEl, dayEl) {
    return monthEl.value && dayEl.value ? `${monthEl.value}-${dayEl.value}` : null;
  }

  fillMonthDay(birthdayMonth, birthdayDay);
  fillMonthDay(anniversaryMonth, anniversaryDay);

  function selectAvatar(value) {
    selectedAvatar = value;
    avatarChips.forEach((c) => setChipSelected(c, c.dataset.value === value));
  }

  avatarChips.forEach((chip) => {
    chip.addEventListener('click', () => selectAvatar(chip.dataset.value));
  });

  newPasswordInput.addEventListener('input', () => {
    const label = AteWithMePasswordPolicy.strengthLabel(newPasswordInput.value);
    newPasswordStrengthHint.textContent = label ? `Strength: ${label}` : '';
  });

  setPasswordBtn.addEventListener('click', async () => {
    const password = newPasswordInput.value;
    passwordStatus.classList.remove('error');
    const check = AteWithMePasswordPolicy.validate(password, AteWithMeProfile.get().email);
    if (!check.ok) {
      passwordStatus.textContent = check.reason;
      passwordStatus.classList.add('error');
      return;
    }
    if (password !== newPasswordConfirmInput.value) {
      passwordStatus.textContent = "Those two passwords don't match.";
      passwordStatus.classList.add('error');
      return;
    }
    setPasswordBtn.disabled = true;
    const { error } = await supabaseClient.auth.updateUser({ password });
    setPasswordBtn.disabled = false;
    if (error) {
      passwordStatus.textContent = `Couldn't set password: ${error.message}`;
      passwordStatus.classList.add('error');
    } else {
      passwordStatus.textContent = '✅ Password set — you can use it next time you sign in.';
      newPasswordInput.value = '';
      newPasswordConfirmInput.value = '';
    }
  });

  // ---------- Privacy toggles (each saves itself instantly) ----------

  function showPrivacyStatus(message, isError) {
    privacyStatus.textContent = message;
    privacyStatus.classList.toggle('error', !!isError);
    if (!isError) setTimeout(() => { privacyStatus.textContent = ''; }, 2500);
  }

  async function handleToggle(checkbox, column, valueFromChecked, label) {
    checkbox.disabled = true;
    const ok = await AteWithMeProfile.updateField(column, valueFromChecked(checkbox.checked));
    checkbox.disabled = false;
    if (ok) {
      showPrivacyStatus(`✅ ${label} updated.`);
    } else {
      checkbox.checked = !checkbox.checked; // revert the optimistic toggle
      showPrivacyStatus(`⚠️ Couldn't update ${label.toLowerCase()} — check your connection and try again.`, true);
    }
  }

  toggleSharing.addEventListener('change', () =>
    handleToggle(toggleSharing, 'sharing_paused', (checked) => !checked, 'Sharing'));
  toggleContacts.addEventListener('change', () =>
    handleToggle(toggleContacts, 'contacts_access_enabled', (checked) => checked, 'Contacts access'));
  toggleAiPhotos.addEventListener('change', () =>
    handleToggle(toggleAiPhotos, 'ai_photo_analysis_enabled', (checked) => checked, 'AI photo analysis'));

  // ---------- People you always accept shares from ----------
  const trustedList = document.getElementById('trusted-list');
  const trustedStatus = document.getElementById('trusted-status');

  async function renderTrusted() {
    const trusted = await AteWithMeStorage.listTrusted();
    if (!trusted.length) {
      trustedList.innerHTML = '<p class="field-sublabel">Nobody yet. When someone offers to share a meal, you can choose "Always accept" to add them here.</p>';
      return;
    }
    const people = new Map((await AteWithMeStorage.getDirectoryEntries(trusted.map((t) => t.userId))).map((p) => [p.id, p]));
    trustedList.innerHTML = trusted.map((t) => {
      const p = people.get(t.userId) || {};
      return `<div class="settings-toggle-row" style="align-items:center; justify-content:space-between;">
        <span>${p.avatar ? escapeHtml(p.avatar) + ' ' : '👤 '}<strong>${escapeHtml(p.name || 'Someone')}</strong></span>
        <button type="button" class="btn btn-back" data-untrust="${escapeHtml(t.userId)}">Ask me each time</button>
      </div>`;
    }).join('');
  }
  trustedList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-untrust]');
    if (!btn) return;
    btn.disabled = true;
    const ok = await AteWithMeStorage.stopTrusting(btn.dataset.untrust);
    trustedStatus.classList.toggle('error', !ok);
    trustedStatus.textContent = ok ? '✅ Done. Their next share will ask you first.' : '⚠️ Something went wrong — try again.';
    if (ok) renderTrusted(); else btn.disabled = false;
  });
  renderTrusted();

  // ---------- Blocked & muted people ----------
  // The list a person can undo. Names come from the directory for just these people (a person who
  // has since paused their account is not in it, so they show as "Someone").
  const blockedList = document.getElementById('blocked-list');
  const blockedStatus = document.getElementById('blocked-status');

  async function renderBlocked() {
    const blocks = await AteWithMeStorage.listBlocks();
    if (!blocks.length) {
      blockedList.innerHTML = '<p class="field-sublabel">You have not blocked or muted anyone.</p>';
      return;
    }
    const people = new Map((await AteWithMeStorage.getDirectoryEntries(blocks.map((b) => b.userId))).map((p) => [p.id, p]));
    blockedList.innerHTML = blocks.map((b) => {
      const p = people.get(b.userId) || {};
      const label = b.kind === 'mute' ? 'Muted' : 'Blocked';
      return `<div class="settings-toggle-row" style="align-items:center; justify-content:space-between;">
        <span>${p.avatar ? escapeHtml(p.avatar) + ' ' : '👤 '}<strong>${escapeHtml(p.name || 'Someone')}</strong> <span class="field-sublabel">· ${label}</span></span>
        <button type="button" class="btn btn-back" data-unblock="${escapeHtml(b.userId)}">${b.kind === 'mute' ? 'Unmute' : 'Unblock'}</button>
      </div>`;
    }).join('');
  }
  blockedList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-unblock]');
    if (!btn) return;
    btn.disabled = true;
    const ok = await AteWithMeStorage.unblockUser(btn.dataset.unblock);
    blockedStatus.classList.toggle('error', !ok);
    blockedStatus.textContent = ok ? '✅ Done.' : '⚠️ Something went wrong — try again.';
    if (ok) renderBlocked(); else btn.disabled = false;
  });
  renderBlocked();

  // ---------- Pause / delete account ----------

  // Sign out lives here too because the header's sign-out icon is hidden on a phone (css/style.css, max-width 860px).
  const profileSignOutBtn = document.getElementById('profile-sign-out-btn');
  if (profileSignOutBtn) {
    profileSignOutBtn.addEventListener('click', async () => {
      profileSignOutBtn.disabled = true;
      await signOut();   // js/auth.js: clears this browser's local copies, ends the session, returns to the landing page
    });
  }

  pauseAccountBtn.addEventListener('click', async () => {
    if (!confirm("Pause your account? Nobody will be able to find you to share with, and what you've already shared stays with the people you shared it with. Nothing is deleted, and you can resume any time.")) return;
    pauseAccountBtn.disabled = true;
    const ok = await AteWithMeProfile.updateField('account_paused', true)
      && await AteWithMeProfile.updateField('paused_at', new Date().toISOString());
    if (ok) {
      window.location.href = 'account-paused.html';
    } else {
      pauseAccountBtn.disabled = false;
      pauseStatus.textContent = "⚠️ Couldn't pause your account — check your connection and try again.";
      pauseStatus.classList.add('error');
    }
  });

  showDeleteBtn.addEventListener('click', () => {
    deleteConfirmWrap.style.display = 'block';
    showDeleteBtn.style.display = 'none';
  });

  cancelDeleteBtn.addEventListener('click', () => {
    deleteConfirmWrap.style.display = 'none';
    showDeleteBtn.style.display = 'inline-flex';
    deleteConfirmInput.value = '';
    confirmDeleteBtn.disabled = true;
  });

  deleteConfirmInput.addEventListener('input', () => {
    confirmDeleteBtn.disabled = deleteConfirmInput.value.trim() !== 'DELETE';
  });

  confirmDeleteBtn.addEventListener('click', async () => {
    if (deleteConfirmInput.value.trim() !== 'DELETE') return;
    confirmDeleteBtn.disabled = true;
    deleteStatus.classList.remove('error');
    deleteStatus.textContent = 'Requesting deletion...';

    const ok = await AteWithMeProfile.requestAccountDeletion();
    if (ok) {
      window.location.href = 'account-paused.html';
    } else {
      deleteStatus.textContent = "⚠️ Couldn't request deletion — check your connection and try again.";
      deleteStatus.classList.add('error');
      confirmDeleteBtn.disabled = false;
    }
  });

  // ---------- Load / Save ----------

  function restoreFromProfile() {
    const profile = AteWithMeProfile.get();

    const emailLine = document.getElementById('profile-email-line');
    if (profile && profile.email && emailLine) {
      emailLine.textContent = `Signed in as ${profile.email}`;
    }

    const isFirstTime = new URLSearchParams(window.location.search).get('welcome') === '1';
    if (isFirstTime) {
      const heading = document.getElementById('profile-heading');
      const subhead = document.getElementById('profile-subhead');
      if (heading) heading.textContent = 'Welcome to 8w/me! 👋';
      if (subhead) subhead.textContent = "Let's get your profile set up — pick a name and avatar so people know it's you.";
    }

    if (!profile) return;
    if (profile.name) nameInput.value = profile.name;
    if (profile.avatar) selectAvatar(profile.avatar);
    setMonthDay(birthdayMonth, birthdayDay, profile.birthday);
    setMonthDay(anniversaryMonth, anniversaryDay, profile.anniversary);
    toggleSharing.checked = !profile.sharingPaused;
    toggleContacts.checked = profile.contactsAccessEnabled !== false;
    toggleAiPhotos.checked = profile.aiPhotoAnalysisEnabled !== false;
  }

  saveBtn.addEventListener('click', async () => {
    const profile = {
      name: nameInput.value.trim() || null,
      avatar: selectedAvatar,
      birthday: readMonthDay(birthdayMonth, birthdayDay),
      anniversary: readMonthDay(anniversaryMonth, anniversaryDay),
    };
    saveBtn.disabled = true;
    const ok = await AteWithMeProfile.save(profile);
    saveBtn.disabled = false;
    if (ok) {
      savedToast.classList.add('visible');
      setTimeout(() => savedToast.classList.remove('visible'), 2000);
      const params = new URLSearchParams(window.location.search);
      const wasFirstTime = params.get('welcome') === '1';
      if (wasFirstTime) {
        const next = params.get('next') || 'entries.html';
        setTimeout(() => { window.location.href = next; }, 900);
      }
    } else {
      savedToast.textContent = "⚠️ Couldn't save — check your connection and try again.";
      savedToast.classList.add('visible');
      setTimeout(() => {
        savedToast.classList.remove('visible');
        savedToast.textContent = '🎉 Profile saved!';
      }, 3000);
    }
  });

  restoreFromProfile();
});
