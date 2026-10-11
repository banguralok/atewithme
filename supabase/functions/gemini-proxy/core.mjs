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
//   5. only then the Gemini call, with a timeout.
// Failures that come from Gemini keep their old shape ({ok:false, status, error}).

export const GEMINI_MODEL = 'gemini-3.6-flash';
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
// The daily allowance: how many AI requests one person may make per UTC day. It lives here, in code, on
// purpose: change this number and redeploy the function to change the limit. (An admin portal that edits
// it without a deploy is planned for later; until then this is the one place to change it.)
export const DAILY_AI_LIMIT = 5;
export const GEMINI_TIMEOUT_MS = 55000;

const MAX_CONTENTS = 100;     // chat history in "Ask your journal" grows by two per question
const MAX_PARTS = 8;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(obj) {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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

export async function handleRequest(req, { env, fetch: doFetch }) {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (aiPaused(env)) {
    return jsonResponse({ ok: false, status: 503, reason: 'paused', error: 'AI is paused right now.' });
  }

  // Read the whole upload even when it is too big: answering before the body is read leaves
  // the connection hanging (seen on the real runtime with a 4.3 MB body), so a person who
  // sends too much would wait forever instead of being told. Only the first MAX_BODY_BYTES
  // are ever kept.
  const upload = await readCapped(req);
  if (upload.failed) {
    return jsonResponse({ ok: false, status: 400, error: 'Invalid JSON body.' });
  }
  if (upload.tooLarge) {
    return jsonResponse({ ok: false, status: 413, reason: 'too_large', error: 'That request is too large.' });
  }
  const raw = upload.text;

  let body;
  try {
    body = JSON.parse(raw);
  } catch (_e) {
    return jsonResponse({ ok: false, status: 400, error: 'Invalid JSON body.' });
  }

  const problem = shapeProblem(body);
  if (problem) {
    return jsonResponse({ ok: false, status: 400, reason: 'bad_request', error: `Not a request this app makes: ${problem}.` });
  }

  const slot = await takeSlot(req, env, doFetch);
  if (slot.error) {
    return jsonResponse({ ok: false, status: 503, reason: 'usage_check_failed', error: 'Could not check the AI allowance. Try again in a moment.' });
  }
  if (!slot.ok) {
    return jsonResponse({
      ok: false, status: 429, reason: 'daily_cap', used: slot.used, limit: slot.limit,
      error: `You have used today's ${slot.limit} AI requests. The count resets at midnight UTC.`,
    });
  }

  const apiKey = env('GEMINI_API_KEY');
  if (!apiKey) {
    return jsonResponse({ ok: false, status: 500, error: 'Server is missing GEMINI_API_KEY.' });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let geminiRes;
  try {
    geminiRes = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    });
  } catch (e) {
    if (e && e.name === 'TimeoutError') {
      return jsonResponse({ ok: false, status: 504, error: 'Gemini took too long to answer.' });
    }
    return jsonResponse({ ok: false, status: 502, error: 'Network error reaching Gemini.' });
  }

  let text;
  try {
    text = await geminiRes.text();
  } catch (e) {
    if (e && e.name === 'TimeoutError') {
      return jsonResponse({ ok: false, status: 504, error: 'Gemini took too long to answer.' });
    }
    return jsonResponse({ ok: false, status: 502, error: 'Network error reaching Gemini.' });
  }

  if (!geminiRes.ok) {
    return jsonResponse({ ok: false, status: geminiRes.status, error: text });
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_e) {
    return jsonResponse({ ok: false, status: 502, error: 'Invalid response from Gemini.' });
  }

  return jsonResponse({ ok: true, body: parsed });
}
