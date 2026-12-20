// Sends the admin alerts that migration 068 queues, as one plain e-mail through Resend. Run every five minutes by the scheduler when
// something is waiting. Everything it does is in core.mjs (so it can be tested in Node); this file only reads the secrets and wires them
// to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, BOTH files: index.ts and core.mjs) or `supabase functions deploy notify-admin`.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase itself. Deployed with JWT verification ON (the default): the scheduler
// sends the project's public key and, in x-cron-secret, a secret the function checks. The one secret you set, on the function in each
// project that should send: RESEND_API_KEY (a Resend key that can only send). Optional: ALERT_TO (default: the admin mailbox) and
// ALERT_FROM (default: "8w/me alerts <alerts@atewithme.com>", on the domain Resend already sends from). With no RESEND_API_KEY nothing
// is sent and nothing is claimed, so alerts wait in the queue.

import { createClient } from 'jsr:@supabase/supabase-js@2';
// @ts-ignore: plain JavaScript module next to this file
import { handleRequest } from './core.mjs';

const env = (name: string) => Deno.env.get(name);

Deno.serve((req: Request) => handleRequest(req, { env, createClient, fetchImpl: fetch.bind(globalThis) }));
