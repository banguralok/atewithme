document.addEventListener('atewithme:ready', () => {
  const stateKicker = document.getElementById('state-kicker');
  const stateHeading = document.getElementById('state-heading');
  const pausedSinceLine = document.getElementById('paused-since-line');
  const stateExplanation = document.getElementById('state-explanation');
  const resumeBtn = document.getElementById('resume-account-btn');
  const resumeStatus = document.getElementById('resume-status');
  const deleteOfferWrap = document.getElementById('delete-offer-wrap');

  const showDeleteBtn = document.getElementById('show-delete-btn');
  const deleteConfirmWrap = document.getElementById('delete-confirm-wrap');
  const deleteConfirmInput = document.getElementById('delete-confirm-input');
  const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  const deleteStatus = document.getElementById('delete-status');

  const GRACE_PERIOD_DAYS = 30;
  const dateLabel = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

  function render() {
    const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
    if (!profile) return;

    if (profile.deletionRequestedAt) {
      const requested = new Date(profile.deletionRequestedAt);
      const eraseOn = new Date(requested.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
      stateKicker.textContent = 'scheduled for deletion';
      stateHeading.textContent = '🗑️ Your Account Will Be Deleted';
      pausedSinceLine.textContent = `Requested ${dateLabel(profile.deletionRequestedAt)} — permanently erased on ${dateLabel(eraseOn.toISOString())} unless you resume before then.`;
      stateExplanation.textContent = "Until then, this behaves like a pause: nobody can find you to start a new share, and entries you've already shared stay with the people you shared them with. Entries nobody else ever saw will be permanently erased on that date. Any entry you'd shared transfers in full — its text, photos and any companion names in it — to the first person you shared that entry with, so what you shared with them never disappears. Sign back in and resume any time before the date above to cancel this completely — nothing is touched until then.";
      resumeBtn.textContent = '▶️ Cancel Deletion & Resume';
      deleteOfferWrap.style.display = 'none';
    } else if (profile.pausedAt) {
      stateKicker.textContent = 'taking a break';
      stateHeading.textContent = '⏸️ Your Account Is Paused';
      pausedSinceLine.textContent = `Paused since ${dateLabel(profile.pausedAt)}.`;
      stateExplanation.textContent = "Nobody can find you to start a new share. Entries you've already shared stay with the people you shared them with. Nothing has been deleted: every entry and photo you've ever logged is exactly where you left it, and resuming makes you findable again.";
      resumeBtn.textContent = '▶️ Resume My Account';
      deleteOfferWrap.style.display = 'block';
    }
  }

  render();

  resumeBtn.addEventListener('click', async () => {
    resumeBtn.disabled = true;
    const ok = await AteWithMeProfile.cancelPauseOrDeletion();
    if (ok) {
      window.location.href = 'entries.html';
    } else {
      resumeBtn.disabled = false;
      resumeStatus.textContent = "⚠️ Couldn't resume your account — check your connection and try again.";
      resumeStatus.classList.add('error');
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
      render();
      deleteConfirmWrap.style.display = 'none';
      deleteStatus.textContent = '';
    } else {
      deleteStatus.textContent = "⚠️ Couldn't request deletion — check your connection and try again.";
      deleteStatus.classList.add('error');
      confirmDeleteBtn.disabled = false;
    }
  });
});
