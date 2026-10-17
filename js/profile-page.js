document.addEventListener('atewithme:ready', () => {
  const nameInput = document.getElementById('profile-name');
  const avatarChips = document.querySelectorAll('#avatar-chips .chip');
  const birthdayInput = document.getElementById('profile-birthday');
  const anniversaryInput = document.getElementById('profile-anniversary');
  const homeAddressInput = document.getElementById('profile-home-address');
  const useHomeGeoBtn = document.getElementById('use-home-geo-btn');
  const homeGeoStatus = document.getElementById('home-geo-status');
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

  const familyListEl = document.getElementById('family-list');
  const addFamilyBtn = document.getElementById('add-family-btn');
  const familyForm = document.getElementById('family-form');
  const relationshipChips = document.querySelectorAll('#relationship-chips .chip');
  const relationshipOtherWrap = document.getElementById('relationship-other-wrap');
  const relationshipOtherInput = document.getElementById('relationship-other');
  const familyNameInput = document.getElementById('family-name');
  const familyBirthdayInput = document.getElementById('family-birthday');
  const familyAnniversaryInput = document.getElementById('family-anniversary');
  const cancelFamilyBtn = document.getElementById('cancel-family-btn');
  const saveFamilyBtn = document.getElementById('save-family-btn');

  let selectedAvatar = null;
  let homeCoords = null;
  let familyMembers = [];
  let selectedRelationship = null;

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
        <span>${p.avatar ? escapeHtmlProfile(p.avatar) + ' ' : '👤 '}<strong>${escapeHtmlProfile(p.name || 'Someone')}</strong></span>
        <button type="button" class="btn btn-back" data-untrust="${escapeHtmlProfile(t.userId)}">Ask me each time</button>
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
        <span>${p.avatar ? escapeHtmlProfile(p.avatar) + ' ' : '👤 '}<strong>${escapeHtmlProfile(p.name || 'Someone')}</strong> <span class="field-sublabel">· ${label}</span></span>
        <button type="button" class="btn btn-back" data-unblock="${escapeHtmlProfile(b.userId)}">${b.kind === 'mute' ? 'Unmute' : 'Unblock'}</button>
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

  function resetGeoButton() {
    useHomeGeoBtn.disabled = false;
    useHomeGeoBtn.textContent = '📍 Set From My Current Location';
  }

  useHomeGeoBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      homeGeoStatus.textContent = "Geolocation isn't available here — just type your address instead.";
      return;
    }
    useHomeGeoBtn.disabled = true;
    useHomeGeoBtn.textContent = '📍 Locating...';
    homeGeoStatus.textContent = '';

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        homeCoords = { lat, lon };
        try {
          const data = await reverseGeocodeLookup(lat, lon);
          homeAddressInput.value = shortAddressFromGeocode(data);
          homeGeoStatus.textContent = '📍 Home location set — feel free to edit the address.';
        } catch (e) {
          homeAddressInput.value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
          homeGeoStatus.textContent = "📍 Got your coordinates, but couldn't look up the address.";
        }
        resetGeoButton();
      },
      (err) => {
        const messages = {
          1: "No worries — permission wasn't given, just type your address in below.",
          2: "Couldn't pin your location — just type your address in below.",
          3: "That took too long — just type your address in below.",
        };
        homeGeoStatus.textContent = messages[err && err.code] || "Couldn't get your location — just type your address in below.";
        resetGeoButton();
      },
      { timeout: 10000, maximumAge: 60000 }
    );
  });

  // ---------- Family members ----------

  function renderFamilyList() {
    familyListEl.innerHTML = '';
    familyMembers.forEach((member) => {
      const card = document.createElement('div');
      card.className = 'family-card';
      const relLabel = familyRelationshipLabel(member.relationship);
      const icon = relLabel ? relLabel.split(' ')[0] : '👤';
      const dates = [];
      if (member.birthday) dates.push(`🎂 ${monthDayLabel(member.birthday)}`);
      if (member.anniversary) dates.push(`💍 ${monthDayLabel(member.anniversary)}`);

      card.innerHTML = `
        <div class="family-card-icon">${icon}</div>
        <div class="family-card-info">
          <div class="family-card-name">${escapeHtmlProfile(familyMemberDisplayName(member))}</div>
          <div class="family-card-meta">${escapeHtmlProfile([relLabel.replace(/^[^ ]+ /, ''), ...dates].filter(Boolean).join(' · '))}</div>
        </div>
        <button type="button" class="entry-icon-btn" data-remove="${member.id}" aria-label="Remove ${escapeHtmlProfile(familyMemberDisplayName(member))}">🗑️</button>
      `;
      familyListEl.appendChild(card);
    });

    familyListEl.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        familyMembers = familyMembers.filter((m) => m.id !== btn.dataset.remove);
        renderFamilyList();
      });
    });
  }

  function escapeHtmlProfile(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    // innerHTML alone leaves a literal quote mark untouched, which can break
    // out of an HTML attribute (title=/value=/data-*) wherever this text is
    // placed there rather than as plain content — so both quote styles are
    // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function resetFamilyForm() {
    selectedRelationship = null;
    relationshipChips.forEach((c) => setChipSelected(c, false));
    relationshipOtherWrap.style.display = 'none';
    relationshipOtherInput.value = '';
    familyNameInput.value = '';
    familyBirthdayInput.value = '';
    familyAnniversaryInput.value = '';
  }

  addFamilyBtn.addEventListener('click', () => {
    resetFamilyForm();
    familyForm.style.display = 'block';
    addFamilyBtn.style.display = 'none';
  });

  cancelFamilyBtn.addEventListener('click', () => {
    familyForm.style.display = 'none';
    addFamilyBtn.style.display = 'inline-flex';
  });

  relationshipChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      selectedRelationship = chip.dataset.value;
      relationshipChips.forEach((c) => setChipSelected(c, c.dataset.value === selectedRelationship));
      relationshipOtherWrap.style.display = selectedRelationship === 'other' ? 'block' : 'none';

      // A spouse's anniversary is definitionally the same date already saved
      // on your own profile above — no reason to make you retype it. Only
      // fills a blank field, so it never overwrites something already typed.
      if (selectedRelationship === 'spouse' && !familyAnniversaryInput.value) {
        const myProfile = AteWithMeProfile.get();
        if (myProfile && myProfile.anniversary) {
          familyAnniversaryInput.value = myProfile.anniversary;
        }
      }
    });
  });

  saveFamilyBtn.addEventListener('click', () => {
    if (!selectedRelationship) return;
    const relationship = selectedRelationship === 'other'
      ? (relationshipOtherInput.value.trim() || 'other')
      : selectedRelationship;

    familyMembers.push({
      id: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `f-${Date.now()}`,
      relationship,
      name: familyNameInput.value.trim() || null,
      birthday: familyBirthdayInput.value || null,
      anniversary: familyAnniversaryInput.value || null,
    });

    renderFamilyList();
    familyForm.style.display = 'none';
    addFamilyBtn.style.display = 'inline-flex';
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
    if (profile.birthday) birthdayInput.value = profile.birthday;
    if (profile.anniversary) anniversaryInput.value = profile.anniversary;
    if (profile.homeAddress) homeAddressInput.value = profile.homeAddress;
    if (profile.homeCoords) homeCoords = profile.homeCoords;
    if (profile.familyMembers) familyMembers = profile.familyMembers;
    toggleSharing.checked = !profile.sharingPaused;
    toggleContacts.checked = profile.contactsAccessEnabled !== false;
    toggleAiPhotos.checked = profile.aiPhotoAnalysisEnabled !== false;
    renderFamilyList();
  }

  saveBtn.addEventListener('click', async () => {
    const profile = {
      name: nameInput.value.trim() || null,
      avatar: selectedAvatar,
      birthday: birthdayInput.value || null,
      anniversary: anniversaryInput.value || null,
      homeAddress: homeAddressInput.value.trim() || null,
      homeCoords: homeAddressInput.value.trim() ? homeCoords : null,
      familyMembers,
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
