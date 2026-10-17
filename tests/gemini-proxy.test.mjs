// The Gemini proxy's rules (supabase/functions/gemini-proxy/core.mjs) and the client's side of them
// (js/ai.js). The proxy is run for real against a fake database and a fake Gemini.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  handleRequest, shapeProblem, aiPaused, MAX_BODY_BYTES, DAILY_AI_LIMIT,
} from '../supabase/functions/gemini-proxy/core.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------- a fake Supabase + Gemini around the proxy ----------
function setup({ env = {}, used = 0, slotFails = false, gemini } = {}) {
  const calls = { slot: [], gemini: [] };
  let count = used;
  const e = { GEMINI_API_KEY: 'k', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', ...env };
  const fakeFetch = async (url, init) => {
    if (String(url).includes('/rest/v1/rpc/ai_take_slot')) {
      calls.slot.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      if (slotFails) return new Response('boom', { status: 500 });
      const limit = JSON.parse(init.body).p_limit;
      if (count >= limit) return Response.json({ ok: false, used: count, limit });
      count += 1;
      return Response.json({ ok: true, used: count, limit });
    }
    calls.gemini.push({ url: String(url), body: JSON.parse(init.body), signal: init.signal });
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
