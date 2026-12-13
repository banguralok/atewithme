// Sends the alerts that migration 068 queues (public.admin_alerts) to the admin mailbox as ONE plain e-mail. Woken every five minutes by the
// scheduler when something is waiting; never by a person. Everything it does is here so it can be tested in Node; index.ts only reads the
// secrets and wires this to Deno.
//
// Who may start it: only the scheduler, which sends a shared secret in `x-cron-secret`, checked through public.verify_cron_secret()
// (migration 029; only the service role may call it). Nothing else is accepted.
//
// What it does: claims what is waiting (public.claim_admin_alerts, which also enforces the day's allowance of 10 e-mails, in the database),
// writes one e-mail, sends it through Resend, and tells the database how it went. With no RESEND_API_KEY it does nothing at all and claims
// nothing, so alerts simply wait (this is how beta stays quiet). The subject is built from fixed words only, never from a report. The body is
// plain text; every line of it came from the database, where anything personal was already blanked, and control characters are removed
// again here.

export const MAX_BATCH = 50;
const LABELS = { signup: 'new sign-ups', error: 'errors', health: 'server problems' };
const TITLES = { signup: 'New sign-ups', error: 'Errors people hit', health: 'Server problems' };
const ORDER = ['health', 'error', 'signup'];
export const DEFAULT_TO = 'admin.atewithme@gmail.com';
export const DEFAULT_FROM = '8w/me alerts <alerts@atewithme.com>';
const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,}$/;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Control characters (other than the line breaks the database wrote) are removed, and a body is kept to a sensible length.
export function clean(text) {
  let out = '';
  for (const ch of String(text ?? '').replace(/\r/g, '')) {
    const c = ch.charCodeAt(0);
    out += (c < 32 && c !== 10) || c === 127 || c === 0x2028 || c === 0x2029 ? ' ' : ch;
  }
  return out.slice(0, 2000);
}

// One e-mail for everything claimed. Returns { subject, text } with a subject made of fixed words.
export function buildEmail(rows) {
  const kinds = ORDER.filter((k) => rows.some((r) => r.kind === k));
  const subject = `8w/me alert: ${kinds.map((k) => LABELS[k]).join(', ')}`;
  const parts = [];
  for (const kind of kinds) {
    parts.push(`${TITLES[kind]}\n${'-'.repeat(TITLES[kind].length)}`);
    for (const r of rows.filter((x) => x.kind === kind)) {
      const when = r.created_at ? new Date(r.created_at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '';
      parts.push(`${when ? `[${when}] ` : ''}${clean(r.body)}`);
    }
    parts.push('');
  }
  parts.push('This is an automatic message from 8w/me. Addresses, codes, long numbers and quoted text were blanked before anything was stored, but treat it as private. Replying to it does nothing.');
  return { subject, text: parts.join('\n') };
}

export async function handleRequest(req, deps) {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const env = deps.env;
  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json(500, { error: 'The function is not set up (no project address or key).' });
  const admin = deps.createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const secret = req.headers.get('x-cron-secret') || '';
  if (!secret) return json(401, { error: 'Not allowed.' });
  const { data: ok, error: secretError } = await admin.rpc('verify_cron_secret', { p_secret: secret });
  if (secretError || ok !== true) return json(401, { error: 'Not allowed.' });

  // Not switched on here: leave everything where it is.
  const apiKey = env('RESEND_API_KEY');
  if (!apiKey) return json(200, { sent: 0, configured: false });

  const { data: rows, error } = await admin.rpc('claim_admin_alerts', { p_limit: MAX_BATCH });
  if (error) return json(500, { error: 'Could not read the queue.' });
  if (!Array.isArray(rows) || rows.length === 0) return json(200, { sent: 0, configured: true });

  const to = ADDRESS.test(env('ALERT_TO') || '') ? env('ALERT_TO') : DEFAULT_TO;
  const from = (env('ALERT_FROM') || '').trim() || DEFAULT_FROM;
  const ids = rows.map((r) => r.id);
  const { subject, text } = buildEmail(rows);

  let status = 0;
  try {
    const res = await deps.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(15000),
    });
    status = res.status;
  } catch (_e) {
    status = 0;
  }
  if (status >= 200 && status < 300) {
    await admin.rpc('finish_admin_alerts', { p_ids: ids });
    return json(200, { sent: ids.length, configured: true });
  }
  // The error text is fixed words and a number: nothing from the answer (and never the key) is kept.
  await admin.rpc('finish_admin_alerts', { p_ids: ids, p_error: status ? `the mail service answered ${status}` : 'the mail service could not be reached' });
  return json(502, { sent: 0, configured: true, error: 'The e-mail was not sent; it will be tried again.' });
}
