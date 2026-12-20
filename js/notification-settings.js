// The "Notifications" card on the profile page (js/push.js, migration 054). Hidden unless this device can be offered push: a browser with
// the site's push key set, or an app that has the push plugin. Nothing is asked until the person taps "Turn on". Choices save as they are made.
document.addEventListener('atewithme:ready', async () => {
  const $ = (id) => document.getElementById(id);
  const card = $('notification-settings');
  if (!card || typeof AteWithMePush === 'undefined') return;

  const info = await AteWithMePush.status();
  if (!info.available && !info.needsHomeScreen) return;
  card.hidden = false;

  const note = $('notif-note');
  const enableBtn = $('notif-enable');
  const disableBtn = $('notif-disable');
  const choices = $('notif-choices');
  const saved = $('notif-saved');
  const boxes = { activity: $('notif-activity'), nudges: $('notif-nudges'), memories: $('notif-memories') };
  const startSel = $('notif-quiet-start');
  const endSel = $('notif-quiet-end');
  for (let h = 0; h < 24; h += 1) {
    for (const sel of [startSel, endSel]) { const o = document.createElement('option'); o.value = String(h); o.textContent = AteWithMePush.hourLabel(h); sel.append(o); }
  }

  let prefs = null;
  function say(text, isError) { saved.textContent = text; saved.classList.toggle('error', !!isError); }

  function show(state) {
    enableBtn.hidden = !(state.available && !state.subscribed && state.permission !== 'denied');
    disableBtn.hidden = !state.subscribed;
    choices.hidden = !state.subscribed;
    if (state.needsHomeScreen && !state.available) {
      note.textContent = 'To get notifications on an iPhone, add 8w/me to your Home Screen first (the Share button, then Add to Home Screen), open it from there, and come back here.';
    } else if (state.permission === 'denied') {
      note.textContent = `Notifications are blocked for 8w/me on this device. You can allow them ${AteWithMePush.settingsHint()}.`;
    } else if (state.subscribed) {
      note.textContent = 'Notifications are on for this device. They never show a dish or a name on the lock screen: the details are in the app.';
    } else {
      note.textContent = 'Get a short message on this device when someone shares an entry with you or reacts to one, a gentle reminder now and then to write a meal down, and a memory from this day in an earlier year. Your phone asks first.';
    }
  }

  function fill() {
    for (const [k, box] of Object.entries(boxes)) box.checked = !!prefs[k];
    startSel.value = String(prefs.quietStart);
    endSel.value = String(prefs.quietEnd);
  }

  async function refresh() {
    const state = await AteWithMePush.status();
    show(state);
    if (state.subscribed && !prefs) {
      try { prefs = await AteWithMePush.getPrefs(); fill(); } catch (err) { say("Couldn't load your choices.", true); }
    }
  }

  async function save() {
    if (!prefs) return;
    prefs = { ...prefs, activity: boxes.activity.checked, nudges: boxes.nudges.checked, memories: boxes.memories.checked, quietStart: Number(startSel.value), quietEnd: Number(endSel.value) };
    try { await AteWithMePush.setPrefs(prefs); say('Saved.', false); } catch (err) { say("Couldn't save that. Try again.", true); }
  }
  Object.values(boxes).forEach((b) => b.addEventListener('change', save));
  [startSel, endSel].forEach((s) => s.addEventListener('change', save));

  enableBtn.addEventListener('click', async () => {
    enableBtn.disabled = true;
    say('', false);
    const result = await AteWithMePush.enable();
    enableBtn.disabled = false;
    if (!result.ok) {
      if (result.reason === 'denied') say(`Notifications were blocked. You can allow them ${AteWithMePush.settingsHint()}.`, true);
      else if (result.reason === 'dismissed') say('Nothing was turned on. You can try again any time.', false);
      else say("Couldn't turn notifications on here. Try again in a moment.", true);
    }
    await refresh();
  });
  disableBtn.addEventListener('click', async () => {
    disableBtn.disabled = true;
    const result = await AteWithMePush.disable();
    disableBtn.disabled = false;
    say(result.ok ? 'Notifications are off for this device.' : "Couldn't turn them off. Try again.", !result.ok);
    prefs = null;
    await refresh();
  });

  await refresh();
});
