// Sends queued push notifications (migration 054). Run each minute by the scheduler when something is waiting. Everything it does is in
// core.mjs and transports.mjs (so it can be tested in Node); this file only reads the secrets and wires them to Deno.
//
// Deploy via the Supabase connection (deploy_edge_function, ALL THREE files: index.ts, core.mjs and transports.mjs) or
// `supabase functions deploy send-push`. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase itself. Deployed with JWT
// verification ON (the default): the scheduler sends the project's public key and, in x-cron-secret, a secret the function checks.
// The keys for each route are secrets on the function (see supabase/PUSH_SETUP.md). With none set, nothing is sent and nothing breaks.

import { createClient } from 'jsr:@supabase/supabase-js@2';
// @ts-ignore: plain JavaScript modules next to this file
import { handleRequest } from './core.mjs';
// @ts-ignore
import { makeFcm, makeApns, makeWeb } from './transports.mjs';

const env = (name: string) => Deno.env.get(name);

async function webSender() {
  const pub = env('VAPID_PUBLIC_KEY');
  const priv = env('VAPID_PRIVATE_KEY');
  const subject = env('VAPID_SUBJECT') || 'mailto:hello@atewithme.com';
  if (!pub || !priv) return null;
  // @ts-ignore: npm specifier, resolved by the Supabase runtime
  const webpush = (await import('npm:web-push@3.6.7')).default;
  webpush.setVapidDetails(subject, pub, priv);
  return makeWeb({ sendNotification: webpush.sendNotification.bind(webpush) });
}

let transports: Record<string, unknown> | null = null;
async function getTransports() {
  if (transports) return transports;
  const subtle = crypto.subtle;
  const fetchImpl = fetch.bind(globalThis);
  const web = await webSender();
  const android = makeFcm({ serviceAccountJson: env('FCM_SERVICE_ACCOUNT'), fetchImpl, subtle });
  const ios = makeApns({ keyP8: env('APNS_KEY_P8'), keyId: env('APNS_KEY_ID'), teamId: env('APNS_TEAM_ID'), bundleId: env('APNS_BUNDLE_ID'),
    sandbox: env('APNS_ENV') === 'sandbox', fetchImpl, subtle });
  transports = { ...(web ? { web } : {}), ...(android ? { android } : {}), ...(ios ? { ios } : {}) };
  return transports;
}

Deno.serve(async (req: Request) => handleRequest(req, { env, createClient, transports: await getTransports() }));
