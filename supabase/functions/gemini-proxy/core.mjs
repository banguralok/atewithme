// The logic of the Gemini proxy, kept apart from index.ts so it can be tested
// in Node (tests/gemini-proxy.test.mjs) without Deno. index.ts only wires it to
// Deno.serve, the environment and fetch.
//
// What it does, in order, for every call (all answers are HTTP 200 with an
// {ok, ...} envelope; see index.ts for why):
//   1. kill switch: AI_ENABLED=false makes every call answer "paused" without
//      touching Gemini or the database;
//   2. size cap: a body over MAX_BODY_BYTES is refused (photos travel inline,
//      so a normal call with one photo is far below it);
//   3. shape allow-list: only the request shapes js/ai.js actually sends get
//      through. A signed-in person with a script cannot use the shared key for
//      anything else (other models' features, tools, huge outputs);
//   4. daily cap: ai_take_slot() in the database counts the call against the
//      signed-in person, using THEIR token (no service role needed). The limit is
//      the constant DAILY_AI_LIMIT below (5 a day). Over the cap answers
//      {reason: 'daily_cap'};
//   5. only then the Gemini call, with a timeout. The key travels in the x-goog-api-key header, never in the
//      address (an address ends up in logs; a header does not).
// Failures that come from Gemini keep their old shape ({ok:false, status, error}).
//
// Settings that need no redeploy (Edge Functions > Secrets), all optional:
//   GEMINI_MODEL           the model to use; the constant GEMINI_MODEL below is the default. If Google retires the
//                          default, set this to the replacement and AI works again in seconds.
//   GEMINI_FALLBACK_MODEL  tried once, automatically, when the main model answers "not found" (retired). Unset
//                          means no fallback; the person sees the "model isn't available" message instead.
//   ALLOWED_ORIGINS        extra web addresses allowed to call this function from a browser, comma separated.
// A model name is used only if it is plain letters, digits, dots and dashes (it becomes part of an address).

export const GEMINI_MODEL = 'gemini-3.6-flash';
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
// The daily allowance: how many AI requests one person may make per UTC day. It lives here, in code, on
// purpose: change this number and redeploy the function to change the limit. (An admin portal that edits
// it without a deploy is planned for later; until then this is the one place to change it.)
export const DAILY_AI_LIMIT = 5;
export const GEMINI_TIMEOUT_MS = 55000;

const MAX_CONTENTS = 100;     // chat history in "Ask your journal" grows by two per question
const MAX_PARTS = 8;

// Which web addresses may call this function from a browser (CORS). The app's own addresses, its branch
// previews, and a developer's own machine. Anything else gets no permission header, so the browser itself
// refuses to hand the answer to that page. (The app signs in with a token kept in its own storage, so a
// stranger's page had nothing to ride along on anyway; this removes the question.) Calls that carry no Origin
// header (the scheduler, scripts) are not browsers and are unaffected.
export const ALLOWED_ORIGINS = [
  'https://atewithme.netlify.app',
  'https://atewithme.com',
  'https://www.atewithme.com',
];
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/[a-z0-9-]+--atewithme\.netlify\.app$/,        // Netlify branch and preview deploys
  /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/,        // a developer's own machine
];

export function originAllowed(origin, extra) {
  if (typeof origin !== 'string' || !origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) return true;
  const more = String(extra || '').split(',').map((o) => o.trim()).filter(Boolean);
  return more.includes(origin);
}

export function corsFor(req, env) {
  const headers = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const origin = req.headers.get('origin');
  if (originAllowed(origin, env('ALLOWED_ORIGINS'))) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function jsonResponse(obj, cors) {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (obj, allowed) => Object.keys(obj).every((k) => allowed.includes(k));

function partProblem(part) {
  if (!isObject(part)) return 'a part is not an object';
  const keys = Object.keys(part);
  if (keys.length !== 1) return 'a part must be text or an inline image';
  if (keys[0] === 'text') return typeof part.text === 'string' ? null : 'text must be a string';
  if (keys[0] === 'inlineData') {
    const d = part.inlineData;
    if (!isObject(d) || !onlyKeys(d, ['mimeType', 'data'])) return 'inlineData has unexpected fields';
    if (typeof d.mimeType !== 'string' || !/^image\/[a-z0-9.+-]+$/i.test(d.mimeType)) return 'only images may be sent inline';
    if (typeof d.data !== 'string' || !d.data) return 'inlineData needs data';
    return null;
  }
  return 'a part must be text or an inline image';
}

function partsProblem(parts) {
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) return 'parts must be a short list';
  for (const p of parts) {
    const problem = partProblem(p);
    if (problem) return problem;
  }
  return null;
}

// null when the body has one of the shapes js/ai.js sends, otherwise a short reason.
// The shapes: { contents, generationConfig: {responseMimeType: 'application/json', responseSchema} },
// { contents, systemInstruction: {parts:[{text}]} } and { contents, tools: [{google_search: {}}] }.
export function shapeProblem(body) {
  if (!isObject(body)) return 'the body must be an object';
  if (!onlyKeys(body, ['contents', 'generationConfig', 'systemInstruction', 'tools'])) return 'unexpected top-level field';

  if (!Array.isArray(body.contents) || body.contents.length < 1 || body.contents.length > MAX_CONTENTS) return 'contents must be a list';
  for (const c of body.contents) {
    if (!isObject(c) || !onlyKeys(c, ['role', 'parts'])) return 'a content has unexpected fields';
    if (c.role !== undefined && c.role !== 'user' && c.role !== 'model') return 'role must be user or model';
    const problem = partsProblem(c.parts);
    if (problem) return problem;
  }

  if (body.generationConfig !== undefined) {
    const g = body.generationConfig;
    if (!isObject(g) || !onlyKeys(g, ['responseMimeType', 'responseSchema'])) return 'generationConfig has unexpected fields';
    if (g.responseMimeType !== 'application/json') return 'responseMimeType must be application/json';
    if (!isObject(g.responseSchema)) return 'responseSchema must be an object';
  }

  if (body.systemInstruction !== undefined) {
    const s = body.systemInstruction;
    if (!isObject(s) || !onlyKeys(s, ['parts'])) return 'systemInstruction has unexpected fields';
    const problem = partsProblem(s.parts);
    if (problem) return problem;
    if (s.parts.some((p) => !('text' in p))) return 'systemInstruction takes text only';
  }

  if (body.tools !== undefined) {
    const t = body.tools;
    const searchOnly = Array.isArray(t) && t.length === 1 && isObject(t[0])
      && Object.keys(t[0]).length === 1 && isObject(t[0].google_search) && Object.keys(t[0].google_search).length === 0;
    if (!searchOnly) return 'only the search tool is allowed';
  }
  return null;
}

// The model to ask: the secret GEMINI_MODEL when it is a plain model name, else the default above.
export function modelFor(env, name = 'GEMINI_MODEL', fallback = GEMINI_MODEL) {
  const wanted = (env(name) || '').trim();
  return /^[a-z0-9][a-z0-9.-]{0,63}$/i.test(wanted) ? wanted : fallback;
}

export function aiPaused(env) {
  return /^(false|0|off|no)$/i.test((env('AI_ENABLED') || '').trim());
}

const HARD_STOP_BYTES = 32 * 1024 * 1024;   // past this, stop reading and just answer

async function readCapped(req) {
  if (!req.body) return { text: '' };
  const reader = req.body.getReader();
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BODY_BYTES) { tooLarge = true; chunks.length = 0; } else if (!tooLarge) { chunks.push(value); }
      if (bytes > HARD_STOP_BYTES) { await reader.cancel(); break; }
    }
  } catch (_e) {
    return { failed: true };
  }
  if (tooLarge) return { tooLarge: true };
  const all = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return { text: new TextDecoder().decode(all) };
}

// The AI model's health, for the admin (audit item 8.5, migration 048). Each time Google says the main model is gone, one line goes into
// the run log (job "ai-model"); when the main model answers again after that, one line says so. The Insights page reads the newest line.
// A failure is written at most once every ten minutes, and a recovery only when the newest line is a failure, so a busy day writes a
// handful of lines, not one per request. Whatever happens here never changes the answer the person gets: no service key, a slow
// database or an error all end quietly. The text holds model names only: no key, no person, nothing typed.
const MODEL_STATUS_JOB = 'ai-model';
const MODEL_FAILURE_REPEAT_MS = 10 * 60 * 1000;
async function noteModelStatus(env, doFetch, working, text, nowMs = Date.now()) {
  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  try {
    const latest = await doFetch(`${url}/rest/v1/job_runs?select=ok,started_at&job=eq.${MODEL_STATUS_JOB}&order=started_at.desc&limit=1`,
      { headers, signal: AbortSignal.timeout(2000) });
    const rows = latest.ok ? await latest.json() : [];
    const last = Array.isArray(rows) ? rows[0] : null;
    if (working) {
      if (!last || last.ok !== false) return;
    } else if (last && last.ok === false && nowMs - Date.parse(last.started_at) < MODEL_FAILURE_REPEAT_MS) {
      return;
    }
    await doFetch(`${url}/rest/v1/job_runs`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ job: MODEL_STATUS_JOB, triggered_by: 'app', ok: working, finished_at: new Date(nowMs).toISOString(), error: working ? null : text }),
      signal: AbortSignal.timeout(2000),
    });
  } catch (_e) {
    // a note that could not be written never changes the answer
  }
}

// Written after the answer is ready; on Supabase's runtime it finishes in the background, elsewhere it is waited for.
function inBackground(promise) {
  try {
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime && typeof EdgeRuntime.waitUntil === 'function') { EdgeRuntime.waitUntil(promise); return null; }
  } catch (_e) { /* not on that runtime */ }
  return promise;
}

// Takes one request back off the person's day when GOOGLE failed (migration 049): a server error, "too many requests" or a missing
// model. Never for a timeout or a network error (the request may have been billed) or a bad request. Only the server's own key can do
// this; it can never change the answer the person gets.
async function giveBackSlot(env, doFetch, slot) {
  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key || !slot || !slot.user || !slot.day) return;
  try {
    await doFetch(`${url}/rest/v1/rpc/ai_give_back_slot`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user: slot.user, p_day: slot.day }),
      signal: AbortSignal.timeout(2000),
    });
  } catch (_e) {
    // a refund that could not be made is not worth failing the answer for
  }
}

const googleFault = (res, text) => res.status >= 500 || res.status === 429 || modelGone(res, text);

async function takeSlot(req, env, doFetch) {
  const auth = req.headers.get('authorization');
  const url = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY') || req.headers.get('apikey');
  if (!auth || !url || !anon) return { error: true };
  let res;
  try {
    res = await doFetch(`${url}/rest/v1/rpc/ai_take_slot`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_limit: DAILY_AI_LIMIT }),
    });
  } catch (_e) {
    return { error: true };
  }
  if (!res.ok) return { error: true };
  try {
    const out = await res.json();
    return out && typeof out.ok === 'boolean' ? out : { error: true };
  } catch (_e) {
    return { error: true };
  }
}

// One call to Gemini. The key is sent in a header (never in the address). Returns the fetch Response, or
// { failure } for a timeout or a network error.
async function askGemini(doFetch, model, apiKey, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  try {
    return await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });
  } catch (e) {
    return { failure: e && e.name === 'TimeoutError'
      ? { ok: false, status: 504, error: 'Gemini took too long to answer.' }
      : { ok: false, status: 502, error: 'Network error reaching Gemini.' } };
  }
}

// Google answers a retired or misspelt model with 404 ("not found").
const modelGone = (res, text) => res.status === 404 && /not found|not supported/i.test(text || '');

export async function handleRequest(req, { env, fetch: doFetch }) {
  const cors = corsFor(req, env);
  const reply = (obj) => jsonResponse(obj, cors);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }

  if (aiPaused(env)) {
    return reply({ ok: false, status: 503, reason: 'paused', error: 'AI is paused right now.' });
  }

  // Read the whole upload even when it is too big: answering before the body is read leaves
  // the connection hanging (seen on the real runtime with a 4.3 MB body), so a person who
  // sends too much would wait forever instead of being told. Only the first MAX_BODY_BYTES
  // are ever kept.
  const upload = await readCapped(req);
  if (upload.failed) {
    return reply({ ok: false, status: 400, error: 'Invalid JSON body.' });
  }
  if (upload.tooLarge) {
    return reply({ ok: false, status: 413, reason: 'too_large', error: 'That request is too large.' });
  }
  const raw = upload.text;

  let body;
  try {
    body = JSON.parse(raw);
  } catch (_e) {
    return reply({ ok: false, status: 400, error: 'Invalid JSON body.' });
  }

  const problem = shapeProblem(body);
  if (problem) {
    return reply({ ok: false, status: 400, reason: 'bad_request', error: `Not a request this app makes: ${problem}.` });
  }

  const slot = await takeSlot(req, env, doFetch);
  if (slot.error) {
    return reply({ ok: false, status: 503, reason: 'usage_check_failed', error: 'Could not check the AI allowance. Try again in a moment.' });
  }
  if (!slot.ok) {
    return reply({
      ok: false, status: 429, reason: 'daily_cap', used: slot.used, limit: slot.limit,
      error: `You have used today's ${slot.limit} AI requests. The count resets at midnight UTC.`,
    });
  }

  const apiKey = env('GEMINI_API_KEY');
  if (!apiKey) {
    return reply({ ok: false, status: 500, error: 'Server is missing GEMINI_API_KEY.' });
  }

  const model = modelFor(env);
  let geminiRes = await askGemini(doFetch, model, apiKey, body);
  if (geminiRes.failure) return reply(geminiRes.failure);

  let text;
  try {
    text = await geminiRes.text();
  } catch (e) {
    if (e && e.name === 'TimeoutError') {
      return reply({ ok: false, status: 504, error: 'Gemini took too long to answer.' });
    }
    return reply({ ok: false, status: 502, error: 'Network error reaching Gemini.' });
  }

  // The main model is gone and a fallback was chosen: ask once more with it. This is the same person's
  // same request (the allowance was taken once above), and only when GEMINI_FALLBACK_MODEL is set.
  let mainModelGone = false;
  let fallbackModel = '';
  if (!geminiRes.ok && modelGone(geminiRes, text)) {
    mainModelGone = true;
    const fallback = modelFor(env, 'GEMINI_FALLBACK_MODEL', '');
    if (fallback && fallback !== model) {
      fallbackModel = fallback;
      geminiRes = await askGemini(doFetch, fallback, apiKey, body);
      if (geminiRes.failure) return reply(geminiRes.failure);
      try {
        text = await geminiRes.text();
      } catch (e) {
        return reply(e && e.name === 'TimeoutError'
          ? { ok: false, status: 504, error: 'Gemini took too long to answer.' }
          : { ok: false, status: 502, error: 'Network error reaching Gemini.' });
      }
    }
  }

  // Tell the admin if the main model is gone, or that it is working again (see noteModelStatus).
  const noted = inBackground(mainModelGone
    ? noteModelStatus(env, doFetch, false, fallbackModel
      ? `The model "${model}" was not found; the fallback "${fallbackModel}" ${geminiRes.ok ? 'is answering instead' : 'was asked and did not answer either'}.`
      : `The model "${model}" was not found, and no fallback model is set, so AI requests are failing.`)
    : (geminiRes.ok ? noteModelStatus(env, doFetch, true, null) : null));
  if (noted) await noted;

  if (!geminiRes.ok) {
    if (googleFault(geminiRes, text)) {
      const refunded = inBackground(giveBackSlot(env, doFetch, slot));
      if (refunded) await refunded;
    }
    return reply({ ok: false, status: geminiRes.status, error: text });
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_e) {
    return reply({ ok: false, status: 502, error: 'Invalid response from Gemini.' });
  }

  return reply({ ok: true, body: parsed });
}
