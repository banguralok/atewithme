// Proxies Gemini API calls so the real API key never reaches the browser.
// The whole invited group shares this one key instead of everyone needing
// their own — see js/ai.js's callGemini() for the client side of this.
//
// The rules (kill switch, size cap, request allow-list, per-person daily cap,
// timeout) live in core.mjs so they can be tested in Node. This file only wires
// them to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, BOTH files) or
// `supabase functions deploy gemini-proxy`. Secrets (Edge Functions > Secrets):
//   GEMINI_API_KEY   required
//   AI_ENABLED       optional; "false" pauses all AI calls at once (the kill switch)
// SUPABASE_URL and SUPABASE_ANON_KEY are injected by Supabase itself.
// The per-person daily limit is the constant DAILY_AI_LIMIT in core.mjs (currently 5): change it there and
// redeploy. Needs migration 024 (the ai_usage table and ai_take_slot()) applied first.
//
// Deployed with JWT verification on (the default) — Supabase rejects any call
// without a valid signed-in user's token before this code ever runs, so this
// isn't an open proxy anyone on the internet could hit.
//
// Always responds 200 with an {ok, ...} envelope, even when the *Gemini*
// call itself fails — that keeps every Gemini-side failure (bad key, rate
// limit, model error) in the envelope's `ok:false` branch instead of
// supabase-js's own error branch, which is reserved for genuinely not
// reaching this function at all.

// @ts-ignore: plain JavaScript module next to this file
import { handleRequest } from './core.mjs';

Deno.serve((req: Request) =>
  handleRequest(req, { env: (name: string) => Deno.env.get(name), fetch }));
