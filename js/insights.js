// The beta scorecard, inside the app.
//
// Every number here comes from a `security definer` function in
// supabase/migrations/006_admin_insights.sql that gates itself on
// bb_is_admin(). A non-admin who loads this page by typing the URL gets empty
// results from the database, not just a hidden page — the lock is in the
// database, and the check below is only there to explain that politely.

function tile(value, label) {
  return `
    <div class="stat-tile">
      <div class="stat-tile-value">${escapeHtml(value)}</div>
      <div class="stat-tile-label">${escapeHtml(label)}</div>
    </div>
  `;
}

function table(headers, rows) {
  if (!rows.length) {
    return `<tbody><tr><td class="insights-empty">Nothing recorded yet.</td></tr></tbody>`;
  }
  const head = `<thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
  const body = rows.map((cells) => (
    `<tr>${cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`
  )).join('');
  return `${head}<tbody>${body}</tbody>`;
}

function dash(value) {
  return (value === null || value === undefined || value === '') ? '—' : value;
}

// What the "last runs" line on the deletions section says, from the run log
// (admin_last_job_runs, newest first). Pure on purpose, so it is tested without a page.
// The daily run is due at 00:00 UTC, so 26 hours of silence means it did not run.
const DAILY_RUN_STALE_HOURS = 26;
function describeDeletionRuns(runs, nowMs) {
  const cron = (runs || []).filter((r) => r.triggered_by === 'cron' && !r.dry_run);
  if (!cron.length) {
    return { text: 'No automatic run has reported in yet. The first is scheduled for 00:00 UTC.', warn: false };
  }
  const last = cron[0];
  const when = new Date(last.started_at);
  const stamp = `${when.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const ageHours = (nowMs - when.getTime()) / 3600000;
  if (last.ok === false) {
    return { text: `⚠️ The last automatic run (${stamp}) failed: ${last.error || 'unknown error'}. Use Process Due Deletions to run it by hand.`, warn: true };
  }
  if (ageHours > DAILY_RUN_STALE_HOURS) {
    return { text: `⚠️ The last automatic run was ${stamp}, over ${DAILY_RUN_STALE_HOURS} hours ago. The daily run has not reported in. Use Process Due Deletions to run it by hand.`, warn: true };
  }
  if (last.finished_at === null || last.finished_at === undefined) {
    return { text: `Automatic run started ${stamp} and has not finished yet.`, warn: false };
  }
  const due = last.due || 0;
  const done = last.processed || 0;
  return { text: `✅ Last automatic run: ${stamp}. ${due ? `${done} of ${due} due account(s) erased.` : 'Nothing was due.'}`, warn: false };
}

// What the AI model line at the top says, from the run log's "ai-model" lines (newest first; migration 048): nothing while the model is
// fine, a warning from the first failure until a line says it answers again. Pure on purpose, so it is tested without a page.
function describeAiModel(runs) {
  const last = (runs || [])[0];
  if (!last || last.ok !== false) return null;
  const since = `${new Date(last.started_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return `⚠️ The AI helper has a problem with its model (since ${since}). ${last.error || ''} Fix it by changing GEMINI_MODEL in Supabase › Edge Functions › gemini-proxy › Secrets (no deploy needed); this line clears itself once the model answers again.`.replace(/\s+/g, ' ').trim();
}

// Signs of abuse (migration 041): one line per flag the database raised.
const ABUSE_KIND_LABEL = {
  share_burst: 'Many shares at once',
  invite_burst: 'Many invitations at once',
  entry_burst: 'Many entries at once',
  new_account_burst: 'Many new accounts from one email domain',
  report_target: 'Reported by several people',
  block_target: 'Blocked by several people',
};
function describeAbuseSignal(row) {
  const when = row && row.latest ? `${String(row.latest).slice(0, 16).replace('T', ' ')} UTC` : '';
  return [ABUSE_KIND_LABEL[row.kind] || row.kind, dash(row.subject), dash(row.detail), when];
}

// What admins did (migration 042): a sentence for each kind of action, the raw action when it is a new one.
const AUDIT_ACTION_LABEL = {
  'role.insert': 'Set a role', 'role.update': 'Changed a role', 'role.delete': 'Removed a role',
  'admin.added': 'Made someone an admin', 'admin.removed': 'Removed an admin',
  'limit.changed': 'Changed a limit', 'email_domain.blocked': 'Blocked an email domain', 'email_domain.unblocked': 'Unblocked an email domain',
  'report.actioned': 'Acted on a report', 'report.dismissed': 'Dismissed a report',
  'sharing.paused_by_other': 'Paused someone\'s sharing', 'sharing.resumed_by_other': 'Resumed someone\'s sharing',
  'deletion_run.manual': 'Ran account deletions by hand', 'deletion_run.preview': 'Previewed account deletions',
};
function describeAuditRow(row) {
  const when = row && row.at ? `${String(row.at).slice(0, 16).replace('T', ' ')} UTC` : '';
  const who = row.actor ? (row.actor_name || `${String(row.actor).slice(0, 8)}…`) : 'Database';
  const d = row.detail && typeof row.detail === 'object' ? row.detail : {};
  let detail = '';
  if (row.action === 'role.insert' || row.action === 'role.update' || row.action === 'role.delete') detail = `${dash(d.role)}${d.was ? ` (was ${d.was})` : ''}`;
  else if (row.action === 'limit.changed') {
    const part = (o) => (o ? ['enabled', 'per_hour', 'per_day', 'new_account_per_day', 'days'].filter((k) => o[k] !== null && o[k] !== undefined).map((k) => `${k.replace(/_/g, ' ')} ${o[k]}`).join(', ') : '');
    detail = `${part(d.was)} → ${part(d.now)}`;
  } else if (Object.keys(d).length) detail = JSON.stringify(d).slice(0, 120);
  return [when, who, AUDIT_ACTION_LABEL[row.action] || row.action, dash(row.subject), detail];
}


// ---------- sections and pages (pure, so they are tested without a page) ----------
const INSIGHTS_PAGE_SIZE = 25;
const SECTION_FRESH_MS = 60000;

// The section named in the address (#people), or the first one when it is missing or unknown.
function sectionFromHash(hash, known, fallback) {
  const name = String(hash || '').replace(/^#/, '');
  return known.includes(name) ? name : (fallback || known[0]);
}
// A section opened again within a minute of loading shows what it has; a missing time means it never loaded.
function sectionIsFresh(loadedAtMs, nowMs, ttlMs = SECTION_FRESH_MS) {
  return typeof loadedAtMs === 'number' && nowMs - loadedAtMs >= 0 && nowMs - loadedAtMs < ttlMs;
}
// The next slice of a list shown a page at a time: what is visible now, and how many rows are still hidden.
function pageSlice(rows, shown, size = INSIGHTS_PAGE_SIZE) {
  const upto = Math.min(rows.length, Math.max(0, shown) + size);
  return { visible: rows.slice(0, upto), shown: upto, left: rows.length - upto };
}
// Draws a table 25 rows at a time with a "Show more" button under it. rowsHtml are finished <tr> strings.
function renderPagedHtml(tableEl, head, rowsHtml, key) {
  const wrap = tableEl.closest('.insights-table-wrap') || tableEl;
  let btn = wrap.parentNode.querySelector(`[data-more="${key}"]`);
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'btn-ghost insights-more'; btn.dataset.more = key;
    wrap.after(btn);
  }
  let shown = 0;
  const draw = () => {
    const p = pageSlice(rowsHtml, shown);
    shown = p.shown;
    tableEl.innerHTML = p.visible.length ? `${head}<tbody>${p.visible.join('')}</tbody>` : `<tbody><tr><td class="insights-empty">Nothing recorded yet.</td></tr></tbody>`;
    btn.hidden = p.left <= 0;
    btn.textContent = `Show ${Math.min(p.left, INSIGHTS_PAGE_SIZE)} more (${p.left} not shown yet)`;
  };
  btn.onclick = draw;
  draw();
}
function renderPaged(tableEl, headers, rows, key) {
  const head = `<thead><tr>${headers.map((x) => `<th>${escapeHtml(x)}</th>`).join('')}</tr></thead>`;
  renderPagedHtml(tableEl, head, rows.map((cells) => `<tr>${cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`), key);
}

document.addEventListener('atewithme:ready', async () => {
  const loadingEl = document.getElementById('insights-loading');
  const deniedEl = document.getElementById('insights-denied');
  const bodyEl = document.getElementById('insights-body');
  const errorEl = document.getElementById('insights-error');

  const profile = AteWithMeProfile.get();
  if (!profile || !profile.isAdmin) {
    loadingEl.style.display = 'none';
    // An admin who has only typed the password, while the second step is required: ask for the code instead of saying "not your page".
    if (await AteWithMeSecondFactor.adminNeedsCode()) {
      document.getElementById('admin-code-step').style.display = 'block';
      AteWithMeSecondFactor.mountCodePrompt(document.getElementById('admin-code-host'), { onDone: () => window.location.reload() });
      return;
    }
    deniedEl.style.display = 'block';
    return;
  }

  AteWithMeAdminSecondFactor.render(document.getElementById('admin-2fa'));

  async function rpc(name) {
    const { data, error } = await supabaseClient.rpc(name);
    if (error) throw error;
    return data || [];
  }

  // Nothing is fetched here: each section (see the router at the end) fetches its own numbers when it is opened,
  // so signing in costs the overview and nothing else.
  loadingEl.style.display = 'none';
  bodyEl.style.display = 'block';

  // ---------- headline ----------
  async function loadOverview() {
    const overview = await rpc('admin_overview');
    const o = overview[0] || {};
    document.getElementById('insights-overview').innerHTML = [
      tile(dash(o.people), 'People signed up'),
      tile(dash(o.people_with_entries), 'Have logged a meal'),
      tile(dash(o.entries), 'Entries in total'),
      tile(dash(o.entries_last_7), 'Entries this week'),
      tile(dash(o.active_last_7), 'Opened it (7 days)'),
      tile(dash(o.active_last_30), 'Opened it (30 days)'),
    ].join('');
  }

  // ---------- retention and funnel ----------
  async function loadRetentionFunnel() {
    const [retention, funnel] = await Promise.all([rpc('admin_retention'), rpc('admin_funnel')]);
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
          <span class="insights-bar-label">${escapeHtml(f.step)}</span>
          <span class="insights-bar-track"><span class="insights-bar-fill" style="width: ${width}%;"></span></span>
          <span class="insights-bar-value">${count}</span>
        </div>
      `;
    }).join('') || '<p class="insights-empty">Nothing recorded yet.</p>';
  }

  // ---------- is Share being used? ----------
  async function loadSharing() {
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
  }

  // ---------- per person ----------
  async function loadPeopleStats() {
    const people = await rpc('admin_people');
    renderPaged(document.getElementById('insights-people'),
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
      ]), 'people');
  }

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
      const name = r.name ? escapeHtml(r.name) : '(no name set)';
      const admin = r.is_admin ? ' <span class="role-admin-badge">admin</span>' : '';
      return `<tr>
        <td>${name}${admin}</td>
        <td>${escapeHtml(dash(r.joined))}</td>
        <td>${escapeHtml(r.entries)}</td>
      </tr>`;
    });
    renderPagedHtml(rolesEl, head, body, 'roles');
  }

  // ---------- weekly ----------
  async function loadWeekly() {
    const weekly = await rpc('admin_weekly');
    document.getElementById('insights-weekly').innerHTML = table(
      ['Week beginning', 'People who opened it', 'Sessions', 'Entries created'],
      weekly.map((w) => [w.week, w.people_opened, w.sessions, w.entries])
    );
  }

  // ---------- pages ----------
  async function loadPages() {
    const pages = await rpc('admin_pages');
    document.getElementById('insights-pages').innerHTML = table(
      ['Page', 'Views', 'People'],
      pages.map((p) => [dash(p.page), p.views, p.people])
    );
  }

  // ---------- pending account deletions ----------
  // The real erasure now runs by itself every day at 00:00 UTC (migration 029); these two buttons
  // are the manual fallback. Admin-only at the database level too (the function re-checks this
  // itself), so the buttons are a convenience, not the actual access control.
  const runDeletionsBtn = document.getElementById('run-deletions-btn');
  const previewDeletionsBtn = document.getElementById('preview-deletions-btn');
  const deletionsStatus = document.getElementById('deletions-status');
  const deletionsResults = document.getElementById('deletions-results');
  const lastRunEl = document.getElementById('deletions-lastrun');

  async function refreshLastRuns() {
    try {
      const { data, error } = await supabaseClient.rpc('admin_last_job_runs');
      if (error) throw error;
      const said = describeDeletionRuns(data || [], Date.now());
      lastRunEl.textContent = said.text;
      lastRunEl.classList.toggle('error', said.warn);
    } catch (e) {
      lastRunEl.textContent = 'Could not load the run history.';
      lastRunEl.classList.add('error');
    }
  }

  // the AI model's health, shown only when something is wrong (audit item 8.5); loaded with the overview
  async function loadAiModelStatus() {
    try {
      const { data, error } = await supabaseClient.rpc('admin_last_job_runs', { p_job: 'ai-model' });
      const said = error ? null : describeAiModel(data || []);
      const box = document.getElementById('ai-model-status');
      if (box && said) { box.textContent = said; box.hidden = false; }
    } catch (e) { /* the line is a courtesy: no line if it cannot be read */ }
  }

  function setBusy(busy) {
    runDeletionsBtn.disabled = busy;
    previewDeletionsBtn.disabled = busy;
  }

  async function callSweep(dryRun) {
    setBusy(true);
    deletionsStatus.classList.remove('error');
    deletionsStatus.textContent = dryRun ? 'Checking...' : 'Processing...';
    deletionsResults.style.display = 'none';

    const { data, error } = await supabaseClient.functions.invoke('run-scheduled-deletions', { body: { dryRun } });
    setBusy(false);
    refreshLastRuns();

    if (error || !data || !data.ok) {
      // A refusal (403 not an admin, 409 a run already going) arrives as an error whose body holds
      // the function's own words; show those rather than a generic "non-2xx".
      let detail = data && data.error;
      if (!detail && error && error.context && typeof error.context.json === 'function') {
        try { detail = (await error.context.json()).error; } catch (e) { /* no readable body */ }
      }
      deletionsStatus.textContent = `⚠️ Couldn't run the sweep: ${detail || (error && error.message) || 'unknown error'}`;
      deletionsStatus.classList.add('error');
      return;
    }

    if (dryRun) {
      if (!data.due) {
        deletionsStatus.textContent = 'Preview: nothing is due — no account has passed its 30-day window yet. Nothing was changed.';
        return;
      }
      deletionsStatus.textContent = `Preview: ${data.due} account(s) are due and would be erased${data.remaining ? ` (${data.remaining} more would wait for the next run)` : ''}. Nothing was changed.`;
      deletionsResults.style.display = 'table';
      deletionsResults.innerHTML = table(
        ['Account', 'Asked to delete on'],
        data.wouldProcess.map((r) => [r.userId, r.requestedAt])
      );
      return;
    }

    if (!data.processed) {
      deletionsStatus.textContent = 'Nothing was due — no account has passed its 30-day window yet.';
      return;
    }

    deletionsStatus.textContent = `✅ Processed ${data.processed} account(s).${data.remaining ? ` ${data.remaining} more are waiting for the next run.` : ''}`;
    deletionsResults.style.display = 'table';
    deletionsResults.innerHTML = table(
      ['Account', 'Entries transferred', 'Entries erased', 'Deleted?'],
      data.results.map((r) => [
        r.userId, r.entriesTransferred, r.entriesErased, r.deleted ? '✅' : `⚠️ ${dash(r.error)}`,
      ])
    );
  }

  runDeletionsBtn.addEventListener('click', () => callSweep(false));
  previewDeletionsBtn.addEventListener('click', () => callSweep(true));

  // ---------- reports ----------
  // What people have reported (migration 031). Admin only at the database level too.
  const reportsEl = document.getElementById('insights-reports');
  const reportsStatus = document.getElementById('reports-status');
  const REASON_LABELS = { spam: 'Spam or unwanted', harassment: 'Harassment or bullying', inappropriate: 'Inappropriate or offensive', other: 'Something else' };

  async function renderReports() {
    let list = [];
    try { list = await AteWithMeStorage.listReports(); } catch (e) { list = []; }
    if (!list.length) {
      reportsEl.innerHTML = '<table class="insights-table"><tbody><tr><td class="insights-empty">No reports yet.</td></tr></tbody></table>';
      return;
    }
    const rows = list.map((r) => {
      const when = String(r.created_at || '').slice(0, 10);
      const closed = r.status === 'dismissed' || r.status === 'actioned';
      const state = !closed
        ? `<button type="button" class="btn-ghost" data-report="${escapeHtml(r.id)}" data-action="dismiss" style="padding: 6px 14px; border-radius: 999px; cursor: pointer;">Dismiss</button>
           <button type="button" class="btn-ghost" data-report="${escapeHtml(r.id)}" data-action="pause_sharing" style="padding: 6px 14px; border-radius: 999px; cursor: pointer;">Pause their sharing</button>`
        : (r.status === 'actioned' ? '✅ Sharing paused' : 'Dismissed');
      return `<tr>
        <td>${escapeHtml(when)}</td>
        <td>${escapeHtml(REASON_LABELS[r.reason] || r.reason)}</td>
        <td>${escapeHtml(r.reporter_name)} reported ${escapeHtml(r.reported_name)}</td>
        <td>${escapeHtml(dash(r.note))}</td>
        <td>${state}</td>
      </tr>`;
    }).join('');
    reportsEl.innerHTML = `<table class="insights-table"><thead><tr><th>Date</th><th>Reason</th><th>Who</th><th>Their note</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  reportsEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-report]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'pause_sharing' && !window.confirm("Pause this person's sharing? They will not be able to share with anyone, or be found in the picker, until sharing is switched back on. Their own journal is untouched.")) return;
    btn.disabled = true;
    const ok = await AteWithMeStorage.resolveReport(btn.dataset.report, action);
    reportsStatus.classList.toggle('error', !ok);
    reportsStatus.textContent = ok ? '✅ Done.' : '⚠️ Something went wrong — try again.';
    renderReports();
  });

  // ---------- signs of abuse, and what admins did ----------
  // Loaded on their own, like the sharing report: they arrive with migrations 041 and 042, and the rest of the page
  // keeps working for anyone who has not run them yet.
  async function loadAbuse() {
    const abuseEl = document.getElementById('insights-abuse');
    const abuseStatus = document.getElementById('abuse-status');
    try {
      const signals = await rpc('admin_abuse_signals');
      abuseEl.innerHTML = signals.length
        ? table(['What', 'Who or what', 'Detail', 'Latest'], signals.map(describeAbuseSignal))
        : '<tbody><tr><td class="insights-empty">Nothing looks wrong right now.</td></tr></tbody>';
    } catch (err) {
      abuseEl.innerHTML = '';
      abuseStatus.textContent = '⚠️ Could not load the signs of abuse (is migration 041 applied?).';
      abuseStatus.classList.add('error');
    }
  }

  async function loadAudit() {
    const auditEl = document.getElementById('insights-audit');
    try {
      const { data, error } = await supabaseClient.rpc('admin_list_audit_log', { p_limit: 100 });
      if (error) throw error;
      renderPaged(auditEl, ['When', 'Who', 'What', 'About', 'Detail'], (data || []).map(describeAuditRow), 'audit');
    } catch (err) {
      auditEl.innerHTML = '<tbody><tr><td class="insights-empty">Could not load the record (is migration 042 applied?).</td></tr></tbody>';
    }
  }

  // ---------- the sections ----------
  // Each section fetches only when it is opened, and a section opened again within a minute shows what it already has
  // (the Refresh button always asks again). Pages of 25 rows are shown from what one call returned; the database still
  // answers with the whole list, and its own paged calls are the next step (ADMIN_INSIGHTS_DESIGN.md).
  const SECTIONS = {
    overview: [loadOverview, loadAiModelStatus],
    growth: [loadRetentionFunnel, loadWeekly],
    people: [renderPeople, loadPeopleStats],
    usage: [loadSharing, loadPages],
    safety: [renderReports, loadAbuse],
    accounts: [refreshLastRuns],
    audit: [loadAudit],
  };
  const sectionNames = Object.keys(SECTIONS);
  const loadedAt = {};
  let current = null;

  function stamp(name) {
    const el = document.querySelector(`#panel-${name} .insights-updated`);
    if (el && loadedAt[name]) el.textContent = `Updated ${new Date(loadedAt[name]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  async function openSection(name, force) {
    const panel = document.getElementById(`panel-${name}`);
    if (!panel) return;
    current = name;
    document.querySelectorAll('.insights-panel').forEach((p) => { p.hidden = p !== panel; });
    document.querySelectorAll('.insights-tab').forEach((t) => {
      const on = t.dataset.section === name;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    if (!force && sectionIsFresh(loadedAt[name], Date.now())) { stamp(name); return; }
    const errBox = panel.querySelector('.insights-panel-error');
    errBox.hidden = true; errBox.classList.remove('error');
    const results = await Promise.allSettled(SECTIONS[name].map((fn) => fn()));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      errBox.textContent = `⚠️ Couldn't load this part: ${(failed.reason && failed.reason.message) || failed.reason}`;
      errBox.classList.add('error'); errBox.hidden = false;
    } else {
      loadedAt[name] = Date.now();
      stamp(name);
    }
  }

  document.querySelectorAll('.insights-refresh').forEach((btn) => btn.addEventListener('click', () => { if (current) openSection(current, true); }));
  const tabs = Array.from(document.querySelectorAll('.insights-tab'));
  tabs.forEach((tab, i) => tab.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus(); window.location.hash = next.dataset.section;
  }));
  window.addEventListener('hashchange', () => openSection(sectionFromHash(window.location.hash, sectionNames)));
  openSection(sectionFromHash(window.location.hash, sectionNames));
});
