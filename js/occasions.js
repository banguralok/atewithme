// Upcoming-occasion reminders.
//
// On This Day looks backwards — "here's what you ate a year ago today". This
// looks forwards: "your birthday is in three days, and here's what you ate for
// it last time." It runs entirely off the birthday and the anniversary (a month
// and a day each) already saved on the Profile page, so it needs no new table
// and no server.
//
// True push notifications would need a scheduler and Web Push, neither of
// which this app has. An in-app banner is the honest version of the same idea
// — it can only speak when someone opens 8w/me, and it says so by simply
// being part of the page rather than pretending to be a notification.
const AteWithMeOccasions = (() => {
  const LOOKAHEAD_DAYS = 14;
  // Only the person's own birthday and anniversary exist, so two cards at most; the cap is
  // here so that a reminder never turns into a wall someone scrolls past.
  const MAX_CARDS = 3;
  const DISMISSED_KEY = 'atewithme:occasionsDismissed';

  function getDismissed() {
    try {
      return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]'));
    } catch (err) {
      return new Set();
    }
  }

  function dismiss(key) {
    const dismissed = getDismissed();
    dismissed.add(key);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(Array.from(dismissed)));
    } catch (err) {
      // Private browsing can refuse localStorage. The banner simply comes
      // back on the next visit, which is a much smaller problem than a crash.
    }
  }

  // Feb 29 falls back to Mar 1 in a non-leap year, which is what the built-in
  // Date rollover does on its own. Close enough for a reminder.
  function nextOccurrence(monthDay, today) {
    const [m, d] = monthDay.split('-').map(Number);
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let date = new Date(today.getFullYear(), m - 1, d);
    if (date < todayMidnight) date = new Date(today.getFullYear() + 1, m - 1, d);
    return date;
  }

  function daysBetween(from, to) {
    return Math.round((to - from) / 86400000);
  }

  function collectOccasions(profile) {
    const out = [];
    if (!profile) return out;
    if (profile.birthday) {
      out.push({ icon: '🎂', label: 'Your birthday', planTitle: 'Birthday meal', monthDay: monthDayOf(profile.birthday) });
    }
    if (profile.anniversary) {
      out.push({ icon: '💍', label: 'Your anniversary', planTitle: 'Anniversary dinner', monthDay: monthDayOf(profile.anniversary) });
    }
    return out.filter((o) => o.monthDay);
  }

  // The most recent complete meal logged on that same month and day in an
  // earlier year — "what we did last time" is the whole point of the reminder.
  function lastTimeEntry(entries, monthDay) {
    const matches = entries.filter((e) => (
      e.status === 'complete' && e.ateOn && monthDayOf(e.ateOn) === monthDay
    ));
    matches.sort((a, b) => (a.ateOn < b.ateOn ? 1 : -1));
    return matches[0] || null;
  }

  function findUpcoming(profile, entries) {
    const today = new Date();
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const dismissed = getDismissed();

    return collectOccasions(profile)
      .map((occasion) => {
        const date = nextOccurrence(occasion.monthDay, today);
        const daysAway = daysBetween(todayMidnight, date);
        return {
          ...occasion,
          date,
          daysAway,
          key: `${occasion.label}:${date.getFullYear()}`,
          lastTime: lastTimeEntry(entries, occasion.monthDay),
        };
      })
      .filter((o) => o.daysAway >= 0 && o.daysAway <= LOOKAHEAD_DAYS && !dismissed.has(o.key))
      .sort((a, b) => a.daysAway - b.daysAway);
  }

  function whenLabel(daysAway) {
    if (daysAway === 0) return 'Today';
    if (daysAway === 1) return 'Tomorrow';
    return `In ${daysAway} days`;
  }


  // "Plan it" opens Want to Try with the item and the day filled in; nothing is saved until the person taps Add to the List. The day is
  // this year's (or next year's) date of the occasion, in the person's own calendar.
  function planHref(o) {
    const d = o.date;
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return `wishlist.html?plan=${encodeURIComponent(o.planTitle || o.label)}&on=${day}`;
  }

  function render(containerId, profile, entries) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const upcoming = findUpcoming(profile, entries).slice(0, MAX_CARDS);
    if (upcoming.length === 0) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'flex';
    container.innerHTML = upcoming.map((o) => {
      const photo = o.lastTime && o.lastTime.photos && o.lastTime.photos[0];
      const photoLink = photo && (photo.thumbUrl || photo.url);   // a photo with no link (its file is gone) is drawn like no photo, not as an empty box
      const thumb = photoLink
        ? `<img class="on-this-day-photo" src="${escapeHtml(photoLink)}" alt="">`
        : `<div class="on-this-day-photo-placeholder">${escapeHtml(o.icon)}</div>`;

      const meta = o.lastTime
        ? `Last time: ${[o.lastTime.food, o.lastTime.placeName].filter(Boolean).join(' at ')}`
        : 'Nothing logged for it yet — this could be the year.';

      const action = o.lastTime
        ? `<a class="link-pill" href="entry-view.html?id=${encodeURIComponent(o.lastTime.id)}">See it</a>`
        : `<a class="link-pill" href="${escapeHtml(planHref(o))}">Plan it</a>`;

      return `
        <div class="on-this-day-card">
          ${thumb}
          <div class="on-this-day-info">
            <span class="on-this-day-label">${escapeHtml(whenLabel(o.daysAway))}</span>
            <strong>${escapeHtml(o.label)}</strong>
            <span class="on-this-day-meta">${escapeHtml(meta)}</span>
          </div>
          <div class="on-this-day-actions">
            ${action}
            <button type="button" class="dedupe-banner-dismiss" data-dismiss-occasion="${escapeHtml(o.key)}" aria-label="Dismiss this reminder">✕</button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-dismiss-occasion]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dismiss(btn.dataset.dismissOccasion);
        render(containerId, profile, entries);
      });
    });
  }

  return { findUpcoming, render };
})();
