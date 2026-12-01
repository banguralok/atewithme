// Fill these in from your Supabase project: Project Settings > API.
// Unlike the Gemini key, the anon key is *meant* to be public — Row
// Level Security (see supabase/schema.sql) is what actually protects
// data, not this key's secrecy. Safe to commit once filled in.
const SUPABASE_URL = 'https://wsalcbjmbhfirczzwvpq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_LWDVgK8mLLolPCT6Tax2qw__0EtkvG7';

// Every request the app sends to Supabase goes through this. A READ (GET or HEAD) that Supabase
// refuses for a moment (429 too many requests/connections, 502/503/504) or that fails on the
// network is repeated after a short, slightly random wait, up to three more times (about 3.5
// seconds in all). A request that works first time is untouched: same call, no wait.
// Anything else (insert, update, delete, sign-in, uploads, any rpc not listed in READ_RPCS) is NEVER repeated here: a repeat
// of a write could apply it twice or overwrite a newer change, so writes need their own check
// (planned separately). A cancelled request is not repeated.
const awmRetryingFetch = (() => {
  const RETRY_DELAYS_MS = [300, 800, 1800];
  const MAX_RETRY_AFTER_MS = 3000;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const jitter = (ms) => ms + Math.random() * ms * 0.5;

  function methodOf(input, init) {
    return String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
  }

  // rpc() calls are POSTs, so they cannot be told apart from writes by method. These are the ones that
  // only READ: each is a `stable` SQL function (Postgres refuses writes inside those). A new rpc is NOT
  // repeated until it is added here on purpose.
  const READ_RPCS = new Set([
    'bb_my_access', 'bb_recommend_places',
    'admin_overview', 'admin_people', 'admin_retention', 'admin_funnel', 'admin_pages', 'admin_weekly',
    'admin_sharing', 'admin_list_roles', 'admin_last_job_runs', 'admin_list_reports',
    'admin_abuse_signals', 'admin_list_audit_log', 'journal_digest', 'admin_second_factor_state',
  ]);

  function isRead(input, init) {
    const method = methodOf(input, init);
    if (method === 'GET' || method === 'HEAD') return true;
    if (method !== 'POST') return false;
    const url = String(typeof input === 'string' ? input : (input && input.url) || '');
    const match = /\/rest\/v1\/rpc\/([A-Za-z0-9_]+)(?:\?|$)/.exec(url);
    return !!match && READ_RPCS.has(match[1]);
  }

  function waitFor(response, attempt) {
    const asked = Number(response.headers && response.headers.get && response.headers.get('retry-after'));
    if (asked > 0 && asked * 1000 <= MAX_RETRY_AFTER_MS) return asked * 1000;
    return jitter(RETRY_DELAYS_MS[attempt]);
  }

  return async function awmFetch(input, init) {
    if (!isRead(input, init)) return fetch(input, init);
    const signal = (init && init.signal) || (input && input.signal);
    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await fetch(input, init);
      } catch (err) {
        if ((signal && signal.aborted) || attempt >= RETRY_DELAYS_MS.length) throw err;
        await pause(jitter(RETRY_DELAYS_MS[attempt]));
        continue;
      }
      const refused = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504;
      if (!refused || attempt >= RETRY_DELAYS_MS.length || (signal && signal.aborted)) return response;
      await pause(waitFor(response, attempt));
    }
  };
})();

const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: awmRetryingFetch } });

// ---- BETA SITE ONLY (added by scripts/make-beta-branch.mjs; never on the live site) ----
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  document.title = '[BETA] ' + document.title;
  const tag = document.createElement('div');
  tag.setAttribute('role', 'note');
  tag.textContent = 'BETA \u00b7 test data, not the real app';
  tag.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;padding:4px 10px;border-radius:999px;'
    + 'background:#b00020;color:#fff;font:600 12px/1.4 system-ui,sans-serif;letter-spacing:.02em;pointer-events:none;opacity:.92';
  document.body.appendChild(tag);
});
