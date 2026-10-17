// The real, delayed half of account deletion. Clicking "Delete my account"
// in the app (js/profile-page.js / js/account-paused.js) never calls this —
// it only sets profiles.account_paused + deletion_requested_at, the exact
// same flags Pause uses, so the account behaves as paused (hidden from
// everyone, nothing touched) the instant someone asks to leave. Signing
// back in within 30 days clears those flags and restores everything, same
// Resume button Pause already has.
//
// This function is what actually erases an account, and only for accounts
// whose 30-day window has genuinely closed. It is NOT a self-service
// endpoint -- it processes every eligible account in one sweep, so it has
// exactly two ways in, both checked here and neither trusted from anything
// the client claims:
//   * an admin, signed in (the "Process Due Deletions" button on
//     insights.html, kept as the manual fallback), checked against the real
//     `admins` table; or
//   * the daily scheduler (pg_cron + pg_net, migration 029, 00:00 UTC), which
//     sends a shared secret in `x-cron-secret`; the secret lives only in
//     Supabase Vault and is checked through public.verify_cron_secret().
// An admin may also ask for a preview ({"dryRun": true}) that lists who is
// due and changes nothing; the scheduler can never ask for one.
// Every run (automatic, manual or preview) writes a row to public.job_runs,
// which the Insights page shows. Guards: one real run at a time (a second
// one while the first is still going is refused), and at most
// MAX_ACCOUNTS_PER_RUN accounts per run -- a brake, not a limit that matters
// today; whatever is left is picked up by the next run.
//
// For each expired account, and for EACH entry it owns:
//   - If anyone else has ever been shared that entry AND accepted it (migration 032: an offer nobody
//     accepted, or one that was declined, never gave anyone a claim), ownership transfers
//     to whoever was shared it FIRST — the entry becomes a normal entry in
//     their own journal, not a dangling reference to someone who no longer
//     exists. The memory survives; only the attribution and account go.
//     (Why "first": with no obviously fairer rule when an entry was shared
//     with several people, simplest-to-reason-about wins.) The new owner is
//     told in their own notifications — this used to happen silently, which
//     meant a person could wake up owning an entry (and whatever companion
//     names are in it) with no idea it had happened.
//   - Otherwise — nobody else ever had access — its photos/videos/files are
//     actually removed from Storage, since nothing survives it.
// Only after every entry is handled does the auth user itself get deleted,
// which cascades through everything else that's still genuinely theirs
// alone (profile, trips, wishlist, place notes, notifications, any
// remaining `shares` rows naming them either side).
//
// Needs no secrets of its own — SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are already injected into every Edge Function.
// Deployed with JWT verification on (the default), same as gemini-proxy: the
// scheduler passes the project's public key as the Bearer token to get through
// the gateway, and proves itself with the secret.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const PHOTOS_BUCKET = 'photos';
const GRACE_PERIOD_DAYS = 30;
const JOB = 'run-scheduled-deletions';
const MAX_ACCOUNTS_PER_RUN = 25;
const OVERLAP_WINDOW_MS = 10 * 60 * 1000;   // a run still unfinished after this is treated as dead, not as running

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Best-effort, same reasoning as the rest of this project's storage
// cleanup: an orphaned object left behind on a rare failure is harmless
// clutter, never a reason to abort the actual deletion below.
async function deleteEntryPhotos(admin: ReturnType<typeof createClient>, userId: string, entryId: string) {
  try {
    const subPath = `${userId}/${entryId}`;
    const { data: files } = await admin.storage.from(PHOTOS_BUCKET).list(subPath);
    if (files && files.length) {
      await admin.storage.from(PHOTOS_BUCKET).remove(files.map((f) => `${subPath}/${f.name}`));
    }
  } catch (_e) {
    // Swallow — see comment above.
  }
}

// Also best-effort, same reasoning: the transfer itself already happened by the time this
// runs, so a failure to write the notification is a missed heads-up, never a reason to
// undo or retry the real work. notifications.other_user_id references profiles(id) ON
// DELETE SET NULL (not cascade), so this row survives the departing owner's own row being
// deleted moments later — it does not vanish with them.
async function notifyNewOwner(admin: ReturnType<typeof createClient>, newOwnerId: string, formerOwnerId: string, entryId: string, food: string | null) {
  try {
    const label = (food && food.trim()) || 'a meal';
    await admin.from('notifications').insert({
      user_id: newOwnerId,
      type: 'entry_transferred',
      entry_id: entryId,
      other_user_id: formerOwnerId,
      message: `📖 "${label}" is now fully yours. Its owner closed their account, so this memory — and everything in it — stays with you.`,
    });
  } catch (_e) {
    // Swallow — see comment above.
  }
}

async function eraseOneAccount(admin: ReturnType<typeof createClient>, userId: string) {
  const { data: entries } = await admin.from('entries').select('id, food').eq('owner_id', userId);
  let transferred = 0;
  let erased = 0;

  for (const entry of entries || []) {
    const { data: shares, error: sharesErr } = await admin
      .from('shares')
      .select('shared_with, created_at')
      .eq('entry_id', entry.id)
      .eq('status', 'accepted')
      .order('created_at', { ascending: true })
      .limit(1);
    // If the shares cannot be read, stop THIS account here (the run logs it as failed and the next run
    // tries again). Treating "could not read" as "nobody was shared it" would erase an entry that should
    // have been handed to the person it was shared with.
    if (sharesErr) throw new Error(`could not read the shares of an entry: ${sharesErr.message}`);

    const firstShare = shares && shares[0];
    if (firstShare) {
      await admin.from('entries').update({ owner_id: firstShare.shared_with }).eq('id', entry.id);
      await admin.from('shares').delete().eq('entry_id', entry.id);
      await notifyNewOwner(admin, firstShare.shared_with, userId, entry.id, entry.food);
      transferred += 1;
    } else {
      await deleteEntryPhotos(admin, userId, entry.id);
      erased += 1;
    }
  }

  const { error: deleteErr } = await admin.auth.admin.deleteUser(userId);
  return { transferred, erased, deleteErr };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return jsonResponse({ ok: false, error: 'Server is missing Supabase environment configuration.' }, 500);
  }
  const admin = createClient(supabaseUrl, serviceKey);

  // ---- who is calling: the scheduler (secret) or a signed-in admin ----
  let triggeredBy: 'cron' | 'manual';
  const cronSecret = req.headers.get('x-cron-secret');
  if (cronSecret) {
    const { data: secretOk } = await admin.rpc('verify_cron_secret', { p_secret: cronSecret });
    if (secretOk !== true) {
      return jsonResponse({ ok: false, error: 'Not authorised.' }, 401);
    }
    triggeredBy = 'cron';
  } else {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ ok: false, error: 'Missing Authorization header.' }, 401);
    }
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData.user) {
      return jsonResponse({ ok: false, error: 'Not signed in.' }, 401);
    }
    // Admin-only -- this processes OTHER people's accounts. Checked against
    // the real table, not inferred from anything the caller claims.
    const { data: adminRow } = await callerClient
      .from('admins')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .maybeSingle();
    if (!adminRow) {
      return jsonResponse({ ok: false, error: 'Admin access required.' }, 403);
    }
    triggeredBy = 'manual';
  }

  // A preview is an admin's tool: the scheduler can never ask for one.
  let dryRun = false;
  if (triggeredBy === 'manual') {
    try {
      const body = await req.json();
      dryRun = !!(body && body.dryRun === true);
    } catch (_e) {
      // No body, or not JSON: an ordinary run.
    }
  }

  // ---- one real run at a time ----
  if (!dryRun) {
    const since = new Date(Date.now() - OVERLAP_WINDOW_MS).toISOString();
    const { data: running } = await admin
      .from('job_runs')
      .select('id')
      .eq('job', JOB)
      .eq('dry_run', false)
      .is('finished_at', null)
      .gt('started_at', since)
      .limit(1);
    if (running && running.length) {
      return jsonResponse({ ok: false, error: 'A deletion run is already in progress. Try again in a few minutes.' }, 409);
    }
  }

  const { data: runRow } = await admin
    .from('job_runs')
    .insert({ job: JOB, triggered_by: triggeredBy, dry_run: dryRun })
    .select('id')
    .single();
  const runId = runRow ? runRow.id : null;

  async function finishRun(fields: Record<string, unknown>) {
    if (!runId) return;
    try {
      await admin.from('job_runs').update({ finished_at: new Date().toISOString(), ...fields }).eq('id', runId);
    } catch (_e) {
      // The log is a convenience; never let it change what the run did.
    }
  }

  try {
    const cutoff = new Date(Date.now() - GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data: dueProfiles, error: dueErr } = await admin
      .from('profiles')
      .select('id, deletion_requested_at')
      .not('deletion_requested_at', 'is', null)
      .lt('deletion_requested_at', cutoff)
      .order('deletion_requested_at', { ascending: true });

    if (dueErr) {
      await finishRun({ ok: false, error: dueErr.message });
      return jsonResponse({ ok: false, error: dueErr.message }, 500);
    }

    const due = dueProfiles || [];
    const batch = due.slice(0, MAX_ACCOUNTS_PER_RUN);
    const remaining = due.length - batch.length;

    if (dryRun) {
      await finishRun({ ok: true, due: due.length, processed: 0, failed: 0, detail: { remaining } });
      return jsonResponse({
        ok: true, dryRun: true, due: due.length, processed: 0, remaining,
        wouldProcess: batch.map((p) => ({ userId: p.id, requestedAt: p.deletion_requested_at })),
      });
    }

    const results = [];
    for (const profile of batch) {
      try {
        const { transferred, erased, deleteErr } = await eraseOneAccount(admin, profile.id);
        results.push({
          userId: profile.id,
          entriesTransferred: transferred,
          entriesErased: erased,
          deleted: !deleteErr,
          error: deleteErr ? deleteErr.message : null,
        });
      } catch (e) {
        // One account failing must never stop the others.
        results.push({ userId: profile.id, entriesTransferred: 0, entriesErased: 0, deleted: false, error: String((e && (e as Error).message) || e) });
      }
    }
    const failed = results.filter((r) => !r.deleted).length;
    await finishRun({
      ok: failed === 0, due: due.length, processed: results.length, failed,
      error: failed ? `${failed} account(s) could not be fully deleted; see the run detail.` : null,
      detail: { remaining, results },
    });
    return jsonResponse({ ok: true, processed: results.length, due: due.length, remaining, failed, results });
  } catch (e) {
    const message = String((e && (e as Error).message) || e);
    await finishRun({ ok: false, error: message });
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
