document.addEventListener('bitebook:ready', () => {
  const pausedSinceLine = document.getElementById('paused-since-line');
  const resumeBtn = document.getElementById('resume-account-btn');
  const resumeStatus = document.getElementById('resume-status');

  const showDeleteBtn = document.getElementById('show-delete-btn');
  const deleteConfirmWrap = document.getElementById('delete-confirm-wrap');
  const deleteConfirmInput = document.getElementById('delete-confirm-input');
  const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  const deleteStatus = document.getElementById('delete-status');

  const profile = (typeof BiteBookProfile !== 'undefined') ? BiteBookProfile.get() : null;
  if (profile && profile.pausedAt) {
    const since = new Date(profile.pausedAt);
    pausedSinceLine.textContent = `Paused since ${since.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.`;
  }

  resumeBtn.addEventListener('click', async () => {
    resumeBtn.disabled = true;
    const ok = await BiteBookProfile.updateField('account_paused', false)
      && await BiteBookProfile.updateField('paused_at', null);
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
    deleteStatus.textContent = 'Deleting your account...';

    const result = await BiteBookProfile.deleteAccount();
    if (result.ok) {
      await supabaseClient.auth.signOut();
      window.location.href = 'index.html?deleted=1';
    } else {
      deleteStatus.textContent = `⚠️ Couldn't delete your account: ${result.error}`;
      deleteStatus.classList.add('error');
      confirmDeleteBtn.disabled = false;
    }
  });
});
