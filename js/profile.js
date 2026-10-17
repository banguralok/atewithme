// Supabase-backed. `get()` stays synchronous by design — the rest of
// the app (labels.js, geo.js, entry-who.js, etc.) reads profile data
// synchronously in many places, and rewriting every call site to
// async would be a much larger, riskier change than this app needs
// right now. Instead: load() fetches once and caches; get() just
// reads the cache. js/partials.js calls load() right after a
// successful requireAuth() and only THEN signals 'atewithme:ready',
// which every page-controller script waits for before touching
// AteWithMeProfile.get() — see that file for the ordering guarantee.
const AteWithMeProfile = (() => {
  let cached = null;

  async function load() {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData.session) {
      cached = null;
      return null;
    }
    const userId = sessionData.session.user.id;
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    // Who am I allowed to be: the admin flag
    // (migration 009). It is not a column on `profiles` — the profiles
    // policy is "owner has full access", so it would be writable by any
    // signed-in person from their own browser console. It lives in a table
    // a person can only read.
    //
    // If 009 hasn't been run yet, fall back to the direct admin check so
    // the Insights link doesn't vanish.
    let isAdmin = false;
    try {
      const { data: access, error: accessError } = await supabaseClient.rpc('bb_my_access');
      if (accessError) throw accessError;
      const row = Array.isArray(access) ? access[0] : access;
      isAdmin = !!(row && row.is_admin);
    } catch (err) {
      try {
        const { data: adminRow } = await supabaseClient
          .from('admins')
          .select('user_id')
          .eq('user_id', userId)
          .maybeSingle();
        isAdmin = !!adminRow;
      } catch (err2) {
        isAdmin = false;
      }
    }

    cached = (error || !data) ? null : {
      id: userId,
      isAdmin,
      name: data.name,
      avatar: data.avatar,
      birthday: data.birthday,
      anniversary: data.anniversary,
      homeAddress: data.home_address,
      homeCoords: data.home_coords,
      familyMembers: data.family_members || [],
      updatedAt: data.updated_at,
      email: sessionData.session.user.email,
      accountPaused: !!data.account_paused,
      pausedAt: data.paused_at,
      sharingPaused: !!data.sharing_paused,
      contactsAccessEnabled: data.contacts_access_enabled !== false,
      aiPhotoAnalysisEnabled: data.ai_photo_analysis_enabled !== false,
      deletionRequestedAt: data.deletion_requested_at,
    };
    return cached;
  }

  function get() {
    return cached;
  }

  // snake_case DB column -> camelCase cache key, for the fields updateField()
  // below is actually used for. get() would otherwise keep returning
  // stale data (e.g. AteWithMeContacts.isSupported() still seeing the old
  // value) until the next full page load re-ran load().
  const FIELD_TO_CACHE_KEY = {
    account_paused: 'accountPaused',
    paused_at: 'pausedAt',
    sharing_paused: 'sharingPaused',
    contacts_access_enabled: 'contactsAccessEnabled',
    ai_photo_analysis_enabled: 'aiPhotoAnalysisEnabled',
    deletion_requested_at: 'deletionRequestedAt',
  };

  // Instant-save settings (pause toggles, the two permission switches) use
  // this instead of save() on purpose — save() overwrites the whole row
  // from the big profile form's current field values, which would silently
  // discard an in-progress, not-yet-submitted edit to name/birthday/etc.
  // sitting in that form at the moment a toggle is flipped. A targeted
  // single-column update can't clobber anything it doesn't touch.
  // The same caps the database enforces (migration 030). The form inputs stop at these already;
  // this only matters for a value that arrives some other way.
  const PROFILE_TEXT_CAPS = { name: 100, avatar: 16, home_address: 300 };

  async function updateField(column, value) {
    if (typeof value === 'string' && PROFILE_TEXT_CAPS[column]) value = value.slice(0, PROFILE_TEXT_CAPS[column]);
    if (column === 'family_members' && Array.isArray(value)) value = value.slice(0, 30);
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData.session) return false;
    const userId = sessionData.session.user.id;
    const changedAt = new Date().toISOString();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('profiles').update({ [column]: value, updated_at: changedAt }).eq('id', userId),
      { idempotent: true }
    );
    if (!error && cached) {
      const cacheKey = FIELD_TO_CACHE_KEY[column];
      if (cacheKey) cached[cacheKey] = value;
    }
    return !error;
  }

  // Deletion is two-phase, deliberately — see supabase/migrations/018 and
  // supabase/functions/run-scheduled-deletions for the full reasoning.
  // Requesting it does NOT erase anything: it pauses the account (same
  // flags Pause uses — hidden from everyone, nothing touched) and starts a
  // 30-day grace window. Only run-scheduled-deletions, well after that
  // window closes, actually erases data — and even then, an entry anyone
  // else was ever shared survives by transferring to them rather than
  // being deleted, so a shared memory never disappears out from under the
  // person it was shared with.
  async function requestAccountDeletion() {
    const ok1 = await updateField('account_paused', true);
    const ok2 = await updateField('paused_at', new Date().toISOString());
    const ok3 = await updateField('deletion_requested_at', new Date().toISOString());
    return ok1 && ok2 && ok3;
  }

  // Cancels either a plain pause or a pending deletion — same action
  // either way: "never mind, I'm back." Safe to call even if
  // deletion_requested_at was never set (updateField on an already-null
  // column is a no-op write).
  async function cancelPauseOrDeletion() {
    const ok1 = await updateField('account_paused', false);
    const ok2 = await updateField('paused_at', null);
    const ok3 = await updateField('deletion_requested_at', null);
    return ok1 && ok2 && ok3;
  }

  // Birthday and anniversary: a real day from 1900 to a year ahead (an expected baby, a wedding), else
  // empty; home coordinates: numbers in range, else empty. Same rules as migration 030.
  function profileDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const d = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
    const latest = new Date(Date.now() + 366 * 86400000).toISOString().slice(0, 10);
    return value >= '1900-01-01' && value <= latest ? value : null;
  }
  function profileCoords(c) {
    if (c === null || c === undefined) return c;
    const ok = typeof c === 'object' && !Array.isArray(c) && typeof c.lat === 'number' && typeof c.lon === 'number'
      && c.lat >= -90 && c.lat <= 90 && c.lon >= -180 && c.lon <= 180;
    return ok ? { lat: c.lat, lon: c.lon } : null;
  }
  function clipProfileText(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : value;
  }

  async function save(profile) {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData.session) return false;
    const userId = sessionData.session.user.id;
    const nowIso = new Date().toISOString();

    const { error } = await AteWithMeWrites.write(
      () => supabaseClient
        .from('profiles')
        .update({
          name: clipProfileText(profile.name, 100),
          avatar: clipProfileText(profile.avatar, 16),
          birthday: profileDay(profile.birthday),
          anniversary: profileDay(profile.anniversary),
          home_address: clipProfileText(profile.homeAddress, 300),
          home_coords: profileCoords(profile.homeCoords),
          family_members: (profile.familyMembers || []).slice(0, 30),
          updated_at: nowIso,
        })
        .eq('id', userId),
      { idempotent: true }
    );

    if (!error) {
      // isAdmin is never part of what gets saved — it is not a profile column
      // at all — so carry the loaded value forward rather than losing it.
      const wasAdmin = cached ? cached.isAdmin : false;
      cached = { ...profile, isAdmin: wasAdmin, updatedAt: nowIso, email: sessionData.session.user.email };
    }
    return !error;
  }

  return { load, get, save, updateField, requestAccountDeletion, cancelPauseOrDeletion };
})();
