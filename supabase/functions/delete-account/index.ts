// Permanently deletes the CALLING user's own account — their auth.users
// row, which cascades through every table that references it (profiles,
// entries, shares both directions, trips, wishlist, place_notes,
// notifications, profile_directory — confirmed against the live schema
// before this was written) — plus their uploaded photos in Storage, which
// Postgres cascade cannot reach since Storage objects aren't rows in any
// table this app's FKs point at.
//
// This has to run here, not in the browser: deleting an auth.users row
// needs the service-role key, which must never reach client code. The
// browser only ever gets to ask "delete ME" — which account that means is
// read from the caller's own verified session token below, never from
// anything the client sends in the request body, so there is no way to
// pass someone else's id and delete their account instead.
//
// Deploy via the Supabase Dashboard (Edge Functions > deploy, paste this
// file) or `supabase functions deploy delete-account`. Needs no secrets of
// its own — SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY
// are already injected into every Edge Function automatically. Deployed
// with JWT verification on (the default) — same as gemini-proxy — so
// Supabase rejects any call without a valid signed-in user's token before
// this code ever runs.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const PHOTOS_BUCKET = 'photos';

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

// Best-effort — an orphaned Storage object left behind on a rare failure
// is harmless clutter (nothing can generate a signed URL for it without a
// session that no longer exists), so this never blocks the actual account
// deletion below.
async function deleteAllUserPhotos(admin: ReturnType<typeof createClient>, userId: string) {
  try {
    const { data: entryFolders } = await admin.storage.from(PHOTOS_BUCKET).list(userId);
    for (const folder of entryFolders || []) {
      const subPath = `${userId}/${folder.name}`;
      const { data: files } = await admin.storage.from(PHOTOS_BUCKET).list(subPath);
      if (files && files.length) {
        await admin.storage.from(PHOTOS_BUCKET).remove(files.map((f) => `${subPath}/${f.name}`));
      } else {
        // Defensive: the known upload path is always userId/entryId/file, so
        // this shouldn't be a bare file at the top level — but if it is,
        // still clean it up rather than silently skip it.
        await admin.storage.from(PHOTOS_BUCKET).remove([subPath]);
      }
    }
  } catch (_e) {
    // Swallow — see comment above.
  }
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

  // Who is actually calling, verified from their own token — never trust a
  // client-supplied id for which account to delete.
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await callerClient.auth.getUser();
  if (userErr || !userData.user) {
    return jsonResponse({ ok: false, error: 'Not signed in.' }, 401);
  }
  const userId = userData.user.id;

  const admin = createClient(supabaseUrl, serviceKey);

  await deleteAllUserPhotos(admin, userId);

  const { error: deleteErr } = await admin.auth.admin.deleteUser(userId);
  if (deleteErr) {
    return jsonResponse({ ok: false, error: deleteErr.message }, 500);
  }

  return jsonResponse({ ok: true });
});
