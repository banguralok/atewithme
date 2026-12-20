// Sends the push notifications that migration 054 queues (public.push_outbox). Woken each minute by the scheduler when something is
// waiting; never by a person. Everything it does is here so it can be tested in Node; index.ts only wires this to Deno and to the real
// delivery routes (transports.mjs for the phones, the web-push library for browsers).
//
// Who may start it: only the scheduler, which sends a shared secret in `x-cron-secret`, checked through public.verify_cron_secret()
// (migration 029; only the service role may call it). Nothing else is accepted.
//
// What it does: claims a batch of waiting pushes (public.claim_push_batch), sends each one to every device the person turned notifications
// on for, and tells the database how it went. A device that the push service says is gone is removed; a push that could not be delivered
// is tried again ten minutes later, up to four times; a push for which no delivery route is switched on yet (no keys) is left alone.
// Needs, as secrets on the function (see supabase/PUSH_SETUP.md): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT for browsers;
// FCM_SERVICE_ACCOUNT for Android; APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID (and APNS_ENV) for iPhone.

export const MAX_BATCH = 50;
export const JOB = 'send-push';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A route answers one of: 'ok', 'gone' (the device no longer exists: remove it), 'retry' (try again later), 'unconfigured' (no keys here).
export async function deliver(device, payload, transports) {
  const send = device && transports ? transports[device.kind] : null;
  if (typeof send !== 'function') return 'unconfigured';
  try {
    const result = await send(device, payload);
    return ['ok', 'gone', 'retry', 'unconfigured'].includes(result) ? result : 'retry';
  } catch (err) {
    return 'retry';
  }
}

// One queued push, to all of the person's devices. Returns how it went, for the run summary.
export async function sendOne(admin, row, transports) {
  const payload = { title: row.title, body: row.body, url: row.url };
  const devices = Array.isArray(row.devices) ? row.devices : [];
  const outcome = { ok: 0, gone: 0, retry: 0, unconfigured: 0 };
  for (const device of devices) {
    const result = await deliver(device, payload, transports);
    outcome[result] += 1;
    if (result === 'gone' && device.id) await admin.rpc('drop_push_device', { p_id: device.id });
  }
  if (outcome.ok > 0 || devices.length === 0 || outcome.gone === devices.length) {
    await admin.rpc('finish_push', { p_id: row.id });
    return outcome.ok > 0 ? 'sent' : 'dropped';
  }
  if (outcome.retry > 0) {
    await admin.rpc('finish_push', { p_id: row.id, p_error: 'could not be delivered yet; will try again' });
    return 'retry';
  }
  await admin.rpc('finish_push', { p_id: row.id, p_error: 'push is not switched on for this kind of device' });
  return 'unconfigured';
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

  const { data: rows, error } = await admin.rpc('claim_push_batch', { p_limit: MAX_BATCH });
  if (error) return json(500, { error: 'Could not read the queue.' });
  const summary = { claimed: 0, sent: 0, dropped: 0, retry: 0, unconfigured: 0 };
  for (const row of rows || []) {
    summary.claimed += 1;
    summary[await sendOne(admin, row, deps.transports)] += 1;
  }
  return json(200, summary);
}
