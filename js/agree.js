// The agreement page (agree.html): confirm the person is 18 or older and agrees to the Terms and the Privacy Policy,
// then send them back to the page they came from. The logic is in js/auth.js (AteWithMeLegal) so that the sign-up
// form and this page cannot disagree about what counts as agreeing. Migration 038 holds the record.
document.addEventListener('atewithme:ready', () => {
  const ageBox = document.getElementById('legal-age');
  const termsBox = document.getElementById('legal-terms');
  const agreeBtn = document.getElementById('agree-btn');
  const signOutBtn = document.getElementById('agree-signout');
  const statusEl = document.getElementById('agree-status');

  // Where to go afterwards: the same rule as the sign-in page's "redirect" (a plain page of this app, never a
  // link to another site), since anyone can craft a link to this page with any value there.
  function backTarget() {
    const raw = new URLSearchParams(window.location.search).get('redirect');
    if (typeof raw === 'string' && /^[a-z][a-z0-9-]*\.html(?:[?#][^\s]*)?$/i.test(raw) && !/^agree\.html/i.test(raw)) return raw;
    return 'entries.html';
  }

  function show(message, isError) {
    statusEl.textContent = message;
    statusEl.classList.toggle('error', !!isError);
  }

  async function agree() {
    const answers = AteWithMeLegal.checkAnswers(ageBox.checked === true, termsBox.checked === true);
    if (!answers.ok) {
      show(answers.reason, true);
      (answers.focus === 'terms' ? termsBox : ageBox).focus();
      return;
    }
    agreeBtn.disabled = true;
    show('', false);
    const result = await AteWithMeLegal.accept(ageBox.checked === true, termsBox.checked === true);
    if (!result.ok) {
      agreeBtn.disabled = false;
      show(result.reason, true);
      return;
    }
    window.location.href = backTarget();
  }

  agreeBtn.addEventListener('click', agree);
  signOutBtn.addEventListener('click', () => signOut());
});
