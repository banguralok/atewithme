// Inviting someone who isn't an 8w/me user yet.
//
// No SMS/email provider and no app-store listing exist for this app (it's a
// PWA), so this module never sends anything itself — it composes the
// message and hands off to the recipient's own Messages/Mail app via
// sms:/mailto: links, the same "hand off to the OS, don't build it
// ourselves" idea already used for the entry share button in
// js/share-card.js. Contact picking itself lives in js/contacts.js (shared
// with tagging a companion from your phone's contacts on entry-who.html) —
// this just asks for one.
const AteWithMeInvite = (() => {
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  }

  // The message names the sender and nothing about the meal: it goes to someone who has not agreed to
  // anything yet, and the dish title could be the unwelcome part (the same rule as the request that
  // arrives in the app). They choose whether to accept after opening the link.
  function buildMessage({ senderName, url }) {
    const who = senderName || 'Someone';
    return `${who} would like to share a food memory with you on 8w/me. Open this link to see the request and accept or decline: ${url}`;
  }

  function isContactPickerSupported() {
    return typeof AteWithMeContacts !== 'undefined' && AteWithMeContacts.isSupported();
  }

  async function pickContact() {
    if (!isContactPickerSupported()) return null;
    const [contact] = await AteWithMeContacts.pick({ multiple: false });
    return contact || null;
  }

  function send({ phone, email, message }) {
    const body = encodeURIComponent(message);
    if (phone) {
      const sep = isIOS() ? '&' : '?';
      window.location.href = `sms:${encodeURIComponent(phone)}${sep}body=${body}`;
    } else if (email) {
      const subject = encodeURIComponent('A food memory on 8w/me');
      window.location.href = `mailto:${encodeURIComponent(email)}?subject=${subject}&body=${body}`;
    }
  }

  return { buildMessage, isContactPickerSupported, pickContact, send };
})();
