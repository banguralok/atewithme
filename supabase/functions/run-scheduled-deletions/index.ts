// Account erasure, run daily by the scheduler (migration 029) or by an admin. Everything it does, and every rule
// about who may start it, is in core.mjs (so it can be tested in Node); this file only wires that to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, BOTH files: index.ts and core.mjs) or
// `supabase functions deploy run-scheduled-deletions`. SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are injected by Supabase itself. Deployed with JWT verification on (the default).
// Needs migrations 029 (the run log and the scheduler secret) and 039 (the unclaimed-files list) applied first.

import { createClient } from 'jsr:@supabase/supabase-js@2';
// @ts-ignore: plain JavaScript module next to this file
import { handleRequest } from './core.mjs';

Deno.serve((req: Request) =>
  handleRequest(req, { env: (name: string) => Deno.env.get(name), createClient }));
