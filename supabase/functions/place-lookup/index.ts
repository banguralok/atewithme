// Names the place a person is at: Apple Maps for Apple devices, Google's Places service for Android and the rest, so the real keys
// never reach the browser. The rules (kill switch, shape, per-person limit, provider order, timeouts) live in core.mjs so they can
// be tested in Node. This file only wires them to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, BOTH files: index.ts and core.mjs) or
// `supabase functions deploy place-lookup`. Secrets (Edge Functions > Secrets), per project (beta stage and production):
//   APPLE_MAPS_TEAM_ID, APPLE_MAPS_KEY_ID, APPLE_MAPS_PRIVATE_KEY   Apple Maps (Maps ID + Maps key, developer.apple.com)
//   GOOGLE_PLACES_API_KEY                                            Google Places API (New), key restricted to that API
//   PLACES_ENABLED           optional; "false" pauses every look-up at once
// SUPABASE_URL and SUPABASE_ANON_KEY are injected by Supabase itself. Needs migration 066 (place_take_slot and the 'place_lookups'
// limit) applied first. With no provider secret the function answers {ok:false, reason:'not_configured'} and the app falls back to
// OpenStreetMap, so it is safe to deploy before the keys exist.
//
// Deployed with JWT verification on (the default): Supabase rejects any call without a valid signed-in person's token before this
// code runs. Always answers 200 with an {ok, ...} envelope.

// @ts-ignore: plain JavaScript module next to this file
import { handleRequest } from './core.mjs';

Deno.serve((req: Request) =>
  handleRequest(req, { env: (name: string) => Deno.env.get(name), fetch }));
