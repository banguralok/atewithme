// The delivery routes for the phones' own push services (Android through Firebase Cloud Messaging, iPhone through Apple's push service).
// Browsers go through the web-push library, wired in index.ts. Nothing here knows about the database: a route gets a device and a
// message and answers 'ok', 'gone', 'retry' or 'unconfigured'. The clock, the network and the signing keys are passed in, so tests can
// check exactly what would be sent without sending anything.

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = (s) => new TextEncoder().encode(s);
const pemToDer = (pem) => Uint8Array.from(atob(String(pem).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));

// A signed token (JWT) for the push services. 'RS256' for Google, 'ES256' for Apple.
export async function signJwt({ alg, keyPem, header, claims, subtle }) {
  const spec = alg === 'RS256'
    ? { import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, sign: { name: 'RSASSA-PKCS1-v1_5' } }
    : { import: { name: 'ECDSA', namedCurve: 'P-256' }, sign: { name: 'ECDSA', hash: 'SHA-256' } };
  const key = await subtle.importKey('pkcs8', pemToDer(keyPem), spec.import, false, ['sign']);
  const head = b64url(text(JSON.stringify({ alg, typ: 'JWT', ...header })));
  const body = b64url(text(JSON.stringify(claims)));
  const signature = await subtle.sign(spec.sign, key, text(`${head}.${body}`));
  return `${head}.${body}.${b64url(signature)}`;
}

// ---------- Android: Firebase Cloud Messaging, HTTP v1 ----------
export function makeFcm({ serviceAccountJson, fetchImpl, subtle, now = () => Date.now() }) {
  let account = null;
  try { account = serviceAccountJson ? JSON.parse(serviceAccountJson) : null; } catch (err) { account = null; }
  if (!account || !account.client_email || !account.private_key || !account.project_id) return null;
  let cached = null;
  async function accessToken() {
    if (cached && cached.expires > now() + 60000) return cached.token;
    const iat = Math.floor(now() / 1000);
    const assertion = await signJwt({
      alg: 'RS256', keyPem: account.private_key, subtle,
      claims: { iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 },
    });
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion}`,
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const data = await res.json();
    cached = { token: data.access_token, expires: now() + (Number(data.expires_in) || 3600) * 1000 };
    return cached.token;
  }
  return async function sendFcm(device, payload) {
    const token = await accessToken();
    const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: device.token, notification: { title: payload.title, body: payload.body }, data: { url: payload.url }, android: { priority: 'NORMAL' } } }),
    });
    if (res.ok) return 'ok';
    if (res.status === 404) return 'gone';
    if (res.status === 400) {
      let detail = '';
      try { detail = JSON.stringify(await res.json()); } catch (err) { /* no body */ }
      return /UNREGISTERED|registration token is not a valid/i.test(detail) ? 'gone' : 'retry';
    }
    return 'retry';
  };
}

// ---------- iPhone: Apple's push service, token-based sign-in ----------
export function makeApns({ keyP8, keyId, teamId, bundleId, sandbox, fetchImpl, subtle, now = () => Date.now() }) {
  if (!keyP8 || !keyId || !teamId || !bundleId) return null;
  let cached = null;
  async function bearer() {
    // Apple wants a fresh token between every twenty minutes and an hour
    if (cached && cached.at > now() - 30 * 60 * 1000) return cached.token;
    const token = await signJwt({ alg: 'ES256', keyPem: keyP8, header: { kid: keyId }, claims: { iss: teamId, iat: Math.floor(now() / 1000) }, subtle });
    cached = { token, at: now() };
    return token;
  }
  const host = sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  return async function sendApns(device, payload) {
    const res = await fetchImpl(`https://${host}/3/device/${encodeURIComponent(device.token)}`, {
      method: 'POST',
      headers: { authorization: `bearer ${await bearer()}`, 'apns-topic': bundleId, 'apns-push-type': 'alert', 'apns-priority': '5', 'content-type': 'application/json' },
      body: JSON.stringify({ aps: { alert: { title: payload.title, body: payload.body }, sound: 'default' }, url: payload.url }),
    });
    if (res.ok) return 'ok';
    if (res.status === 410) return 'gone';
    if (res.status === 400) {
      let reason = '';
      try { reason = (await res.json()).reason || ''; } catch (err) { /* no body */ }
      return /BadDeviceToken|DeviceTokenNotForTopic|Unregistered/.test(reason) ? 'gone' : 'retry';
    }
    return 'retry';
  };
}

// ---------- browsers: the address must be one of the browsers' own push services (the database checks it too) ----------
export const WEB_PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;
export function makeWeb({ sendNotification }) {
  if (typeof sendNotification !== 'function') return null;
  return async function sendWeb(device, payload) {
    if (!WEB_PUSH_HOSTS.test(String(device.token || ''))) return 'gone';
    try {
      await sendNotification({ endpoint: device.token, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(payload), { TTL: 86400, urgency: 'normal' });
      return 'ok';
    } catch (err) {
      const status = err && err.statusCode;
      if (status === 404 || status === 410) return 'gone';
      return 'retry';
    }
  };
}
