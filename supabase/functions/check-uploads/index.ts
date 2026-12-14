// Checks stored photo and file uploads by what they really are, and strips hidden details (GPS, device, text) from pictures.
// Run every ten minutes by the scheduler (migration 057) or by an admin. Everything it does, and every rule about who may start
// it, is in core.mjs (so it can be tested in Node); this file only wires that to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, BOTH files: index.ts and core.mjs) or
// `supabase functions deploy check-uploads`. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected by
// Supabase itself. Deployed with JWT verification on (the default). Needs migration 057 (the check log, the lists it reads and the
// scheduled job) and migration 029 (the run log and the scheduler secret) applied first.

import { createClient } from 'jsr:@supabase/supabase-js@2';
// @ts-ignore: plain JavaScript module next to this file
import { handleRequest } from './core.mjs';

Deno.serve((req: Request) =>
  handleRequest(req, { env: (name: string) => Deno.env.get(name), createClient }));
