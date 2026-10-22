// The Gemini proxy's rules (supabase/functions/gemini-proxy/core.mjs) and the client's side of them
// (js/ai.js). The proxy is run for real against a fake database and a fake Gemini.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  handleRequest, shapeProblem, aiPaused, MAX_BODY_BYTES, DAILY_AI_LIMIT, GEMINI_MODEL,
  originAllowed, corsFor, modelFor,
} from '../supabase/functions/gemini-proxy/core.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------- a fake Supabase + Gemini around the proxy ----------
function setup({ env = {}, used = 0, slotFails = false, gemini, statusRows = [], statusFails = false, refundFails = false } = {}) {
  const calls = { slot: [], gemini: [], geminiHeaders: [], statusReads: 0, statusWrites: [], refunds: [] };
  let count = used;
  const e = { GEMINI_API_KEY: 'k', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', ...env };
  const fakeFetch = async (url, init) => {
    if (String(url).includes('/rest/v1/rpc/ai_take_slot')) {
      calls.slot.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      if (slotFails) return new Response('boom', { status: 500 });
      const limit = JSON.parse(init.body).p_limit;
      if (count >= limit) return Response.json({ ok: false, used: count, limit });
      count += 1;
      return Response.json({ ok: true, used: count, limit, user: 'user-1', day: '2026-10-21' });
    }
    if (String(url).includes('/rest/v1/rpc/ai_give_back_slot')) {      // migration 049, called by the server with its own key
      if (refundFails) throw new Error('the database is not answering');
      calls.refunds.push({ body: JSON.parse(init.body), headers: init.headers });
      if (count > 0) count -= 1;
      return new Response(null, { status: 204 });
    }
    if (String(url).includes('/rest/v1/job_runs')) {          // the model-health notes (migration 048), kept apart from Gemini calls
      if (statusFails) throw new Error('the database is not answering');
      if (init.method === 'POST') {
        const row = JSON.parse(init.body);
        calls.statusWrites.push({ row, headers: init.headers });
        statusRows.unshift({ ok: row.ok, started_at: new Date().toISOString() });
        return new Response(null, { status: 201 });
      }
      calls.statusReads += 1;
      return Response.json(statusRows.slice(0, 1));
    }
    calls.gemini.push({ url: String(url), body: JSON.parse(init.body), signal: init.signal });
    calls.geminiHeaders.push(init.headers || {});
    if (gemini) return gemini(url, init);
    return Response.json({ candidates: [{ content: { parts: [{ text: 'hello' }] } }] });
  };
  const call = (body, headers = {}) => handleRequest(
    new Request('https://x.supabase.co/functions/v1/gemini-proxy', {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', apikey: 'anon-from-client', 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { env: (k) => e[k], fetch: fakeFetch },
  ).then((r) => r.json());
  return { call, calls, used: () => count };
}

const TEXT = { contents: [{ parts: [{ text: 'hi' }] }] };

// ---------- the happy path and what is counted ----------
test('a normal call reaches Gemini once, counted for the caller with the caller\'s own token', async () => {
  const s = setup();
  const out = await s.call(TEXT);
  assert.equal(out.ok, true);
  assert.equal(out.body.candidates[0].content.parts[0].text, 'hello');
  assert.equal(s.calls.gemini.length, 1);
  assert.deepEqual(plain(s.calls.gemini[0].body), TEXT);
  assert.equal(s.calls.slot.length, 1);
  assert.equal(s.calls.slot[0].headers.Authorization, 'Bearer user-token');
  assert.equal(s.calls.slot[0].headers.apikey, 'anon');
  assert.equal(s.calls.slot[0].body.p_limit, DAILY_AI_LIMIT);
  assert.ok(s.calls.gemini[0].signal, 'the Gemini call has a timeout');
});

test('over the daily cap: a plain answer, Gemini is never called', async () => {
  const s = setup({ used: DAILY_AI_LIMIT });
  const out = await s.call(TEXT);
  assert.equal(out.ok, false);
  assert.equal(out.status, 429);
  assert.equal(out.reason, 'daily_cap');
  assert.match(out.error, new RegExp(String(DAILY_AI_LIMIT)));
  assert.equal(s.calls.gemini.length, 0);
});

test('the daily limit is 5, set in code', () => {
  assert.equal(DAILY_AI_LIMIT, 5);
});

test('the cap holds across a run of calls: exactly five get through, the rest are refused', async () => {
  const s = setup();
  const results = [];
  for (let i = 0; i < 8; i++) results.push((await s.call(TEXT)).ok);
  assert.deepEqual(results, [true, true, true, true, true, false, false, false]);
  assert.equal(s.calls.gemini.length, 5);
});

test('the refusal names the limit', async () => {
  const s = setup({ used: DAILY_AI_LIMIT });
  const out = await s.call(TEXT);
  assert.equal(out.reason, 'daily_cap');
  assert.equal(out.limit, DAILY_AI_LIMIT);
  assert.match(out.error, /5 AI requests/);
});

test('no secret or caller can change the limit: an AI_DAILY_LIMIT secret is ignored, and the proxy always sends the constant', async () => {
  const s = setup({ env: { AI_DAILY_LIMIT: '500' } });
  for (let i = 0; i < 7; i++) await s.call(TEXT);
  assert.equal(s.calls.gemini.length, 5);
  assert.ok(s.calls.slot.every((c) => c.body.p_limit === DAILY_AI_LIMIT));
});

test('if the allowance cannot be checked, nothing is sent to Gemini', async () => {
  const s = setup({ slotFails: true });
  const out = await s.call(TEXT);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'usage_check_failed');
  assert.equal(s.calls.gemini.length, 0);
});

test('without a signed-in token there is no allowance to check, so nothing is sent', async () => {
  const s = setup();
  const out = await s.call(TEXT, { authorization: '' });
  assert.equal(out.ok, false);
  assert.equal(s.calls.gemini.length, 0);
});

// ---------- the kill switch ----------
test('AI_ENABLED=false pauses everything before the database or Gemini is touched', async () => {
  const s = setup({ env: { AI_ENABLED: 'false' } });
  const out = await s.call(TEXT);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'paused');
  assert.equal(s.calls.slot.length, 0);
  assert.equal(s.calls.gemini.length, 0);
  assert.equal(aiPaused((k) => ({ AI_ENABLED: 'FALSE' }[k])), true);
  assert.equal(aiPaused((k) => ({ AI_ENABLED: 'true' }[k])), false);
  assert.equal(aiPaused(() => undefined), false);
});

// ---------- size and shape ----------
test('a body over the size cap is refused without parsing it or counting it', async () => {
  const s = setup();
  const big = { contents: [{ parts: [{ text: 'x'.repeat(MAX_BODY_BYTES + 10) }] }] };
  const out = await s.call(big);
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'too_large');
  assert.equal(s.calls.slot.length, 0);
  assert.equal(s.calls.gemini.length, 0);
});

test('an oversize upload is read to the end before the refusal (answering early hangs the real runtime)', async () => {
  let pulled = 0;
  const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
  const total = Math.ceil((MAX_BODY_BYTES + 200000) / chunk.length);
  const stream = new ReadableStream({
    pull(controller) { if (pulled < total) { pulled += 1; controller.enqueue(chunk); } else controller.close(); },
  });
  const req = new Request('https://x.supabase.co/functions/v1/gemini-proxy', {
    method: 'POST', body: stream, duplex: 'half', headers: { authorization: 'Bearer t', 'content-length': String(total * chunk.length) },
  });
  const res = await handleRequest(req, { env: (k) => ({ GEMINI_API_KEY: 'k' }[k]), fetch: async () => { throw new Error('must not be called'); } });
  assert.equal((await res.json()).reason, 'too_large');
  assert.equal(pulled, total, 'every chunk of the upload was consumed');
});

test('invalid JSON is refused', async () => {
  const s = setup();
  const out = await s.call('{not json');
  assert.equal(out.status, 400);
  assert.equal(s.calls.gemini.length, 0);
});

test('a request shape the app never sends is refused and not counted', async () => {
  const s = setup();
  const bad = [
    { contents: [{ parts: [{ text: 'hi' }] }], safetySettings: [] },
    { contents: [{ parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 100000 } },
    { contents: [{ parts: [{ text: 'hi' }] }], generationConfig: { responseMimeType: 'text/x.enum', responseSchema: {} } },
    { contents: [{ parts: [{ text: 'hi' }] }], tools: [{ codeExecution: {} }] },
    { contents: [{ parts: [{ text: 'hi' }] }], tools: [{ google_search: {} }, { google_search: {} }] },
    { contents: [{ parts: [{ fileData: { fileUri: 'https://example.com/a.mp4' } }] }] },
    { contents: [{ parts: [{ inlineData: { mimeType: 'application/pdf', data: 'AAAA' } }] }] },
    { contents: [{ role: 'system', parts: [{ text: 'hi' }] }] },
    { contents: [] },
    { systemInstruction: { parts: [{ text: 'x' }] } },
    { contents: [{ parts: [{ text: 'hi' }] }], systemInstruction: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } },
    { contents: [{ parts: Array.from({ length: 9 }, () => ({ text: 'x' })) }] },
    ['not', 'an', 'object'],
    '"text"',   // valid JSON, but a string
  ];
  for (const body of bad) {
    const out = await s.call(body);
    assert.equal(out.ok, false, JSON.stringify(body).slice(0, 80));
    assert.equal(out.reason, 'bad_request', JSON.stringify(body).slice(0, 80));
  }
  assert.equal(s.calls.slot.length, 0, 'refused requests use no allowance');
  assert.equal(s.calls.gemini.length, 0);
});

// ---------- Gemini-side failures keep the old envelope ----------
test('a Gemini error is passed along in the old shape', async () => {
  const s = setup({ gemini: async () => new Response('{"error":"busy"}', { status: 429 }) });
  const out = await s.call(TEXT);
  assert.deepEqual(plain(out), { ok: false, status: 429, error: '{"error":"busy"}' });
});

test('a Gemini timeout is its own friendly answer', async () => {
  const s = setup({ gemini: async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; } });
  const out = await s.call(TEXT);
  assert.equal(out.status, 504);
});

test('a network failure to Gemini is a 502', async () => {
  const s = setup({ gemini: async () => { throw new TypeError('fetch failed'); } });
  const out = await s.call(TEXT);
  assert.equal(out.status, 502);
});

// ---------- the real client against the real allow-list ----------
function loadAi({ invoke, sleeps = [] } = {}) {
  const sent = [];
  const ctx = {
    console,
    Math,
    JSON,
    Promise,
    isSafeUrl: () => true,
    familyMemberDisplayName: (m) => m.name,
    setTimeout: (fn, ms) => { sleeps.push(ms); fn(); return 0; },
    supabaseClient: {
      functions: {
        invoke: async (name, { body }) => {
          sent.push(plain(body));
          if (invoke) return invoke(sent.length, body);
          return { data: { ok: true, body: { candidates: [{ content: { parts: [{ text: '{"dishes":[],"places":[],"insights":[],"matchingIds":[],"groups":[]}' }] } }] } }, error: null };
        },
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(`${readFileSync(new URL('../js/ai.js', import.meta.url), 'utf8')}; this.AteWithMeAI = AteWithMeAI;`, ctx);
  return { ai: ctx.AteWithMeAI, sent };
}

test('every request js/ai.js builds is accepted by the proxy\'s allow-list', async () => {
  const { ai, sent } = loadAi();
  const entry = { id: 'e1', food: 'dal' };
  const context = { today: '2026-10-11', weekday: 'Sunday', time: '12:00', familyMembers: [{ name: 'Mum', relationship: 'mother' }], entries: [entry] };
  await ai.extractEntryFromText('dal at home', context);
  await ai.extractEntryFromText('', { ...context, photo: { dataUrl: 'data:image/jpeg;base64,AAAA' } });
  await ai.askAboutJournal('what did I eat?', [{ role: 'user', text: 'hi' }, { role: 'ai', text: 'hello' }], context);
  await ai.generateInsights(context);
  await ai.semanticSearchEntries('spicy', [entry]);
  await ai.findDuplicatePlaces(['A', 'B']);
  await ai.findDuplicateCompanionNames(['A', 'B']);
  await ai.findMenuMatches({ name: 'Saffron', city: 'Edison' }, 'dal', 'data:image/jpeg;base64,AAAA');
  await ai.findPlacesOnTheWeb('Edison', 'thai');
  assert.equal(sent.length, 9);
  sent.forEach((body, i) => assert.equal(shapeProblem(body), null, `request ${i}: ${shapeProblem(body)}`));
});

test('the client tells the daily cap, the pause and a busy Gemini apart', async () => {
  const cap = loadAi({ invoke: async () => ({ data: { ok: false, status: 429, reason: 'daily_cap', used: 30, limit: 30, error: "You have used today's 30 AI requests. The count resets at midnight UTC." }, error: null }) });
  await assert.rejects(cap.ai.generateInsights({ today: 'x', entries: [] }), (e) => e.code === 'DAILY_CAP' && e.limit === 30);
  assert.equal(cap.sent.length, 1, 'no retry when the allowance is used up');
  const words = cap.ai.friendlyErrorMessage({ code: 'DAILY_CAP', limit: 30, message: "You have used today's 30 AI requests. The count resets at midnight UTC." });
  assert.match(words, /all 30 of today's AI requests/);
  assert.match(words, /come back at .* (today|tomorrow)/);
  assert.doesNotMatch(words, /UTC|midnight/, 'the person is told their own time, not the server\'s');
  assert.match(words, /still log and edit meals yourself, browse and search your journal, and share/);

  const paused = loadAi({ invoke: async () => ({ data: { ok: false, status: 503, reason: 'paused', error: 'AI is paused right now.' }, error: null }) });
  await assert.rejects(paused.ai.generateInsights({ today: 'x', entries: [] }), (e) => e.code === 'AI_PAUSED');
  assert.match(paused.ai.friendlyErrorMessage({ code: 'AI_PAUSED' }), /paused/);

  const big = loadAi({ invoke: async () => ({ data: { ok: false, status: 413, reason: 'too_large', error: 'big' }, error: null }) });
  await assert.rejects(big.ai.generateInsights({ today: 'x', entries: [] }), (e) => e.code === 'TOO_LARGE');
});

test('a busy Gemini (429 with no reason) is retried once after a pause, then reported', async () => {
  const sleeps = [];
  const busy = { data: { ok: false, status: 429, error: 'busy' }, error: null };
  const once = loadAi({ sleeps, invoke: async (n) => (n === 1 ? busy : { data: { ok: true, body: { candidates: [{ content: { parts: [{ text: '{"insights":["a"]}' }] } }] } }, error: null }) });
  assert.deepEqual(await once.ai.generateInsights({ today: 'x', entries: [] }), ['a']);
  assert.equal(once.sent.length, 2);
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0] >= 1200 && sleeps[0] <= 2700, `pause was ${sleeps[0]} ms`);

  const always = loadAi({ sleeps: [], invoke: async () => busy });
  await assert.rejects(always.ai.generateInsights({ today: 'x', entries: [] }), (e) => e.code === 'RATE_LIMIT');
  assert.equal(always.sent.length, 2, 'one retry, not a loop');
});

test('the daily allowance comes back at the next 00:00 UTC, said in the person\'s own clock', () => {
  const { ai } = loadAi();
  const saved = process.env.TZ;
  const now = new Date('2026-10-17T10:00:00Z');
  const say = (tz) => { process.env.TZ = tz; return ai.dailyCapResetPhrase(now).replace(/\s+/g, ' '); };
  try {
    assert.equal(say('America/Los_Angeles'), '5:00 PM today');
    assert.equal(say('Asia/Kolkata'), '5:30 AM tomorrow');
    assert.equal(say('UTC'), '12:00 AM tomorrow');
    assert.equal(say('Pacific/Auckland'), '1:00 PM tomorrow');
    // just after the reset the next one is a day away
    process.env.TZ = 'UTC';
    assert.equal(ai.dailyCapResetPhrase(new Date('2026-10-18T00:00:01Z')).replace(/\s+/g, ' '), '12:00 AM tomorrow');
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test('an unknown limit still gives a plain, honest message', () => {
  const { ai } = loadAi();
  assert.match(ai.friendlyErrorMessage({ code: 'DAILY_CAP' }), /^You've used today's AI requests\. They come back at /);
  assert.match(ai.friendlyErrorMessage({ code: 'DAILY_CAP', limit: 1 }), /^You've used today's AI request\. /);
});

// ---------- the key stays out of the address (audit 7.14) ----------
test('the Gemini key travels in a header, never in the address', async () => {
  const s = setup({ env: { GEMINI_API_KEY: 'sekrit-key-123' } });
  await s.call(TEXT);
  const sent = s.calls.gemini[0];
  assert.doesNotMatch(sent.url, /key=|sekrit-key-123/);
  assert.equal(sent.url, `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`);
  assert.equal(s.calls.geminiHeaders[0]['x-goog-api-key'], 'sekrit-key-123');
});

// ---------- the model is a setting (audit 8.5) ----------
test('GEMINI_MODEL changes the model with no code change; a bad name is ignored', async () => {
  const set = setup({ env: { GEMINI_MODEL: 'gemini-9-flash' } });
  await set.call(TEXT);
  assert.match(set.calls.gemini[0].url, /\/models\/gemini-9-flash:generateContent$/);
  for (const bad of ['../../etc', 'x?key=1', 'a/b', 'gem ini', '-lead', '', 'x'.repeat(80), 'm:generateContent#']) {
    assert.equal(modelFor((k) => ({ GEMINI_MODEL: bad }[k])), GEMINI_MODEL, `rejected: ${bad}`);
  }
  assert.equal(modelFor(() => undefined), GEMINI_MODEL);
  assert.equal(modelFor((k) => ({ GEMINI_MODEL: '  gemini-3.6-pro  ' }[k])), 'gemini-3.6-pro');
});

test('a retired main model falls back once, only when a fallback was chosen, without a second allowance', async () => {
  const gone = () => new Response(JSON.stringify({ error: { message: 'models/gemini-old is not found for API version v1beta' } }), { status: 404 });
  const urls = [];
  const gemini = (url) => { urls.push(String(url)); return /gemini-old/.test(String(url)) ? gone() : Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }); };
  const withFallback = setup({ env: { GEMINI_MODEL: 'gemini-old', GEMINI_FALLBACK_MODEL: 'gemini-new' }, gemini });
  const out = await withFallback.call(TEXT);
  assert.equal(out.ok, true);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /models\/gemini-new:generateContent$/);
  assert.equal(withFallback.used(), 1, 'one allowance for one request');

  urls.length = 0;
  const without = setup({ env: { GEMINI_MODEL: 'gemini-old' }, gemini });
  const none = await without.call(TEXT);
  assert.equal(none.ok, false);
  assert.equal(none.status, 404);
  assert.equal(urls.length, 1, 'no fallback chosen: no second call');
});

test('the fallback is not tried for other failures (a bad key, a busy service)', async () => {
  const urls = [];
  const gemini = (url) => { urls.push(String(url)); return new Response('{"error":{"message":"API key not valid"}}', { status: 400 }); };
  const s = setup({ env: { GEMINI_FALLBACK_MODEL: 'gemini-new' }, gemini });
  const out = await s.call(TEXT);
  assert.equal(out.status, 400);
  assert.equal(urls.length, 1);
});

// ---------- who may call it from a browser (audit 16.5) ----------
test('only the app\'s own addresses (and a developer\'s machine) are allowed to read the answer', () => {
  const yes = ['https://atewithme.netlify.app', 'https://atewithme.com', 'https://www.atewithme.com',
    'https://beta--atewithme.netlify.app', 'https://deploy-preview-12--atewithme.netlify.app',
    'http://localhost:5174', 'http://localhost', 'http://127.0.0.1:5175'];
  const no = ['https://evil.example', 'https://atewithme.netlify.app.evil.example', 'http://atewithme.netlify.app',
    'https://atewithme.com.evil.example', 'https://evilatewithme.com', 'https://x.evil.example--atewithme.netlify.app',
    'https://localhost:5174', 'http://localhost.evil.example', 'https://evilatewithme.netlify.app', 'https://a.b--atewithme.netlify.app', 'http://localhost:99999999', 'null', '', undefined, null, 'https://atewithme.netlify.app/'];
  for (const o of yes) assert.equal(originAllowed(o), true, o);
  for (const o of no) assert.equal(originAllowed(o), false, String(o));
  assert.equal(originAllowed('https://extra.example', 'https://extra.example, https://b.example'), true);
  assert.equal(originAllowed('https://other.example', 'https://extra.example'), false);
});

test('the answer names the caller\'s address only when it is allowed; a stranger gets no permission header', async () => {
  const run = async (origin) => {
    const e = { GEMINI_API_KEY: 'k', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a' };
    const fetchStub = async (url) => (String(url).includes('ai_take_slot') ? Response.json({ ok: true, used: 1, limit: 5 }) : Response.json({ candidates: [] }));
    const headers = { authorization: 'Bearer t', 'content-type': 'application/json', ...(origin ? { origin } : {}) };
    const res = await handleRequest(new Request('https://x.supabase.co/f', { method: 'POST', headers, body: JSON.stringify(TEXT) }), { env: (k) => e[k], fetch: fetchStub });
    return res.headers;
  };
  assert.equal((await run('https://atewithme.netlify.app')).get('access-control-allow-origin'), 'https://atewithme.netlify.app');
  assert.equal((await run('https://evil.example')).get('access-control-allow-origin'), null);
  assert.equal((await run(undefined)).get('access-control-allow-origin'), null, 'not a browser: nothing to allow');
  assert.equal((await run('https://evil.example')).get('vary'), 'Origin');
  assert.notEqual((await run('https://atewithme.netlify.app')).get('access-control-allow-origin'), '*');
});

test('the preflight answer follows the same rule', async () => {
  const pre = (origin) => handleRequest(new Request('https://x.supabase.co/f', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } }), { env: () => undefined, fetch });
  assert.equal((await pre('https://atewithme.com')).headers.get('access-control-allow-origin'), 'https://atewithme.com');
  assert.equal((await pre('https://evil.example')).headers.get('access-control-allow-origin'), null);
  assert.equal(corsFor(new Request('https://x', { headers: { origin: 'https://evil.example' } }), () => undefined)['Access-Control-Allow-Origin'], undefined);
});

// ---------- the model's health, for the admin (audit item 8.5) ----------
const GONE = () => new Response(JSON.stringify({ error: { message: 'models/old-model is not found for API version v1beta' } }), { status: 404 });
const SERVICE = { SUPABASE_SERVICE_ROLE_KEY: 'service-key' };

test('when the main model is gone and nothing else is set, one note is written and the person gets the same answer as before', async () => {
  const s = setup({ env: SERVICE, gemini: GONE });
  const out = await s.call(TEXT);
  assert.equal(out.ok, false);
  assert.equal(out.status, 404, 'the answer is unchanged');
  assert.equal(s.calls.statusWrites.length, 1);
  const w = s.calls.statusWrites[0];
  assert.equal(w.row.job, 'ai-model');
  assert.equal(w.row.triggered_by, 'app');
  assert.equal(w.row.ok, false);
  assert.match(w.row.error, new RegExp(`The model "${GEMINI_MODEL}" was not found, and no fallback model is set`));
  assert.equal(w.headers.Authorization, 'Bearer service-key', 'written with the server\'s own key');
});

test('when a fallback answers, the note says the fallback is in use, and the person is served', async () => {
  const s = setup({ env: { ...SERVICE, GEMINI_FALLBACK_MODEL: 'backup-model' }, gemini: (url) => (String(url).includes('backup-model') ? Response.json({ candidates: [] }) : GONE()) });
  const out = await s.call(TEXT);
  assert.equal(out.ok, true);
  assert.equal(s.calls.statusWrites.length, 1);
  assert.match(s.calls.statusWrites[0].row.error, /the fallback "backup-model" is answering instead/);
  assert.equal(s.calls.statusWrites[0].row.ok, false, 'still a warning: the main model is gone');
});

test('when the fallback is gone too, the note says so', async () => {
  const s = setup({ env: { ...SERVICE, GEMINI_FALLBACK_MODEL: 'backup-model' }, gemini: GONE });
  await s.call(TEXT);
  assert.match(s.calls.statusWrites[0].row.error, /did not answer either/);
});

test('a failure is written at most once every ten minutes, however many requests meet it', async () => {
  const s = setup({ env: SERVICE, gemini: GONE });
  for (let i = 0; i < 4; i++) await s.call(TEXT);
  assert.equal(s.calls.statusWrites.length, 1);
  const old = setup({ env: SERVICE, gemini: GONE, statusRows: [{ ok: false, started_at: new Date(Date.now() - 11 * 60 * 1000).toISOString() }] });
  await old.call(TEXT);
  assert.equal(old.calls.statusWrites.length, 1, 'after ten minutes it is said again');
});

test('when the model answers again, one note says so; further good answers write nothing', async () => {
  const rows = [{ ok: false, started_at: new Date(Date.now() - 3600 * 1000).toISOString() }];
  const s = setup({ env: SERVICE, statusRows: rows });
  await s.call(TEXT);
  assert.equal(s.calls.statusWrites.length, 1);
  assert.equal(s.calls.statusWrites[0].row.ok, true);
  assert.equal(s.calls.statusWrites[0].row.error, null);
  await s.call(TEXT); await s.call(TEXT);
  assert.equal(s.calls.statusWrites.length, 1, 'no more notes while it keeps working');
});

test('an ordinary good answer when nothing was ever wrong writes nothing', async () => {
  const s = setup({ env: SERVICE });
  await s.call(TEXT);
  assert.equal(s.calls.statusWrites.length, 0);
  assert.equal(s.calls.statusReads, 1, 'one quick look at the newest note');
});

test('other kinds of Gemini failure (a 500, a quota) are not reported as a missing model', async () => {
  for (const status of [500, 429, 400, 403]) {
    const s = setup({ env: SERVICE, gemini: () => new Response('{"error":"x"}', { status }) });
    const out = await s.call(TEXT);
    assert.equal(out.status, status);
    assert.equal(s.calls.statusWrites.length, 0, `status ${status}`);
  }
});

test('without the service key, or when the database does not answer, nothing is written and nothing changes for the person', async () => {
  const noKey = setup({ gemini: GONE });
  assert.equal((await noKey.call(TEXT)).status, 404);
  assert.equal(noKey.calls.statusWrites.length + noKey.calls.statusReads, 0);
  const down = setup({ env: SERVICE, gemini: GONE, statusFails: true });
  assert.equal((await down.call(TEXT)).status, 404, 'the answer is the same');
  const downOk = setup({ env: SERVICE, statusFails: true });
  assert.equal((await downOk.call(TEXT)).ok, true);
});

test('the note holds model names only: no key, no person, nothing typed', async () => {
  const s = setup({ env: { ...SERVICE, GEMINI_API_KEY: 'super-secret-key-123' }, gemini: GONE });
  await s.call({ contents: [{ parts: [{ text: 'my private diary entry' }] }] });
  const written = JSON.stringify(s.calls.statusWrites[0].row);
  assert.ok(!/super-secret-key-123|private diary|user-token|anon/.test(written), written);
});

// ---------- giving the allowance back when Google fails (audit 5.7, migration 049) ----------
test('a request Google could not answer (500, 503, 429, model gone) is taken back off the person\'s count, with the server\'s own key', async () => {
  for (const make of [() => new Response('x', { status: 500 }), () => new Response('x', { status: 503 }), () => new Response('x', { status: 429 }), GONE]) {
    const s = setup({ env: SERVICE, gemini: make });
    const out = await s.call(TEXT);
    assert.equal(out.ok, false);
    assert.equal(s.calls.refunds.length, 1, `status ${out.status}`);
    assert.deepEqual(plain(s.calls.refunds[0].body), { p_user: 'user-1', p_day: '2026-10-21' });
    assert.equal(s.calls.refunds[0].headers.Authorization, 'Bearer service-key');
    assert.equal(s.used(), 0, 'the person is back where they started');
  }
});

test('a request that worked, was refused as a bad request, or may have been billed (timeout, network error) is not given back', async () => {
  const ok = setup({ env: SERVICE });
  await ok.call(TEXT);
  assert.equal(ok.calls.refunds.length, 0);
  assert.equal(ok.used(), 1);
  for (const status of [400, 403, 413]) {
    const s = setup({ env: SERVICE, gemini: () => new Response('x', { status }) });
    await s.call(TEXT);
    assert.equal(s.calls.refunds.length, 0, `status ${status}`);
    assert.equal(s.used(), 1);
  }
  const slow = setup({ env: SERVICE, gemini: () => { const e = new Error('slow'); e.name = 'TimeoutError'; throw e; } });
  assert.equal((await slow.call(TEXT)).status, 504);
  assert.equal(slow.calls.refunds.length, 0);
  const net = setup({ env: SERVICE, gemini: () => { throw new Error('connection reset'); } });
  assert.equal((await net.call(TEXT)).ok, false);
  assert.equal(net.calls.refunds.length, 0);
});

test('when the fallback model answers, the person is served and nothing is given back', async () => {
  const s = setup({ env: { ...SERVICE, GEMINI_FALLBACK_MODEL: 'backup-model' }, gemini: (url) => (String(url).includes('backup-model') ? Response.json({ candidates: [] }) : GONE()) });
  assert.equal((await s.call(TEXT)).ok, true);
  assert.equal(s.calls.refunds.length, 0);
  assert.equal(s.used(), 1);
});

test('without the server\'s key, or when the refund fails, the answer is the same and nothing is broken', async () => {
  const noKey = setup({ gemini: () => new Response('x', { status: 500 }) });
  assert.equal((await noKey.call(TEXT)).status, 500);
  assert.equal(noKey.calls.refunds.length, 0);
  const failing = setup({ env: SERVICE, refundFails: true, gemini: () => new Response('x', { status: 500 }) });
  assert.equal((await failing.call(TEXT)).status, 500);
});

test('a person who is over their limit is refused before Gemini, and nothing is given back for a request that was never counted', async () => {
  const s = setup({ env: SERVICE, used: DAILY_AI_LIMIT, gemini: () => new Response('x', { status: 500 }) });
  const out = await s.call(TEXT);
  assert.equal(out.reason, 'daily_cap');
  assert.equal(s.calls.refunds.length, 0);
  assert.equal(s.calls.gemini.length, 0);
});
