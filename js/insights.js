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
// The lists that are read from the database a page at a time (migration 064). Each page asks for the rows AFTER the last one shown, giving
// that row's sort key and id back exactly as the database returned it (full microseconds: never pass it through new Date()).
const INSIGHTS_PAGES = {
  people:  { fn: 'admin_people_page',  after: (r) => ({ p_after_created: r.joined_at, p_after_id: r.user_id }) },
  audit:   { fn: 'admin_audit_page',   after: (r) => ({ p_after_at: r.at, p_after_id: r.id }) },
  reports: { fn: 'admin_reports_page', after: (r) => ({ p_after_open: r.status === 'open', p_after_at: r.created_at, p_after_id: r.id }) },
};
function pageArgs(kind, lastRow, extra) {
  return Object.assign({}, extra || {}, lastRow ? INSIGHTS_PAGES[kind].after(lastRow) : {}, { p_limit: INSIGHTS_PAGE_SIZE });
}
// Whether there is another page: every row of a page says so, so the last one will do.
function pageHasMore(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows[rows.length - 1].has_more === true;
}
// The Overview's "needs a look" list from admin_attention_counts: only what is not zero, each with the section to open.
function describeAttention(c) {
  const n = (v) => Number(v) || 0;
  const one = (count, singular, plural, href) => (n(count) > 0 ? [{ count: n(count), label: n(count) === 1 ? singular : plural, href }] : []);
  return [].concat(
    one(c && c.open_reports, 'open report', 'open reports', '#safety'),
    one(c && c.abuse_signals, 'sign of abuse right now', 'signs of abuse right now', '#safety'),
    one(c && c.deletions_due, 'account due for erasure at the next daily run', 'accounts due for erasure at the next daily run', '#accounts'),
    one(c && c.deletions_counting_down, 'account in its 30-day countdown', 'accounts in their 30-day countdown', '#accounts')
  );
}
// One row of the People list (every text through escapeHtml).
function personRowHtml(r) {
  const state = r.account_state === 'paused' ? 'paused' : r.account_state === 'deleting' ? 'deleting' : '';
  const badges = (r.is_admin ? ' <span class="role-admin-badge">admin</span>' : '') + (state ? ` <span class="role-admin-badge role-state-badge">${state}</span>` : '');
  const cells = [
    dash(String(r.joined_at || '').slice(0, 10) || null), r.entries, dash(r.first_entry), dash(r.last_entry),
    r.days_opened, r.days_opened_without_logging, r.pct_pure_remember === null || r.pct_pure_remember === undefined ? '—' : `${r.pct_pure_remember}%`, dash(r.last_seen),
  ];
  return `<tr><td>${r.name ? escapeHtml(r.name) : '(no name set)'}${badges}</td>${cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`;
}
const PEOPLE_HEAD = ['Person', 'Joined', 'Entries', 'First', 'Last', 'Days opened', 'Came back, logged nothing', '% pure remember', 'Last seen'];

// ---------- who logged the most entries between two dates (migration 069) ----------
// The database counts in UTC days, so the shortcut buttons work out their dates in UTC too: what the table says is what was counted.
const TOP_LOGGER_SIZES = [10, 25, 50, 100];
function utcDay(date) { return date.toISOString().slice(0, 10); }
function topLoggerPreset(name, now) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const back = (days) => new Date(today.getTime() - days * 86400000);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  switch (name) {
    case 'last7': return { from: utcDay(back(6)), to: utcDay(today) };
    case 'last30': return { from: utcDay(back(29)), to: utcDay(today) };
    case 'thismonth': return { from: utcDay(new Date(Date.UTC(y, m, 1))), to: utcDay(today) };
    case 'lastmonth': return { from: utcDay(new Date(Date.UTC(y, m - 1, 1))), to: utcDay(new Date(Date.UTC(y, m, 0))) };
    case 'all': return { from: '', to: '' };
    default: return null;
  }
}
// What the form asks of the database, or the reason it cannot: a date left empty is open-ended, and a date that rolls over (31 February) is refused.
function topLoggerArgs(from, to, size) {
  const f = String(from || '').trim();
  const t = String(to || '').trim();
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  if (f && !isDay(f)) return { error: 'The "From" date is not a real date.' };
  if (t && !isDay(t)) return { error: 'The "To" date is not a real date.' };
  if (f && t && f > t) return { error: 'The period ends before it starts: swap the two dates.' };
  const n = TOP_LOGGER_SIZES.includes(Number(size)) ? Number(size) : TOP_LOGGER_SIZES[0];
  return { args: { p_from: f || null, p_to: t || null, p_limit: n } };
}
// The ranks that more than one person holds, and (when the database says more people share the last rank than fit) the last rank as well.
function topLoggerTiedRanks(rows) {
  const count = {};
  rows.forEach((r) => { count[r.rank] = (count[r.rank] || 0) + 1; });
  const tied = Object.keys(count).filter((k) => count[k] > 1).map(Number);
  const last = rows[rows.length - 1];
  if (last && last.tied_beyond_limit === true && !tied.includes(Number(last.rank))) tied.push(Number(last.rank));
  return tied;
}
function topLoggerRowHtml(r, tiedRanks) {
  const state = r.account_state === 'paused' ? 'paused' : r.account_state === 'deleting' ? 'deleting' : '';
  const badge = state ? ` <span class="role-admin-badge role-state-badge">${state}</span>` : '';
  const tie = (tiedRanks || []).includes(Number(r.rank)) ? ' (tie)' : '';
  const cells = [r.entries, r.active_days, r.different_dishes, r.with_photo, dash(r.first_entry), dash(r.last_entry), dash(String(r.joined_at || '').slice(0, 10) || null)];
  return `<tr><td>${escapeHtml(`${r.rank}${tie}`)}</td><td>${r.name ? escapeHtml(r.name) : '(no name set)'}${badge}</td>`
    + `${cells.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}<td><code>${escapeHtml(r.user_id)}</code></td></tr>`;
}
function topLoggerSummary(rows, from, to) {
  if (!rows.length) return 'Nobody logged a complete entry in this period.';
  const n = (v) => Number(v) || 0;
  const r = rows[0];
  const period = from || to ? `${from || 'the beginning'} to ${to || 'today'}` : 'all time';
  const people = n(r.people_in_range);
  const entries = n(r.entries_in_range);
  let text = `${people} ${people === 1 ? 'person' : 'people'} logged ${entries} ${entries === 1 ? 'entry' : 'entries'} (${period}, days counted in UTC).`;
  if (r.tied_beyond_limit === true) text += ' More people share the last rank than are shown: choose a longer list to see them all.';
  return text;
}
const TOP_LOGGER_HEAD = ['Rank', 'Person', 'Entries', 'Days logged', 'Different dishes', 'With a photo', 'First', 'Last', 'Joined', 'Account ID'];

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

  async function rpc(name, args) {
    const { data, error } = await (args ? supabaseClient.rpc(name, args) : supabaseClient.rpc(name));
    if (error) throw error;
    return data || [];
  }

  // A list read from the database a page at a time: the first page replaces what is shown, "Show more" appends the rows after the last one
  // shown (so nothing repeats or is skipped while people join), and the button goes away when the database says there is no more.
  function serverPager({ kind, tableEl, head, rowHtml, emptyText, extra, statusEl, key }) {
    const wrap = tableEl.closest('.insights-table-wrap') || tableEl;
    let btn = wrap.parentNode.querySelector(`[data-more="${key}"]`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn-ghost insights-more'; btn.dataset.more = key; btn.textContent = `Show ${INSIGHTS_PAGE_SIZE} more`;
      btn.hidden = true;
      wrap.after(btn);
    }
    let last = null;
    let busy = false;
    async function fetchPage(reset) {
      if (busy) return;
      busy = true; btn.disabled = true;
      if (statusEl) { statusEl.textContent = ''; statusEl.classList.remove('error'); }
      try {
        if (reset) last = null;
        const rows = await rpc(INSIGHTS_PAGES[kind].fn, pageArgs(kind, last, typeof extra === 'function' ? extra() : extra));
        if (reset) {
          tableEl.innerHTML = rows.length
            ? `<thead><tr>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody>`
            : `<tbody><tr><td class="insights-empty">${escapeHtml(emptyText)}</td></tr></tbody>`;
        } else if (rows.length && tableEl.tBodies[0]) {
          tableEl.tBodies[0].insertAdjacentHTML('beforeend', rows.map(rowHtml).join(''));
        }
        if (rows.length) last = rows[rows.length - 1];
        btn.hidden = !pageHasMore(rows);
      } catch (err) {
        if (reset) throw err;
        if (statusEl) { statusEl.textContent = `⚠️ Couldn't load more. (${err.message || err})`; statusEl.classList.add('error'); }
      } finally {
        busy = false; btn.disabled = false;
      }
    }
    btn.onclick = () => fetchPage(false);
    return { reload: () => fetchPage(true) };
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

  async function loadAttention() {
    const rows = await rpc('admin_attention_counts');
    const items = describeAttention(rows[0] || {});
    document.getElementById('insights-attention').innerHTML = items.length
      ? items.map((it) => `<li><a href="${it.href}"><strong>${escapeHtml(it.count)}</strong> ${escapeHtml(it.label)}</a></li>`).join('')
      : '<li class="insights-empty">Nothing needs a look right now.</li>';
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
  // ---------- people ----------
  // One list, newest first, 25 at a time, with a search by the start of a name. The numbers for each person are worked out
  // by the database only for the rows on the page.
  const peopleEl = document.getElementById('insights-people');
  const peopleStatus = document.getElementById('people-status');
  const peopleSearch = document.getElementById('people-search');
  const peoplePager = serverPager({
    kind: 'people', tableEl: peopleEl, head: PEOPLE_HEAD, rowHtml: personRowHtml, emptyText: 'Nobody found.',
    extra: () => ({ p_q: peopleSearch.value.trim() || null }), statusEl: peopleStatus, key: 'people',
  });
  const loadPeople = () => peoplePager.reload();
  document.getElementById('people-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    peoplePager.reload().catch((err) => { peopleStatus.textContent = `⚠️ Couldn't load the list of people. (${err.message || err})`; peopleStatus.classList.add('error'); });
  });

  // ---------- top loggers ----------
  // Who logged the most complete entries between two dates (for rewards). One list of at most 100, no paging; the database does the
  // ranking (migration 069) and leaves out drafts and admins. The first time it is opened it shows the last 30 days.
  const topEl = document.getElementById('insights-toploggers');
  const topStatus = document.getElementById('toplog-status');
  const topSummary = document.getElementById('toplog-summary');
  const topFrom = document.getElementById('toplog-from');
  const topTo = document.getElementById('toplog-to');
  const topSize = document.getElementById('toplog-size');
  let topStarted = false;
  async function loadTopLoggers() {
    if (!topStarted) {
      topStarted = true;
      const p = topLoggerPreset('last30', new Date());
      topFrom.value = p.from; topTo.value = p.to;
    }
    topStatus.textContent = ''; topStatus.classList.remove('error');
    const asked = topLoggerArgs(topFrom.value, topTo.value, topSize.value);
    if (asked.error) { topSummary.textContent = ''; topEl.innerHTML = ''; topStatus.textContent = `⚠️ ${asked.error}`; topStatus.classList.add('error'); return; }
    const rows = await rpc('admin_top_loggers', asked.args);
    const tied = topLoggerTiedRanks(rows);
    topSummary.textContent = topLoggerSummary(rows, asked.args.p_from, asked.args.p_to);
    topEl.innerHTML = rows.length
      ? `<thead><tr>${TOP_LOGGER_HEAD.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => topLoggerRowHtml(r, tied)).join('')}</tbody>`
      : `<tbody><tr><td class="insights-empty">Nobody logged a complete entry in this period.</td></tr></tbody>`;
  }
  const showTopLoggers = () => loadTopLoggers().catch((err) => { topSummary.textContent = ''; topEl.innerHTML = ''; topStatus.textContent = `⚠️ Couldn't load the ranking. (${err.message || err})`; topStatus.classList.add('error'); });
  document.getElementById('toplog-form').addEventListener('submit', (e) => { e.preventDefault(); showTopLoggers(); });
  document.querySelectorAll('[data-toplog-preset]').forEach((btn) => btn.addEventListener('click', () => {
    const p = topLoggerPreset(btn.dataset.toplogPreset, new Date());
    if (!p) return;
    topStarted = true; topFrom.value = p.from; topTo.value = p.to;
    showTopLoggers();
  }));

  // ---------- weekly ----------
  // The last 12 weeks, newest first; "Show 12 more weeks" asks again for a longer stretch (the rows are few).
  const weeklyEl = document.getElementById('insights-weekly');
  const weeklyMore = document.getElementById('weekly-more');
  let weeklyWeeks = 12;
  async function drawWeekly() {
    const weekly = await rpc('admin_weekly_recent', { p_weeks: weeklyWeeks });
    weeklyEl.innerHTML = table(
      ['Week beginning', 'People who opened it', 'Sessions', 'Entries created'],
      weekly.map((w) => [w.week, w.people_opened, w.sessions, w.entries])
    );
    weeklyMore.hidden = weekly.length ? !(weekly[0].has_older === true) : weeklyWeeks >= 520;
  }
  const loadWeekly = () => { weeklyWeeks = 12; return drawWeekly(); };
  weeklyMore.addEventListener('click', () => { weeklyWeeks = Math.min(520, weeklyWeeks + 12); drawWeekly().catch(() => {}); });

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

  const reportsPager = serverPager({
    kind: 'reports', tableEl: reportsEl, statusEl: null, key: 'reports', emptyText: 'No reports yet.',
    head: ['Date', 'Reason', 'Who', 'Their note', 'Status'],
    rowHtml: (r) => {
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
    },
  });
  const loadReports = () => reportsPager.reload();

  reportsEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-report]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'pause_sharing' && !window.confirm("Pause this person's sharing? They will not be able to share with anyone, or be found in the picker, until sharing is switched back on. Their own journal is untouched.")) return;
    btn.disabled = true;
    const ok = await AteWithMeStorage.resolveReport(btn.dataset.report, action);
    reportsStatus.classList.toggle('error', !ok);
    reportsStatus.textContent = ok ? '✅ Done.' : '⚠️ Something went wrong — try again.';
    reportsPager.reload().catch(() => {});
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

  const auditEl = document.getElementById('insights-audit');
  const auditPager = serverPager({
    kind: 'audit', tableEl: auditEl, statusEl: null, key: 'audit', emptyText: 'Nothing recorded yet.',
    head: ['When', 'Who', 'What', 'About', 'Detail'],
    rowHtml: (r) => `<tr>${describeAuditRow(r).map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`,
  });
  const loadAudit = () => auditPager.reload();

  // ---------- the sections ----------
  // Each section fetches only when it is opened, and a section opened again within a minute shows what it already has
  // (the Refresh button always asks again). The long lists (people, reports, the audit record) are read from the database 25 rows at a time
  // (migration 064); "Show more" asks for the next page.
  const SECTIONS = {
    overview: [loadOverview, loadAttention, loadAiModelStatus],
    growth: [loadRetentionFunnel, loadWeekly],
    people: [loadPeople],
    toploggers: [loadTopLoggers],
    usage: [loadSharing, loadPages],
    safety: [loadReports, loadAbuse],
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
