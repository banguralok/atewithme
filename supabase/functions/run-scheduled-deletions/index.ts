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
// endpoint — it processes every eligible account in one sweep, so only an
// admin may call it (checked below against the real `admins` table, not
// trusted from anything the client claims). Run it by hand from
// insights.html for now; wiring it to a schedule (pg_cron + pg_net, calling
// this on a timer) is a later, separate step once there's reason to trust
// this running unattended — see ROADMAP.md.
//
// For each expired account, and for EACH entry it owns:
//   - If anyone else has ever been shared that entry, ownership transfers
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
// Deployed with JWT verification on (the default), same as gemini-proxy.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const PHOTOS_BUCKET = 'photos';
const GRACE_PERIOD_DAYS = 30;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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
    const { data: shares } = await admin
      .from('shares')
      .select('shared_with, created_at')
      .eq('entry_id', entry.id)
      .order('created_at', { ascending: true })
      .limit(1);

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

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return jsonResponse({ ok: false, error: 'Missing Authorization header.' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return jsonResponse({ ok: false, error: 'Server is missing Supabase environment configuration.' }, 500);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await callerClient.auth.getUser();
  if (userErr || !userData.user) {
    return jsonResponse({ ok: false, error: 'Not signed in.' }, 401);
  }

  // Admin-only — this processes OTHER people's accounts, unlike
  // delete-account's old self-only shape. Checked against the real table,
  // not inferred from anything the caller claims.
  const { data: adminRow } = await callerClient
    .from('admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!adminRow) {
    return jsonResponse({ ok: false, error: 'Admin access required.' }, 403);
  }

  const admin = createClient(supabaseUrl, serviceKey);

  const cutoff = new Date(Date.now() - GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: dueProfiles, error: dueErr } = await admin
    .from('profiles')
    .select('id, deletion_requested_at')
    .not('deletion_requested_at', 'is', null)
    .lt('deletion_requested_at', cutoff);

  if (dueErr) {
    return jsonResponse({ ok: false, error: dueErr.message }, 500);
  }

  const results = [];
  for (const profile of dueProfiles || []) {
    const { transferred, erased, deleteErr } = await eraseOneAccount(admin, profile.id);
    results.push({
      userId: profile.id,
      entriesTransferred: transferred,
      entriesErased: erased,
      deleted: !deleteErr,
      error: deleteErr ? deleteErr.message : null,
    });
  }

  return jsonResponse({ ok: true, processed: results.length, results });
});
