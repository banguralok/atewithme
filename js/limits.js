// The admin's Rate limits page: how fast one person may go (migration 035).
//
// The numbers are enforced in the database; this page only reads and edits them through four functions that
// refuse anyone who is not an admin (admin_list_rate_limits, admin_set_rate_limit, admin_reset_rate_limit,
// admin_rate_limit_changes). A non-admin who types the address gets an error from the database, not just a hidden
// page; the check below is there to explain that politely.
const AteWithMeLimitsPage = (() => {
  const FIELD_LABELS = { per_hour: 'per hour', per_day: 'per day', new_account_per_day: 'per day for a new account' };
  const MAX_NUMBER = 100000;

  // "12", " 12 " -> 12. Anything that is not a whole number from 1 to 100000 -> null.
  function parseNumber(text) {
    const t = String(text === null || text === undefined ? '' : text).trim();
    if (!/^\d{1,6}$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= MAX_NUMBER ? n : null;
  }

  // Which numbers a limit uses: hour+day, day only, or day+new-account.
  function fieldsFor(row) {
    if (row.windows === 'hour_day') return ['per_hour', 'per_day'];
    if (row.windows === 'day_newaccount') return ['per_day', 'new_account_per_day'];
    return ['per_day'];
  }

  // "3 this hour, 12 today" for the busiest person, or a dash when nobody has done any.
  function usageNote(row) {
    const parts = [];
    if (row.windows === 'hour_day') parts.push(`${row.busiest_hour === null || row.busiest_hour === undefined ? 0 : row.busiest_hour} this hour`);
    parts.push(`${row.busiest_day === null || row.busiest_day === undefined ? 0 : row.busiest_day} today`);
    return parts.join(', ');
  }

  // A warning mark when the busiest person is at 80 percent or more of a limit that is on.
  function nearLimit(row) {
    if (!row.enabled) return false;
    const near = (used, cap) => cap && used !== null && used !== undefined && used >= cap * 0.8;
    return !!(near(row.busiest_hour, row.per_hour) || near(row.busiest_day, row.per_day));
  }

  function describeValue(field, value) {
    if (field === 'enabled') return value ? 'on' : 'switched off';
    return value === null || value === undefined ? 'none' : String(value);
  }

  // One line for the change log: only the numbers that moved.
  function describeChange(change) {
    const oldV = change.old_values || {};
    const newV = change.new_values || {};
    const moved = ['enabled', 'per_hour', 'per_day', 'new_account_per_day']
      .filter((f) => oldV[f] !== newV[f])
      .map((f) => (f === 'enabled'
        ? `${describeValue(f, oldV[f])} → ${describeValue(f, newV[f])}`
        : `${FIELD_LABELS[f]} ${describeValue(f, oldV[f])} → ${describeValue(f, newV[f])}`));
    return moved.join(', ') || 'no change';
  }

  function stamp(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }

  function numberCell(row, field) {
    if (!fieldsFor(row).includes(field)) return '<td class="limits-na" aria-hidden="true">—</td>';
    const value = row[field] === null || row[field] === undefined ? '' : row[field];
    return `<td><input type="number" class="text-input limits-num" min="1" max="${MAX_NUMBER}" step="1" inputmode="numeric"
      data-key="${escapeHtml(row.key)}" data-field="${escapeHtml(field)}" value="${escapeHtml(value)}"
      aria-label="${escapeHtml(`${row.label}, ${FIELD_LABELS[field]}`)}"></td>`;
  }

  function renderRow(row) {
    const near = nearLimit(row);
    const changed = row.updated_by_name ? `changed by ${row.updated_by_name} ${stamp(row.updated_at)}` : '';
    return `<tr data-key="${escapeHtml(row.key)}"${row.enabled ? '' : ' class="limits-off"'}>
      <th scope="row" class="limits-name"><strong>${escapeHtml(row.label)}</strong>
        <span class="limits-desc">${escapeHtml(row.description)}</span>
        ${row.mode === 'drop' ? '<span class="limits-desc">Over the limit these are dropped without any message.</span>' : ''}
        ${changed ? `<span class="limits-desc">${escapeHtml(changed)}</span>` : ''}</th>
      ${numberCell(row, 'per_hour')}
      ${numberCell(row, 'per_day')}
      ${numberCell(row, 'new_account_per_day')}
      <td><input type="checkbox" data-key="${escapeHtml(row.key)}" data-field="enabled"${row.enabled ? ' checked' : ''}${row.can_disable ? '' : ' disabled'}
        aria-label="${escapeHtml(`${row.label} is on`)}"${row.can_disable ? '' : ' title="This limit cannot be switched off"'}></td>
      <td>${near ? '⚠️ ' : ''}${escapeHtml(usageNote(row))}</td>
      <td><div class="limits-actions">
        <button type="button" class="btn-ghost limits-btn" data-act="save" data-key="${escapeHtml(row.key)}">Save</button>
        <button type="button" class="btn-ghost limits-btn" data-act="reset" data-key="${escapeHtml(row.key)}">Reset</button>
      </div></td>
    </tr>`;
  }

  function renderTable(rows) {
    const head = `<thead><tr><th scope="col">Limit</th><th scope="col">Per hour</th><th scope="col">Per day</th>
      <th scope="col">New account, per day</th><th scope="col">On</th><th scope="col">Busiest person now</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>`;
    return `${head}<tbody>${rows.map(renderRow).join('')}</tbody>`;
  }

  function renderChanges(changes) {
    if (!changes.length) return '<tbody><tr><td class="insights-empty">No changes yet: every limit is at its original value.</td></tr></tbody>';
    const head = '<thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Limit</th><th scope="col">What changed</th></tr></thead>';
    const body = changes.map((c) => `<tr><td>${escapeHtml(stamp(c.changed_at))}</td><td>${escapeHtml(c.changed_by_name)}</td>
      <td>${escapeHtml(c.label)}</td><td>${escapeHtml(describeChange(c))}</td></tr>`).join('');
    return `${head}<tbody>${body}</tbody>`;
  }

  // Reads one row's inputs and checks them the way the database will, so the message is plain.
  function readRow(rowEl, row) {
    const input = (field) => rowEl.querySelector(`[data-field="${field}"]`);
    const values = { per_hour: null, per_day: null, new_account_per_day: null };
    for (const field of fieldsFor(row)) {
      const n = parseNumber(input(field).value);
      if (n === null) return { error: `${row.label}: enter a whole number from 1 to ${MAX_NUMBER} for “${FIELD_LABELS[field]}”.` };
      values[field] = n;
    }
    if (values.per_hour !== null && values.per_day !== null && values.per_hour > values.per_day) {
      return { error: `${row.label}: the hourly number cannot be above the daily number.` };
    }
    if (values.new_account_per_day !== null && values.new_account_per_day > values.per_day) {
      return { error: `${row.label}: the number for new accounts cannot be above the daily number.` };
    }
    const enabledBox = input('enabled');
    return { values, enabled: enabledBox ? enabledBox.checked : true };
  }

  async function start() {
    const loadingEl = document.getElementById('limits-loading');
    const deniedEl = document.getElementById('limits-denied');
    const bodyEl = document.getElementById('limits-body');
    const tableEl = document.getElementById('limits-table');
    const changesEl = document.getElementById('limits-changes');
    const statusEl = document.getElementById('limits-status');
    const errorEl = document.getElementById('limits-error');

    const profile = AteWithMeProfile.get();
    if (!profile || !profile.isAdmin) {
      loadingEl.style.display = 'none';
      deniedEl.style.display = 'block';
      return;
    }

    let rows = [];
    function say(text, isError) {
      statusEl.textContent = text;
      statusEl.classList.toggle('error', !!isError);
    }

    async function load() {
      const [list, log] = await Promise.all([
        supabaseClient.rpc('admin_list_rate_limits'),
        supabaseClient.rpc('admin_rate_limit_changes'),
      ]);
      if (list.error) throw list.error;
      rows = list.data || [];
      tableEl.innerHTML = renderTable(rows);
      changesEl.innerHTML = renderChanges(log.error ? [] : (log.data || []));
    }

    try {
      await load();
    } catch (err) {
      loadingEl.style.display = 'none';
      bodyEl.style.display = 'block';
      errorEl.classList.add('error');
      errorEl.textContent = `⚠️ Couldn't load the limits. (${(err && err.message) || err})`;
      return;
    }
    loadingEl.style.display = 'none';
    bodyEl.style.display = 'block';

    tableEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const key = btn.dataset.key;
      const row = rows.find((r) => r.key === key);
      const rowEl = btn.closest('tr');
      if (!row || !rowEl) return;
      say('');
      btn.disabled = true;
      try {
        if (btn.dataset.act === 'reset') {
          if (!window.confirm(`Put “${row.label}” back to its original numbers?`)) return;
          const { error } = await supabaseClient.rpc('admin_reset_rate_limit', { p_key: key });
          if (error) throw error;
          say(`✅ “${row.label}” is back to its original numbers.`);
        } else {
          const read = readRow(rowEl, row);
          if (read.error) { say(`⚠️ ${read.error}`, true); return; }
          const { error } = await supabaseClient.rpc('admin_set_rate_limit', {
            p_key: key,
            p_per_hour: read.values.per_hour,
            p_per_day: read.values.per_day,
            p_new_account_per_day: read.values.new_account_per_day,
            p_enabled: read.enabled,
          });
          if (error) throw error;
          say(`✅ Saved “${row.label}”. It applies to everyone from now on.`);
        }
        await load();
      } catch (err) {
        say(`⚠️ Not saved: ${(err && err.message) || err}`, true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('atewithme:ready', start);
  }

  return { parseNumber, fieldsFor, usageNote, nearLimit, describeChange, renderTable, renderChanges, readRow, start };
})();
