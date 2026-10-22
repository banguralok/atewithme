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
// which the Insights page shows; a run an admin starts by hand also writes who they are to public.admin_audit_log. Guards: one real run at a time (a second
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
// Then, once the person is gone, whatever else is still in their storage folder is removed too: files of
// entries they had deleted earlier (deleting an entry has never deleted its files), and anything else left
// behind. Only the folders of entries handed to someone else are kept.
//
// Finally every run (not a preview) clears out stored files that no entry points to any more -- a file
// stays "unclaimed" for ORPHAN_MIN_AGE first, so a photo uploaded a moment before its entry was saved is never
// touched. This is what makes "I deleted that entry" also mean "its photos are gone". A preview only counts them.
//
// Needs no secrets of its own — SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are already injected into every Edge Function.
// Deployed with JWT verification on (the default), same as gemini-proxy: the
// scheduler passes the project's public key as the Bearer token to get through
// the gateway, and proves itself with the secret.
//
// The logic lives here, apart from index.ts, so tests/scheduled-deletions.test.mjs can run it in Node
// against a fake database. index.ts only hands it Deno's environment and the real client.

export const PHOTOS_BUCKET = 'photos';
export const GRACE_PERIOD_DAYS = 30;
export const JOB = 'run-scheduled-deletions';
export const MAX_ACCOUNTS_PER_RUN = 25;
export const OVERLAP_WINDOW_MS = 10 * 60 * 1000;   // a run still unfinished after this is treated as dead, not as running
export const ORPHAN_MIN_AGE = '3 days';            // a file must be unclaimed this long before it is removed
export const ORPHAN_BATCH = 200;                   // files looked up per round
export const ORPHAN_MAX_ROUNDS = 5;                // rounds per run, so a huge backlog is cleared over several days
export const ORPHAN_TIME_BUDGET_MS = 60 * 1000;    // stop starting new rounds after this long

// Which web addresses may call this from a browser. Same list and rule as supabase/functions/gemini-proxy
// (tests/scheduled-deletions.test.mjs checks the two agree). The scheduler is not a browser and sends no Origin.
export const ALLOWED_ORIGINS = [
  'https://atewithme.netlify.app',
  'https://atewithme.com',
  'https://www.atewithme.com',
];
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/[a-z0-9-]+--atewithme\.netlify\.app$/,        // Netlify branch and preview deploys
  /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/,        // a developer's own machine
];

export function originAllowed(origin, extra) {
  if (typeof origin !== 'string' || !origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) return true;
  const more = String(extra || '').split(',').map((o) => o.trim()).filter(Boolean);
  return more.includes(origin);
}

export function corsFor(req, env) {
  const headers = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const origin = req.headers.get('origin');
  if (originAllowed(origin, env('ALLOWED_ORIGINS'))) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function jsonResponse(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

const messageOf = (e) => String((e && e.message) || e);

// Everything directly inside a storage folder (files and sub-folders), paged: Storage returns 100 by default.
async function listFolder(admin, prefix) {
  const found = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const { data, error } = await admin.storage.from(PHOTOS_BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`could not list ${prefix || 'the bucket'}: ${error.message}`);
    if (!data || !data.length) break;
    found.push(...data);
    if (data.length < 1000) break;
  }
  return found;
}

// Removes the given paths, 100 at a time. Returns how many Storage reported removing.
async function removePaths(admin, paths) {
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { data, error } = await admin.storage.from(PHOTOS_BUCKET).remove(chunk);
    if (error) throw new Error(`could not remove files: ${error.message}`);
    removed += Array.isArray(data) ? data.length : 0;
  }
  return removed;
}

// Best-effort, same reasoning as the rest of this project's storage
// cleanup: an orphaned object left behind on a rare failure is harmless
// clutter (the orphan sweep below picks it up later), never a reason to
// abort the actual deletion.
async function deleteEntryPhotos(admin, userId, entryId) {
  try {
    const subPath = `${userId}/${entryId}`;
    const files = (await listFolder(admin, subPath)).filter((f) => f.id);
    if (files.length) await removePaths(admin, files.map((f) => `${subPath}/${f.name}`));
  } catch (_e) {
    // Swallow — see comment above.
  }
}

// After the person is gone: everything still in their folder except the entries handed on. Returns the
// number of files removed. Best-effort too (the orphan sweep is the net underneath).
export async function eraseLeftoverFiles(admin, userId, keepEntryIds) {
  const keep = new Set(keepEntryIds || []);
  let removed = 0;
  try {
    const top = await listFolder(admin, userId);
    const loose = [];
    for (const item of top) {
      if (item.id) { loose.push(`${userId}/${item.name}`); continue; }   // a file directly in their folder
      if (keep.has(item.name)) continue;                                  // a folder of an entry now owned by someone else
      const files = (await listFolder(admin, `${userId}/${item.name}`)).filter((f) => f.id);
      removed += await removePaths(admin, files.map((f) => `${userId}/${item.name}/${f.name}`));
    }
    if (loose.length) removed += await removePaths(admin, loose);
  } catch (_e) {
    // Swallow — see comment above.
  }
  return removed;
}

// Also best-effort, same reasoning: the transfer itself already happened by the time this
// runs, so a failure to write the notification is a missed heads-up, never a reason to
// undo or retry the real work. notifications.other_user_id references profiles(id) ON
// DELETE SET NULL (not cascade), so this row survives the departing owner's own row being
// deleted moments later — it does not vanish with them.
async function notifyNewOwner(admin, newOwnerId, formerOwnerId, entryId, food) {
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

export async function eraseOneAccount(admin, userId) {
  const { data: entries } = await admin.from('entries').select('id, food').eq('owner_id', userId);
  const handedOn = [];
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
      handedOn.push(entry.id);
    } else {
      await deleteEntryPhotos(admin, userId, entry.id);
      erased += 1;
    }
  }

  const { error: deleteErr } = await admin.auth.admin.deleteUser(userId);
  let filesRemoved = 0;
  if (!deleteErr) filesRemoved = await eraseLeftoverFiles(admin, userId, handedOn);
  return { transferred: handedOn.length, erased, deleteErr, filesRemoved };
}

// Stored files no entry points to. Asks the database for them (public.orphan_photo_paths, service role only) and
// removes them through the Storage service, which also removes the stored bytes (deleting rows from SQL would not).
// A preview only counts what the first lookup finds.
export async function sweepOrphanFiles(admin, { dryRun, now }) {
  const out = { found: 0, removed: 0, error: null };
  const deadline = now() + ORPHAN_TIME_BUDGET_MS;
  try {
    for (let round = 0; round < (dryRun ? 1 : ORPHAN_MAX_ROUNDS); round++) {
      if (round > 0 && now() > deadline) break;
      const { data, error } = await admin.rpc('orphan_photo_paths', { p_older_than: ORPHAN_MIN_AGE, p_limit: ORPHAN_BATCH });
      if (error) throw new Error(`could not look up unclaimed files: ${error.message}`);
      const paths = (data || []).map((r) => (r && typeof r === 'object' ? r.path : r)).filter((p) => typeof p === 'string' && p);
      out.found += paths.length;
      if (dryRun || !paths.length) break;
      const removed = await removePaths(admin, paths);
      out.removed += removed;
      // Storage reported removing nothing: asking again would find the same files. Stop and say so.
      if (!removed) { out.error = 'Storage would not remove some unclaimed files.'; break; }
      if (paths.length < ORPHAN_BATCH) break;
    }
  } catch (e) {
    out.error = messageOf(e);
  }
  return out;
}

export async function handleRequest(req, { env, createClient, now = Date.now }) {
  const cors = corsFor(req, env);
  const reply = (obj, status = 200) => jsonResponse(obj, status, cors);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }

  const supabaseUrl = env('SUPABASE_URL');
  const anonKey = env('SUPABASE_ANON_KEY');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return reply({ ok: false, error: 'Server is missing Supabase environment configuration.' }, 500);
  }
  const admin = createClient(supabaseUrl, serviceKey);

  // ---- who is calling: the scheduler (secret) or a signed-in admin ----
  let triggeredBy;
  let actorId = null;                           // the admin, when it is one (for the audit log)
  const cronSecret = req.headers.get('x-cron-secret');
  if (cronSecret) {
    const { data: secretOk } = await admin.rpc('verify_cron_secret', { p_secret: cronSecret });
    if (secretOk !== true) {
      return reply({ ok: false, error: 'Not authorised.' }, 401);
    }
    triggeredBy = 'cron';
  } else {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return reply({ ok: false, error: 'Missing Authorization header.' }, 401);
    }
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData.user) {
      return reply({ ok: false, error: 'Not signed in.' }, 401);
    }
    // Admin-only -- this processes OTHER people's accounts. Asked of the database itself (public.bb_is_admin, the same check every
    // admin screen uses), as the caller: not inferred from anything the caller claims. When the owner has switched on the second
    // step for admins (migration 047), a session that has only typed the password is not an admin here either.
    const { data: isAdmin } = await callerClient.rpc('bb_is_admin');
    if (isAdmin !== true) {
      return reply({ ok: false, error: 'Admin access required.' }, 403);
    }
    triggeredBy = 'manual';
    actorId = userData.user.id;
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
    const since = new Date(now() - OVERLAP_WINDOW_MS).toISOString();
    const { data: running } = await admin
      .from('job_runs')
      .select('id')
      .eq('job', JOB)
      .eq('dry_run', false)
      .is('finished_at', null)
      .gt('started_at', since)
      .limit(1);
    if (running && running.length) {
      return reply({ ok: false, error: 'A deletion run is already in progress. Try again in a few minutes.' }, 409);
    }
  }

  const { data: runRow } = await admin
    .from('job_runs')
    .insert({ job: JOB, triggered_by: triggeredBy, dry_run: dryRun })
    .select('id')
    .single();
  const runId = runRow ? runRow.id : null;

  // An admin starting a run by hand is written to the audit log (migration 042) with who they are; the database
  // cannot know that, the scheduler is not a person. Best effort: the run log row above exists either way.
  if (actorId) {
    try {
      await admin.from('admin_audit_log').insert({
        actor: actorId, action: dryRun ? 'deletion_run.preview' : 'deletion_run.manual', subject: JOB, detail: { run_id: runId },
      });
    } catch (_e) {
      // see above
    }
  }

  async function finishRun(fields) {
    if (!runId) return;
    try {
      await admin.from('job_runs').update({ finished_at: new Date(now()).toISOString(), ...fields }).eq('id', runId);
    } catch (_e) {
      // The log is a convenience; never let it change what the run did.
    }
  }

  try {
    const cutoff = new Date(now() - GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data: dueProfiles, error: dueErr } = await admin
      .from('profiles')
      .select('id, deletion_requested_at')
      .not('deletion_requested_at', 'is', null)
      .lt('deletion_requested_at', cutoff)
      .order('deletion_requested_at', { ascending: true });

    if (dueErr) {
      await finishRun({ ok: false, error: dueErr.message });
      return reply({ ok: false, error: dueErr.message }, 500);
    }

    const due = dueProfiles || [];
    const batch = due.slice(0, MAX_ACCOUNTS_PER_RUN);
    const remaining = due.length - batch.length;

    if (dryRun) {
      const orphans = await sweepOrphanFiles(admin, { dryRun: true, now });
      await finishRun({ ok: true, due: due.length, processed: 0, failed: 0, detail: { remaining, orphans } });
      return reply({
        ok: true, dryRun: true, due: due.length, processed: 0, remaining,
        wouldProcess: batch.map((p) => ({ userId: p.id, requestedAt: p.deletion_requested_at })),
        unclaimedFiles: orphans.found,
      });
    }

    const results = [];
    for (const profile of batch) {
      try {
        const { transferred, erased, deleteErr, filesRemoved } = await eraseOneAccount(admin, profile.id);
        results.push({
          userId: profile.id,
          entriesTransferred: transferred,
          entriesErased: erased,
          filesRemoved,
          deleted: !deleteErr,
          error: deleteErr ? deleteErr.message : null,
        });
      } catch (e) {
        // One account failing must never stop the others.
        results.push({ userId: profile.id, entriesTransferred: 0, entriesErased: 0, filesRemoved: 0, deleted: false, error: messageOf(e) });
      }
    }
    const failed = results.filter((r) => !r.deleted).length;
    const orphans = await sweepOrphanFiles(admin, { dryRun: false, now });
    const errors = [];
    if (failed) errors.push(`${failed} account(s) could not be fully deleted; see the run detail.`);
    if (orphans.error) errors.push(`Clearing unclaimed files failed: ${orphans.error}`);
    await finishRun({
      ok: errors.length === 0, due: due.length, processed: results.length, failed,
      error: errors.length ? errors.join(' ') : null,
      detail: { remaining, orphans, results },
    });
    return reply({ ok: true, processed: results.length, due: due.length, remaining, failed, results, unclaimedFilesRemoved: orphans.removed });
  } catch (e) {
    const message = messageOf(e);
    await finishRun({ ok: false, error: message });
    return reply({ ok: false, error: message }, 500);
  }
}
