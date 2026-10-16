// The beta scorecard, inside the app.
//
// Every number here comes from a `security definer` function in
// supabase/migrations/006_admin_insights.sql that gates itself on
// bb_is_admin(). A non-admin who loads this page by typing the URL gets empty
// results from the database, not just a hidden page — the lock is in the
// database, and the check below is only there to explain that politely.
function escapeHtmlInsights(str) {
  const div = document.createElement('div');
  div.textContent = (str === null || str === undefined) ? '' : String(str);
  // innerHTML alone leaves a literal quote mark untouched, which can break
  // out of an HTML attribute (title=/value=/data-*) wherever this text is
  // placed there rather than as plain content — so both quote styles are
  // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function tile(value, label) {
  return `
    <div class="stat-tile">
      <div class="stat-tile-value">${escapeHtmlInsights(value)}</div>
      <div class="stat-tile-label">${escapeHtmlInsights(label)}</div>
    </div>
  `;
}

function table(headers, rows) {
  if (!rows.length) {
    return `<tbody><tr><td class="insights-empty">Nothing recorded yet.</td></tr></tbody>`;
  }
  const head = `<thead><tr>${headers.map((h) => `<th>${escapeHtmlInsights(h)}</th>`).join('')}</tr></thead>`;
  const body = rows.map((cells) => (
    `<tr>${cells.map((c) => `<td>${escapeHtmlInsights(c)}</td>`).join('')}</tr>`
  )).join('');
  return `${head}<tbody>${body}</tbody>`;
}

function dash(value) {
  return (value === null || value === undefined || value === '') ? '—' : value;
}

document.addEventListener('atewithme:ready', async () => {
  const loadingEl = document.getElementById('insights-loading');
  const deniedEl = document.getElementById('insights-denied');
  const bodyEl = document.getElementById('insights-body');
  const errorEl = document.getElementById('insights-error');

  const profile = AteWithMeProfile.get();
  if (!profile || !profile.isAdmin) {
    loadingEl.style.display = 'none';
    deniedEl.style.display = 'block';
    return;
  }

  async function rpc(name) {
    const { data, error } = await supabaseClient.rpc(name);
    if (error) throw error;
    return data || [];
  }

  let overview, retention, funnel, people, weekly, pages;
  try {
    [overview, retention, funnel, people, weekly, pages] = await Promise.all([
      rpc('admin_overview'),
      rpc('admin_retention'),
      rpc('admin_funnel'),
      rpc('admin_people'),
      rpc('admin_weekly'),
      rpc('admin_pages'),
    ]);
  } catch (err) {
    loadingEl.style.display = 'none';
    bodyEl.style.display = 'block';
    errorEl.textContent = `⚠️ Couldn't load the numbers: ${err.message || err}. If this is the first time, run supabase/migrations/006_admin_insights.sql in the Supabase SQL editor.`;
    errorEl.classList.add('error');
    return;
  }

  loadingEl.style.display = 'none';
  bodyEl.style.display = 'block';

  // ---------- headline ----------
  const o = overview[0] || {};
  document.getElementById('insights-overview').innerHTML = [
    tile(dash(o.people), 'People signed up'),
    tile(dash(o.people_with_entries), 'Have logged a meal'),
    tile(dash(o.entries), 'Entries in total'),
    tile(dash(o.entries_last_7), 'Entries this week'),
    tile(dash(o.active_last_7), 'Opened it (7 days)'),
    tile(dash(o.active_last_30), 'Opened it (30 days)'),
  ].join('');

  // ---------- retention ----------
  document.getElementById('insights-retention').innerHTML = retention.map((r) => tile(
    r.pct === null ? '—' : `${r.pct}%`,
    `Back after ${r.window_days} days (${r.returned} of ${r.cohort})`
  )).join('') || tile('—', 'Nobody has been here long enough yet');

  // ---------- funnel ----------
  const top = funnel.length ? Math.max(...funnel.map((f) => Number(f.people) || 0)) : 0;
  document.getElementById('insights-funnel').innerHTML = funnel.map((f) => {
    const count = Number(f.people) || 0;
    const width = top > 0 ? Math.max(4, Math.round((count / top) * 100)) : 4;
    return `
      <div class="insights-bar-row">
        <span class="insights-bar-label">${escapeHtmlInsights(f.step)}</span>
        <span class="insights-bar-track"><span class="insights-bar-fill" style="width: ${width}%;"></span></span>
        <span class="insights-bar-value">${count}</span>
      </div>
    `;
  }).join('') || '<p class="insights-empty">Nothing recorded yet.</p>';

  // ---------- is Share being used? ----------
  // Loaded on its own: this report arrives with migration 021, and the rest of
  // the page should keep working for anyone who has not run it yet.
  const SHARING_LABEL = {
    share_tapped: 'Tapped Share', share_dismissed: 'Closed it without sending',
    entry_shared: 'Sent it', trip_shared: 'Sent it', year_shared: 'Sent it',
    reaction_love: '❤️ Loved it', reaction_yum: '😋 Looks delicious', reaction_want: '🤤 Want to try',
  };
  const SHARING_KIND = { entry: 'A meal', trip: 'A trip', year: 'A year' };
  const sharingNote = document.getElementById('insights-sharing-note');
  try {
    const rows = await rpc('admin_sharing');
    const sum = (test) => rows.filter(test).reduce((n, r) => n + (Number(r.times) || 0), 0);
    const tapped = sum((r) => r.what === 'share_tapped');
    const sent = sum((r) => /_shared$/.test(r.what));
    const closed = sum((r) => r.what === 'share_dismissed');
    const reactions = sum((r) => /^reaction_/.test(r.what));
    document.getElementById('insights-sharing-tiles').innerHTML = [
      tile(tapped, 'Share taps'),
      tile(sent, 'Cards sent'),
      tile(tapped ? `${Math.round((sent / tapped) * 100)}%` : '—', 'Taps that ended in a send'),
      tile(closed, 'Closed without sending'),
      tile(reactions, 'Reactions given'),
    ].join('');
    document.getElementById('insights-sharing').innerHTML = table(
      ['What', 'On', 'Times', 'People'],
      rows.map((r) => [SHARING_LABEL[r.what] || r.what, SHARING_KIND[r.kind] || r.kind, r.times, r.people])
    );
    sharingNote.textContent = tapped === 0
      ? 'Nobody has tapped Share yet. If it stays near zero, a direct Instagram connection is not worth building.'
      : 'Taps are counted when someone presses Share, so the gap between taps and sends is people who changed their mind.';
  } catch (err) {
    document.getElementById('insights-sharing').innerHTML = '';
    sharingNote.textContent = 'To see this, run supabase/migrations/021_reactions.sql in the Supabase SQL editor.';
  }

  // ---------- per person ----------
  document.getElementById('insights-people').innerHTML = table(
    ['Person', 'Entries', 'First', 'Last', 'Days opened', 'Came back, logged nothing', '% pure remember', 'Last seen'],
    people.map((p) => [
      dash(p.name) === '—' ? '(no name set)' : p.name,
      p.entries,
      dash(p.first_entry),
      dash(p.last_entry),
      p.days_opened,
      p.days_opened_without_logging,
      p.pct_pure_remember === null ? '—' : `${p.pct_pure_remember}%`,
      dash(p.last_seen),
    ])
  );

  // ---------- people ----------
  // Loaded separately from the six reports above, so if this one fails it
  // says so on its own instead of taking the whole page down with it.
  const rolesEl = document.getElementById('insights-roles');
  const rolesStatus = document.getElementById('roles-status');

  async function renderPeople() {
    let rows;
    try {
      rows = await rpc('admin_list_roles');
    } catch (err) {
      rolesEl.innerHTML = '';
      rolesStatus.textContent = `⚠️ Couldn't load the list of people. (${err.message || err})`;
      rolesStatus.classList.add('error');
      return;
    }

    if (!rows.length) {
      rolesEl.innerHTML = `<tbody><tr><td class="insights-empty">Nobody has signed up yet.</td></tr></tbody>`;
      return;
    }

    const head = `<thead><tr><th>Person</th><th>Joined</th><th>Entries</th></tr></thead>`;
    const body = rows.map((r) => {
      const name = r.name ? escapeHtmlInsights(r.name) : '(no name set)';
      const admin = r.is_admin ? ' <span class="role-admin-badge">admin</span>' : '';
      return `<tr>
        <td>${name}${admin}</td>
        <td>${escapeHtmlInsights(dash(r.joined))}</td>
        <td>${escapeHtmlInsights(r.entries)}</td>
      </tr>`;
    }).join('');
    rolesEl.innerHTML = `${head}<tbody>${body}</tbody>`;
  }

  renderPeople();

  // ---------- weekly ----------
  document.getElementById('insights-weekly').innerHTML = table(
    ['Week beginning', 'People who opened it', 'Sessions', 'Entries created'],
    weekly.map((w) => [w.week, w.people_opened, w.sessions, w.entries])
  );

  // ---------- pages ----------
  document.getElementById('insights-pages').innerHTML = table(
    ['Page', 'Views', 'People'],
    pages.map((p) => [dash(p.page), p.views, p.people])
  );

  // ---------- pending account deletions ----------
  // Manual for now, on purpose — see supabase/functions/run-scheduled-deletions
  // for why this isn't on a timer yet. Admin-only at the database level too
  // (the function re-checks this itself), so this button is a convenience,
  // not the actual access control.
  const runDeletionsBtn = document.getElementById('run-deletions-btn');
  const deletionsStatus = document.getElementById('deletions-status');
  const deletionsResults = document.getElementById('deletions-results');

  runDeletionsBtn.addEventListener('click', async () => {
    runDeletionsBtn.disabled = true;
    deletionsStatus.classList.remove('error');
    deletionsStatus.textContent = 'Processing...';
    deletionsResults.style.display = 'none';

    const { data, error } = await supabaseClient.functions.invoke('run-scheduled-deletions');
    runDeletionsBtn.disabled = false;

    if (error || !data || !data.ok) {
      deletionsStatus.textContent = `⚠️ Couldn't run the sweep: ${(data && data.error) || (error && error.message) || 'unknown error'}`;
      deletionsStatus.classList.add('error');
      return;
    }

    if (!data.processed) {
      deletionsStatus.textContent = 'Nothing was due — no account has passed its 30-day window yet.';
      return;
    }

    deletionsStatus.textContent = `✅ Processed ${data.processed} account(s).`;
    deletionsResults.style.display = 'table';
    deletionsResults.innerHTML = table(
      ['Account', 'Entries transferred', 'Entries erased', 'Deleted?'],
      data.results.map((r) => [
        r.userId, r.entriesTransferred, r.entriesErased, r.deleted ? '✅' : `⚠️ ${dash(r.error)}`,
      ])
    );
  });
});
