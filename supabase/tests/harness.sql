-- ============================================================
-- Test harness for the BETA STAGE project only (atewithme-beta-stage).
--
-- NEVER install or run this on production. Two layers of protection:
--   1. every function begins with assert_beta(), which refuses to run unless
--      the masked beta-stage test accounts (tester*@beta-stage.invalid) exist
--      -- production has none;
--   2. the schema is closed to anon/authenticated, so the API cannot call it.
--
-- Install: paste this whole file into the beta stage's SQL editor (or run it
-- through the Supabase connection with the beta project's id).
-- Use:
--   select test_harness.run_matrix(false);   -- before migration 023
--   select test_harness.run_matrix(true);    -- after  migration 023
--   select test_harness.perf('before 023');  -- speed on synthetic volume
-- Each call creates throw-away data, tests, and ROLLS ITSELF BACK: nothing is
-- kept. The return value is the report; every line starts PASS, FAIL, KNOWN
-- (an already-documented bug) or INFO.
-- ============================================================

create schema if not exists test_harness;

create or replace function test_harness.assert_beta() returns void
language plpgsql as $g$
begin
  if not exists (select 1 from auth.users where email like 'tester%@beta-stage.invalid') then
    raise exception 'test_harness refuses to run: this is not the beta stage';
  end if;
end
$g$;

-- Run a statement as a given person. Returns its single result, or ERR:<code>.
create or replace function test_harness.as_user(p_uid uuid, p_role text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  execute format('set local role %I', p_role);
  begin
    execute p_sql into v;
  exception when others then
    v := 'ERR:' || sqlstate;
  end;
  execute 'reset role';
  return v;
end
$f$;

-- PASS when it matches; FAIL when it does not; KNOWN (not counted as a failure)
-- when it does not match but p_known says it is an already-documented bug.
create or replace function test_harness.line(p_name text, p_got text, p_want text, p_alt text default null, p_known boolean default false) returns text
language sql as $l$
  select case when p_got = p_want or (p_alt is not null and p_got = p_alt) then 'PASS  '
              when p_known then 'KNOWN ' else 'FAIL  ' end
      || p_name || ' | got=' || coalesce(p_got, 'NULL') || ' want=' || p_want
      || coalesce(' or ' || p_alt, '') || E'\n'
$l$;

create or replace function test_harness.run_matrix(p_shape boolean) returns text
language plpgsql as $m$
declare
  a  constant uuid := 'a0000000-0000-4000-8000-000000000001';
  b  constant uuid := 'a0000000-0000-4000-8000-000000000002';
  c  constant uuid := 'a0000000-0000-4000-8000-000000000003';
  d  constant uuid := 'a0000000-0000-4000-8000-000000000004';
  z  constant uuid := 'a0000000-0000-4000-8000-000000000005';
  e1 constant uuid := 'e0000000-0000-4000-8000-000000000001';
  e2 constant uuid := 'e0000000-0000-4000-8000-000000000002';
  e3 constant uuid := 'e0000000-0000-4000-8000-000000000003';
  v_rep  text := '';
  v_ent  text;
  v_shr  text;
  v_dir  text;
  v_n    int;
  v_bogus_invite uuid;
  v_chk  record;
  e4 constant uuid := 'e0000000-0000-4000-8000-000000000004';
  e5 constant uuid := 'e0000000-0000-4000-8000-000000000005';
  e6 constant uuid := 'e0000000-0000-4000-8000-000000000006';
  e7 constant uuid := 'e0000000-0000-4000-8000-000000000007';
  s1 constant uuid := 'a0000000-0000-4000-8000-000000000011';
  s2 constant uuid := 'a0000000-0000-4000-8000-000000000012';
  v_sql  text;
  e8 constant uuid := 'e0000000-0000-4000-8000-000000000008';
  p1 constant uuid := 'a3000000-0000-4000-8000-000000000001';
  p2 constant uuid := 'a3000000-0000-4000-8000-000000000002';
  p3 constant uuid := 'a3000000-0000-4000-8000-000000000003';
  p4 constant uuid := 'a3000000-0000-4000-8000-000000000004';
  m1 constant uuid := 'e3000000-0000-4000-8000-000000000001';
  m2 constant uuid := 'e3000000-0000-4000-8000-000000000002';
  m3 constant uuid := 'e3000000-0000-4000-8000-000000000003';
  m4 constant uuid := 'e3000000-0000-4000-8000-000000000004';
  m5 constant uuid := 'e3000000-0000-4000-8000-000000000005';
begin
  perform test_harness.assert_beta();
  begin   -- everything in here is undone by the exception at the bottom
    -- ---------- seed (as the database owner, bypassing the rules) ----------
    insert into auth.users (id) values (a), (b), (c), (d), (z);
    update public.profiles set name = 'T-' || right(id::text, 1) where id in (a, b, c, d, z);
    insert into public.admins (user_id) values (z);
    insert into public.entries (id, owner_id, status, food, place_name, rating, ate_on) values
      (e1, a, 'complete', 'test dish 1', 'Test Place', 4, current_date),
      (e2, a, 'complete', 'test dish 2', 'Test Place', 4, current_date),
      (e3, d, 'complete', 'test dish 3', 'Test Place', 4, current_date);
    insert into public.shares (entry_id, shared_by, shared_with) values (e1, a, b), (e3, d, b);
    update public.profiles set account_paused = true where id = d;

    v_ent := format($q$select coalesce(string_agg(right(id::text, 2), ',' order by id), '')
                       from public.entries where id in (%L, %L, %L)$q$, e1, e2, e3);
    v_shr := format($q$select count(*)::text from public.shares where entry_id in (%L, %L)$q$, e1, e3);
    v_dir := format($q$select count(*)::text from public.profile_directory
                       where id in (%L, %L, %L, %L, %L)$q$, a, b, c, d, z);

    -- ---------- entries: who can see what ----------
    v_rep := v_rep
      || test_harness.line('entries: owner sees own entries',               test_harness.as_user(a, 'authenticated', v_ent), '01,02')
      || test_harness.line('entries: recipient keeps access to a shared entry while its owner is paused (by design, decided 2026-10-10)',
                                                                       test_harness.as_user(b, 'authenticated', v_ent), '01,03')
      || test_harness.line('entries: stranger sees nothing',                test_harness.as_user(c, 'authenticated', v_ent), '')
      || test_harness.line('entries: paused owner still sees own',          test_harness.as_user(d, 'authenticated', v_ent), '03')
      || test_harness.line('entries: admin has no special read',            test_harness.as_user(z, 'authenticated', v_ent), '')
      || test_harness.line('entries: signed-out sees nothing',              test_harness.as_user(null, 'anon', v_ent), '', 'ERR:42501');

    -- ---------- directory (D is paused, so absent) ----------
    v_rep := v_rep
      || test_harness.line('directory: signed-in person lists everyone not paused', test_harness.as_user(b, 'authenticated', v_dir), '4')
      || test_harness.line('directory: signed-out sees nothing',            test_harness.as_user(null, 'anon', v_dir), '0', 'ERR:42501');

    v_rep := v_rep
      || test_harness.line('profiles: a person can only read their own profile row',
           test_harness.as_user(b, 'authenticated', format($q$select count(*)::text from public.profiles where id = %L$q$, d)), '0');

    update public.profiles set account_paused = false where id = d;
    v_rep := v_rep
      || test_harness.line('entries: recipient still sees e3 after its owner resumes', test_harness.as_user(b, 'authenticated', v_ent), '01,03');

    -- ---------- entries: who can change what ----------
    v_rep := v_rep
      || test_harness.line('entries: recipient cannot edit',   test_harness.as_user(b, 'authenticated',
           format($q$with u as (update public.entries set food = 'hacked' where id = %L returning 1) select count(*)::text from u$q$, e1)), '0')
      || test_harness.line('entries: recipient cannot delete', test_harness.as_user(b, 'authenticated',
           format($q$with u as (delete from public.entries where id = %L returning 1) select count(*)::text from u$q$, e1)), '0')
      || test_harness.line('entries: stranger cannot create one in someone else''s name', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.entries (owner_id, status, food) values (%L, 'complete', 'x') returning 1) select count(*)::text from i$q$, a)), 'ERR:42501')
      || test_harness.line('entries: owner can edit own',      test_harness.as_user(a, 'authenticated',
           format($q$with u as (update public.entries set food = 'edited' where id = %L returning 1) select count(*)::text from u$q$, e2)), '1')
      || test_harness.line('entries: owner can create own',    test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.entries (owner_id, status, food) values (%L, 'complete', 'new') returning 1) select count(*)::text from i$q$, a)), '1');

    -- ---------- shares ----------
    v_rep := v_rep
      || test_harness.line('shares: sharer sees the share',                 test_harness.as_user(a, 'authenticated', v_shr), '1')
      || test_harness.line('shares: recipient sees both shares to them',    test_harness.as_user(b, 'authenticated', v_shr), '2')
      || test_harness.line('shares: stranger sees none',                    test_harness.as_user(c, 'authenticated', v_shr), '0')
      || test_harness.line('shares: other sharer sees only theirs',         test_harness.as_user(d, 'authenticated', v_shr), '1')
      || test_harness.line('shares: signed-out sees none',                  test_harness.as_user(null, 'anon', v_shr), '0', 'ERR:42501')
      || test_harness.line('shares: stranger cannot create one', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e1, c, c)), 'ERR:42501')
      || test_harness.line('shares: a recipient cannot re-share', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e1, b, c)), 'ERR:42501')
      || test_harness.line('shares: owner can share own entry', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, c)), '1')
      || test_harness.line('shares: someone on neither side cannot remove a share', test_harness.as_user(c, 'authenticated',
           format($q$with u as (delete from public.shares where entry_id = %L returning 1) select count(*)::text from u$q$, e1)), '0')
      || test_harness.line('shares: sharer can revoke', test_harness.as_user(a, 'authenticated',
           format($q$with u as (delete from public.shares where entry_id = %L and shared_with = %L returning 1) select count(*)::text from u$q$, e2, c)), '1')
      || test_harness.line('shares: the owner can share it again', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, c)), '1')
      || test_harness.line('shares: the recipient can remove it from their own view (031)', test_harness.as_user(c, 'authenticated',
           format($q$with u as (delete from public.shares where entry_id = %L and shared_with = %L returning 1) select count(*)::text from u$q$, e2, c)), '1');

    -- ---------- invites: cannot be used to grant yourself a share on an entry you don't own (027) ----------
    -- Before 027: the insert policy only checked invited_by = auth.uid(), never that entry_id (when
    -- set) belonged to that person, and claim_pending_invites() created the share without checking
    -- either -- so a stranger could write one invites row naming any entry_id and grant themselves a
    -- permanent share. Both layers are tested independently below.
    v_rep := v_rep
      || test_harness.line('invites: cannot log one naming an entry you do not own', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.invites (invited_email, invited_by, entry_id) values ('x@example.com', %L, %L) returning 1) select count(*)::text from i$q$, c, e1)), 'ERR:42501')
      || test_harness.line('invites: can still log one with no entry attached', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.invites (invited_email, invited_by) values ('y@example.com', %L) returning 1) select count(*)::text from i$q$, c)), '1')
      || test_harness.line('invites: the real owner can still log one naming their own entry', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.invites (invited_email, invited_by, entry_id) values ('z@example.com', %L, %L) returning 1) select count(*)::text from i$q$, a, e2)), '1');

    -- The function's own guard, checked independently of the insert policy above (so a bug or a
    -- future code path that writes an invites row another way is still caught): seed a bogus invite
    -- directly, as the table owner, bypassing RLS the way the fixed policy above now refuses to.
    insert into public.invites (invited_email, invited_by, entry_id, status)
      values ('bogus@example.com', c, e1, 'pending')
      returning id into v_bogus_invite;
    v_rep := v_rep
      || test_harness.line('invites: claiming a bogus invite still marks it claimed', test_harness.as_user(c, 'authenticated',
           format($q$select count(*)::text from claim_pending_invites(%L)$q$, v_bogus_invite)), '1')
      || test_harness.line('invites: but creates no share on the entry it falsely named', test_harness.as_user(c, 'authenticated',
           format($q$select count(*)::text from public.shares where entry_id = %L and shared_with = %L$q$, e1, c)), '0');

    -- ---------- photo storage: size limit, allowed types, per-person total (028) ----------
    -- Before 028 the bucket had no size limit, no type list and no per-person total. The size
    -- limit and the type list are enforced by the storage service itself, not by SQL, so they
    -- can only be CHECKED here (the configuration is what the service reads); the per-person
    -- total is a database rule and is exercised for real. Seeded as the database owner: c is put
    -- exactly at the line (250 MB already stored), a is not.
    insert into storage.objects (bucket_id, name, metadata)
      values ('photos', c::text || '/' || e1::text || '/seed-photo.jpg', '{"size": 262144000}'::jsonb);
    v_rep := v_rep
      || test_harness.line('photo storage: bucket limit is 2 MB per file',
           (select file_size_limit::text from storage.buckets where id = 'photos'), '2097152')
      || test_harness.line('photo storage: bucket lists JPEG, PNG and HEIC, and no video or SVG',
           (select (allowed_mime_types @> array['image/jpeg','image/png','image/heic']
                    and not (allowed_mime_types && array['video/mp4','video/quicktime','video/webm','image/svg+xml','image/gif','image/webp']))::text
              from storage.buckets where id = 'photos'), 'true')
      || test_harness.line('photo storage: someone under the cap can still upload', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into storage.objects (bucket_id, name, metadata) values ('photos', %L, '{"size": 100000}'::jsonb) returning 1) select count(*)::text from i$q$,
                  a::text || '/' || e1::text || '/new-photo.jpg')), '1')
      || test_harness.line('photo storage: someone at the cap cannot upload more', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into storage.objects (bucket_id, name, metadata) values ('photos', %L, '{"size": 100000}'::jsonb) returning 1) select count(*)::text from i$q$,
                  c::text || '/' || e1::text || '/another.jpg')), 'ERR:42501')
      || test_harness.line('photo storage: the cap measures only the caller (a is unaffected by c being full)', test_harness.as_user(a, 'authenticated',
           'select public.bb_photos_within_cap()::text'), 'true')
      || test_harness.line('photo storage: the caller at the cap is told so', test_harness.as_user(c, 'authenticated',
           'select public.bb_photos_within_cap()::text'), 'false')
      || test_harness.line('photo storage: the cap check cannot be called signed out', test_harness.as_user(null, 'anon',
           'select public.bb_photos_within_cap()::text'), 'ERR:42501');
    -- The storage service flips this switch for its own deletes; a plain SQL delete from
    -- storage.objects is otherwise refused (42501) by a built-in guard, which is not what is
    -- being tested here -- only whether OUR cap gets in the way of making room.
    perform set_config('storage.allow_delete_query', 'true', true);
    v_rep := v_rep
      || test_harness.line('photo storage: someone at the cap can still delete to make room', test_harness.as_user(c, 'authenticated',
           format($q$with d as (delete from storage.objects where bucket_id = 'photos' and name = %L returning 1) select count(*)::text from d$q$,
                  c::text || '/' || e1::text || '/seed-photo.jpg')), '1')
      || test_harness.line('photo storage: and can upload again afterwards', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into storage.objects (bucket_id, name, metadata) values ('photos', %L, '{"size": 100000}'::jsonb) returning 1) select count(*)::text from i$q$,
                  c::text || '/' || e1::text || '/after-delete.jpg')), '1');
    perform set_config('storage.allow_delete_query', 'false', true);

    -- ---------- the daily deletion sweep: run log, scheduler secret, the job itself (029) ----------
    -- Before 029 nothing ran account erasure on a schedule. Checked here: the run log is closed to
    -- the app's own roles and reachable only through the admin-gated reader; the secret check and
    -- the sweep caller are closed to signed-in people; a wrong secret is refused; the job exists at
    -- 00:00 UTC. Whether the HTTP call really reaches the function is exercised on beta by hand
    -- (it needs the per-environment Vault entries, which this harness must never create or fire).
    insert into public.job_runs (job, triggered_by, ok, finished_at, due, processed, failed)
      values ('run-scheduled-deletions', 'cron', true, now(), 0, 0, 0);
    v_rep := v_rep
      || test_harness.line('sweep: a signed-in person cannot read the run log directly', test_harness.as_user(b, 'authenticated',
           'select count(*)::text from public.job_runs'), 'ERR:42501')
      || test_harness.line('sweep: the signed-out cannot read the run log', test_harness.as_user(null, 'anon',
           'select count(*)::text from public.job_runs'), 'ERR:42501')
      || test_harness.line('sweep: a signed-in person cannot write the run log', test_harness.as_user(b, 'authenticated',
           $q$with i as (insert into public.job_runs (job, triggered_by) values ('x', 'manual') returning 1) select count(*)::text from i$q$), 'ERR:42501')
      || test_harness.line('sweep: an ordinary person sees no runs through the admin reader', test_harness.as_user(b, 'authenticated',
           'select count(*)::text from public.admin_last_job_runs()'), '0')
      || test_harness.line('sweep: an admin sees the run through the admin reader', test_harness.as_user(z, 'authenticated',
           'select count(*)::text from public.admin_last_job_runs()'), '1')
      || test_harness.line('sweep: the signed-out cannot call the admin reader', test_harness.as_user(null, 'anon',
           'select count(*)::text from public.admin_last_job_runs()'), 'ERR:42501')
      || test_harness.line('sweep: a signed-in person cannot call the secret check', test_harness.as_user(b, 'authenticated',
           $q$select public.verify_cron_secret(repeat('x', 40))::text$q$), 'ERR:42501')
      || test_harness.line('sweep: the signed-out cannot call the secret check', test_harness.as_user(null, 'anon',
           $q$select public.verify_cron_secret(repeat('x', 40))::text$q$), 'ERR:42501')
      || test_harness.line('sweep: a signed-in person cannot start the sweep caller', test_harness.as_user(b, 'authenticated',
           'select public.call_deletion_sweep()::text'), 'ERR:42501')
      || test_harness.line('sweep: a wrong secret is refused', (select public.verify_cron_secret(repeat('x', 40))::text), 'false')
      || test_harness.line('sweep: a too-short secret is refused', (select public.verify_cron_secret('short')::text), 'false')
      || test_harness.line('sweep: a missing secret is refused', (select coalesce(public.verify_cron_secret(null)::text, 'null')), 'false');
    if to_regclass('cron.job') is not null then
      v_rep := v_rep
        || test_harness.line('sweep: the daily job exists, is active, and runs at 00:00 UTC', (select count(*)::text from cron.job
             where jobname = 'run-scheduled-deletions' and schedule = '0 0 * * *' and active and command like '%call_deletion_sweep%'), '1');
    else
      v_rep := v_rep || E'INFO  sweep: pg_cron is not installed here, the job check was skipped\n';
    end if;
    if not exists (select 1 from vault.decrypted_secrets where name in ('cron_secret', 'sweep_url', 'sweep_anon_key')) then
      delete from public.job_runs where error is not null;
      perform public.call_deletion_sweep();
      v_rep := v_rep
        || test_harness.line('sweep: with no scheduler settings the daily job logs a failed run instead of doing nothing quietly',
             (select count(*)::text from public.job_runs where ok = false and error like 'The scheduler is not configured%'), '1');
    else
      v_rep := v_rep || E'INFO  sweep: scheduler settings are present here, the missing-settings check was skipped (it would fire a real call)\n';
    end if;

    -- Migration 018 meant to block NEW shares to a paused account. The share picker already
    -- hides paused people; the database check cannot see the recipient's profile, so it does
    -- not block. Low severity; left as is (decision 2026-10-10), so it stays a KNOWN line.
    update public.profiles set account_paused = true where id = d;
    v_rep := v_rep
      || test_harness.line('shares: a paused account is not blocked as a share target at the database (known gap, low severity: the picker hides them)', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, d)), 'ERR:42501', null, true);
    delete from public.shares where entry_id = e2 and shared_with = d;
    update public.profiles set account_paused = false where id = d;

    -- ---------- reactions ----------
    v_rep := v_rep
      || test_harness.line('reactions: recipient can react', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.reactions (entry_id, user_id, kind) values (%L, %L, 'love') returning 1) select count(*)::text from i$q$, e1, b)), '1')
      || test_harness.line('reactions: cannot react to own entry', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.reactions (entry_id, user_id, kind) values (%L, %L, 'love') returning 1) select count(*)::text from i$q$, e1, a)), 'ERR:42501')
      || test_harness.line('reactions: cannot react to an entry you cannot see', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.reactions (entry_id, user_id, kind) values (%L, %L, 'love') returning 1) select count(*)::text from i$q$, e2, b)), 'ERR:42501')
      || test_harness.line('reactions: stranger cannot react', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.reactions (entry_id, user_id, kind) values (%L, %L, 'love') returning 1) select count(*)::text from i$q$, e1, c)), 'ERR:42501')
      || test_harness.line('reactions: entry owner sees the reaction', test_harness.as_user(a, 'authenticated',
           format($q$select count(*)::text from public.reactions where entry_id = %L$q$, e1)), '1')
      || test_harness.line('reactions: reactor sees their own', test_harness.as_user(b, 'authenticated',
           format($q$select count(*)::text from public.reactions where entry_id = %L$q$, e1)), '1')
      || test_harness.line('reactions: stranger sees none', test_harness.as_user(c, 'authenticated',
           format($q$select count(*)::text from public.reactions where entry_id = %L$q$, e1)), '0')
      || test_harness.line('reactions: owner is told once', test_harness.as_user(a, 'authenticated',
           format($q$select count(*)::text from public.notifications where entry_id = %L and type = 'reaction'$q$, e1)), '1')
      || test_harness.line('reactions: reactor can change their kind', test_harness.as_user(b, 'authenticated',
           format($q$with u as (update public.reactions set kind = 'yum' where entry_id = %L returning 1) select count(*)::text from u$q$, e1)), '1')
      || test_harness.line('reactions: others cannot take it back', test_harness.as_user(a, 'authenticated',
           format($q$with u as (delete from public.reactions where entry_id = %L returning 1) select count(*)::text from u$q$, e1)), '0')
      || test_harness.line('reactions: reactor can take it back', test_harness.as_user(b, 'authenticated',
           format($q$with u as (delete from public.reactions where entry_id = %L returning 1) select count(*)::text from u$q$, e1)), '1')
      || test_harness.line('reactions: taking it back clears the unread notification', test_harness.as_user(a, 'authenticated',
           format($q$select count(*)::text from public.notifications where entry_id = %L and type = 'reaction'$q$, e1)), '0');

    -- ---------- notifications ----------
    v_rep := v_rep
      || test_harness.line('notifications: recipient was told about both shares', test_harness.as_user(b, 'authenticated',
           format($q$select count(*)::text from public.notifications where type = 'shared_with_you' and entry_id in (%L, %L)$q$, e1, e3)), '2')
      || test_harness.line('notifications: sharer is not told about their own share', test_harness.as_user(a, 'authenticated',
           format($q$select count(*)::text from public.notifications where type = 'shared_with_you' and entry_id = %L$q$, e1)), '0')
      || test_harness.line('notifications: stranger sees none', test_harness.as_user(c, 'authenticated',
           format($q$select count(*)::text from public.notifications where entry_id in (%L, %L)$q$, e1, e3)), '0')
      || test_harness.line('notifications: owner can mark own read', test_harness.as_user(b, 'authenticated',
           format($q$with u as (update public.notifications set status = 'actioned' where type = 'shared_with_you' and entry_id = %L returning 1) select count(*)::text from u$q$, e1)), '1')
      || test_harness.line('notifications: cannot touch someone else''s', test_harness.as_user(a, 'authenticated',
           format($q$with u as (update public.notifications set status = 'dismissed' where type = 'shared_with_you' and entry_id = %L returning 1) select count(*)::text from u$q$, e3)), '0')
      || test_harness.line('notifications: can add own', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.notifications (user_id, type, message) values (%L, 'nudge_week', 'x') returning 1) select count(*)::text from i$q$, b)), '1')
      || test_harness.line('notifications: cannot add for someone else', test_harness.as_user(c, 'authenticated',
           format($q$with i as (insert into public.notifications (user_id, type, message) values (%L, 'nudge_week', 'x') returning 1) select count(*)::text from i$q$, a)), 'ERR:42501');

    -- ---------- events ----------
    v_rep := v_rep
      || test_harness.line('events: log own', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.events (user_id, name) values (%L, 't_evt') returning 1) select count(*)::text from i$q$, a)), '1')
      || test_harness.line('events: cannot log as someone else', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.events (user_id, name) values (%L, 't_evt') returning 1) select count(*)::text from i$q$, a)), 'ERR:42501')
      || test_harness.line('events: read own', test_harness.as_user(a, 'authenticated', $q$select count(*)::text from public.events where name = 't_evt'$q$), '1')
      || test_harness.line('events: cannot read others', test_harness.as_user(b, 'authenticated', $q$select count(*)::text from public.events where name = 't_evt'$q$), '0');

    -- ---------- user_roles (only an admin may change them) ----------
    v_rep := v_rep
      || test_harness.line('user_roles: admin can add', test_harness.as_user(z, 'authenticated',
           format($q$with i as (insert into public.user_roles (user_id, role) values (%L, 'power') returning 1) select count(*)::text from i$q$, a)), '1')
      || test_harness.line('user_roles: member cannot add', test_harness.as_user(b, 'authenticated',
           format($q$with i as (insert into public.user_roles (user_id, role) values (%L, 'power') returning 1) select count(*)::text from i$q$, b)), 'ERR:42501')
      || test_harness.line('user_roles: member sees own role', test_harness.as_user(a, 'authenticated',
           format($q$select count(*)::text from public.user_roles where user_id in (%L, %L)$q$, a, b)), '1')
      || test_harness.line('user_roles: other member sees none', test_harness.as_user(b, 'authenticated',
           format($q$select count(*)::text from public.user_roles where user_id in (%L, %L)$q$, a, b)), '0')
      || test_harness.line('user_roles: admin sees it', test_harness.as_user(z, 'authenticated',
           format($q$select count(*)::text from public.user_roles where user_id in (%L, %L)$q$, a, b)), '1')
      || test_harness.line('user_roles: member cannot change', test_harness.as_user(a, 'authenticated',
           format($q$with u as (update public.user_roles set role = 'general' where user_id = %L returning 1) select count(*)::text from u$q$, a)), '0')
      || test_harness.line('user_roles: admin can change', test_harness.as_user(z, 'authenticated',
           format($q$with u as (update public.user_roles set role = 'general' where user_id = %L returning 1) select count(*)::text from u$q$, a)), '1')
      || test_harness.line('user_roles: member cannot remove', test_harness.as_user(a, 'authenticated',
           format($q$with u as (delete from public.user_roles where user_id = %L returning 1) select count(*)::text from u$q$, a)), '0')
      || test_harness.line('user_roles: admin can remove', test_harness.as_user(z, 'authenticated',
           format($q$with u as (delete from public.user_roles where user_id = %L returning 1) select count(*)::text from u$q$, a)), '1');

    -- ---------- AI allowance and the events size guard (only exist after migration 024) ----------
    if to_regclass('public.ai_usage') is not null then
      v_rep := v_rep
        || test_harness.line('ai cap: 1st call is counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '1')
        || test_harness.line('ai cap: 2nd call is counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '2')
        || test_harness.line('ai cap: 3rd call (the last slot) is allowed', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'true')
        || test_harness.line('ai cap: 4th call is refused', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'false')
        || test_harness.line('ai cap: a refused call is not counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '3')
        || test_harness.line('ai cap: another person has their own allowance', test_harness.as_user(b, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'true')
        || test_harness.line('ai cap: a limit of 0 allows nothing', test_harness.as_user(c, 'authenticated', $q$select public.ai_take_slot(0)->>'ok'$q$), 'false')
        || test_harness.line('ai cap: a huge limit is clamped to 1000', test_harness.as_user(c, 'authenticated', $q$select public.ai_take_slot(1000000)->>'limit'$q$), '1000')
        || test_harness.line('ai cap: signed-out cannot take a slot', test_harness.as_user(null, 'anon', $q$select public.ai_take_slot(3)->>'ok'$q$), 'ERR:42501')
        || test_harness.line('ai cap: a person reads only their own count', test_harness.as_user(a, 'authenticated',
             format($q$select string_agg(calls::text, ',') from public.ai_usage where user_id in (%L, %L)$q$, a, b)), '3')
        || test_harness.line('ai cap: signed-out reads no counts', test_harness.as_user(null, 'anon', 'select count(*)::text from public.ai_usage'), '0', 'ERR:42501')
        || test_harness.line('ai cap: a person cannot write their own count', test_harness.as_user(a, 'authenticated',
             format($q$insert into public.ai_usage (user_id, day, calls) values (%L, current_date - 1, 0) returning 'x'$q$, a)), 'ERR:42501')
        || test_harness.line('ai cap: a person cannot reset their own count', test_harness.as_user(a, 'authenticated',
             format($q$with u as (update public.ai_usage set calls = 0 where user_id = %L returning 1) select count(*)::text from u$q$, a)), 'ERR:42501')
        || test_harness.line('events: a normal event is accepted', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.events (user_id, name, props) values (%L, 'test_event', '{"page":"x"}') returning 1) select count(*)::text from i$q$, a)), '1')
        || test_harness.line('events: an oversize payload is refused', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.events (user_id, name, props) values (%L, 'test_event', jsonb_build_object('x', repeat('y', 3000))) returning 1) select count(*)::text from i$q$, a)), 'ERR:23514');
    else
      v_rep := v_rep || E'INFO  ai cap: migration 024 not applied here, its checks were skipped\n';
    end if;

    -- ---------- one share per entry and person (only exists after migration 025) ----------
    if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'shares_entry_recipient_uniq') then
      v_rep := v_rep
        || test_harness.line('shares 025: an owner can share one entry with a person', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, b)), '1')
        || test_harness.line('shares 025: sharing the same entry with the same person again is refused', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, b)), 'ERR:23505')
        || test_harness.line('shares 025: the same entry can still be shared with a different person', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, c)), '1')
        || test_harness.line('shares 025: only one row exists per person after the refused repeat', test_harness.as_user(a, 'authenticated',
             format($q$select count(*)::text from public.shares where entry_id = %L and shared_with = %L$q$, e2, b)), '1')
        || test_harness.line('shares 025: a different entry can be shared with the same person', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e1, a, c)), '1')
        || test_harness.line('shares 025: the recipient still cannot edit the shared entry', test_harness.as_user(b, 'authenticated',
             format($q$with u as (update public.entries set food = 'hacked' where id = %L returning 1) select count(*)::text from u$q$, e2)), '0')
        || test_harness.line('shares 025: the owner un-shares', test_harness.as_user(a, 'authenticated',
             format($q$with u as (delete from public.shares where entry_id = %L and shared_with = %L returning 1) select count(*)::text from u$q$, e2, b)), '1')
        || test_harness.line('shares 025: sharing again after un-sharing works', test_harness.as_user(a, 'authenticated',
             format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, b)), '1');
      select count(*) into v_n from pg_indexes where schemaname = 'public' and indexname in ('shares_entry_recipient_uniq', 'shares_trip_recipient_uniq');
      v_rep := v_rep || test_harness.line('shares 025: both unique indexes exist', v_n::text, '2');
    else
      v_rep := v_rep || E'INFO  shares 025: migration 025 not applied here, its checks were skipped\n';
    end if;

    -- ---------- reporting a possible duplicate is safe to repeat (only after migration 026) ----------
    if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'notifications_pending_pair_uniq') then
      v_rep := v_rep
        || test_harness.line('report 026: a first report works', test_harness.as_user(a, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, d, e3)), 'ok')
        || test_harness.line('report 026: the reporter has one pending notification', test_harness.as_user(a, 'authenticated',
             format($q$select count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L and status = 'pending'$q$, e1, e3)), '1')
        || test_harness.line('report 026: the other owner has one pending notification', test_harness.as_user(d, 'authenticated',
             format($q$select count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L and status = 'pending'$q$, e3, e1)), '1')
        || test_harness.line('report 026: reporting the same pair again is accepted', test_harness.as_user(a, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, d, e3)), 'ok')
        || test_harness.line('report 026: ...and creates no second notification for the reporter', test_harness.as_user(a, 'authenticated',
             format($q$select count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L$q$, e1, e3)), '1')
        || test_harness.line('report 026: ...nor for the other owner', test_harness.as_user(d, 'authenticated',
             format($q$select count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L$q$, e3, e1)), '1')
        || test_harness.line('report 026: a different kind for the same pair is a new notification', test_harness.as_user(a, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'missing_details', 'm')) x$q$, e1, d, e3)), 'ok')
        || test_harness.line('report 026: ...and is stored once for the reporter', test_harness.as_user(a, 'authenticated',
             format($q$select count(*)::text from public.notifications where type = 'missing_details' and entry_id = %L and other_entry_id = %L$q$, e1, e3)), '1')
        || test_harness.line('report 026: a stranger cannot report on an entry that is not theirs', test_harness.as_user(c, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, d, e3)), 'ERR:P0001')
        || test_harness.line('report 026: an owner that does not match the other entry is refused', test_harness.as_user(a, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, c, e3)), 'ERR:P0001')
        || test_harness.line('report 026: the reporter can answer (action) their notification', test_harness.as_user(a, 'authenticated',
             format($q$with u as (update public.notifications set status = 'actioned' where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L returning 1) select count(*)::text from u$q$, e1, e3)), '1')
        || test_harness.line('report 026: after it is answered, a later report of the pair creates a fresh pending one (as before)', test_harness.as_user(a, 'authenticated',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, d, e3)), 'ok')
        || test_harness.line('report 026: ...so the reporter now has one answered and one pending', test_harness.as_user(a, 'authenticated',
             format($q$select count(*) filter (where status = 'pending')::text || '/' || count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L$q$, e1, e3)), '1/2')
        || test_harness.line('report 026: the signed-out cannot call it', test_harness.as_user(null, 'anon',
             format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, e1, d, e3)), 'ERR:42501');
    else
      v_rep := v_rep || E'INFO  report 026: migration 026 not applied here, its checks were skipped\n';
    end if;

    -- ---------- value checks: allowed values, length caps, sane dates (030) ----------
    -- Before 030 nothing but food_source was checked: a rating of 9999, a year-9999 date or a
    -- megabyte of text went straight in. Each line below is a statement run as an ordinary
    -- signed-in person against their own data; ERR:23514 is "refused by a rule", 1 is "accepted".
    -- The accepted lines matter as much: they pin that real, awkward-but-legitimate values (a
    -- cuisine in the person's own words, a 1998 meal, a value exactly at its cap) still save.
    for v_chk in select * from (values
      ('a rating of 6 is refused',                      $q$update public.entries set rating = 6 where id = %L$q$, 'ERR:23514'),
      ('a rating of 9999 is refused',                   $q$update public.entries set rating = 9999 where id = %L$q$, 'ERR:23514'),
      ('a rating of 0 is refused',                      $q$update public.entries set rating = 0 where id = %L$q$, 'ERR:23514'),
      ('a negative rating is refused',                  $q$update public.entries set rating = -1 where id = %L$q$, 'ERR:23514'),
      ('a rating of 5 is accepted',                     $q$update public.entries set rating = 5 where id = %L$q$, '1'),
      ('no rating is accepted',                         $q$update public.entries set rating = null where id = %L$q$, '1'),
      ('a new entry with a bad rating is refused',      $q$insert into public.entries (owner_id, status, rating) values (auth.uid(), 'draft', 7)$q$, 'ERR:23514'),
      ('an unknown status is refused',                  $q$update public.entries set status = 'archived' where id = %L$q$, 'ERR:23514'),
      ('status complete is accepted',                   $q$update public.entries set status = 'complete' where id = %L$q$, '1'),
      ('an unknown meal type is refused',               $q$update public.entries set meal_type = 'brunch' where id = %L$q$, 'ERR:23514'),
      ('a known meal type is accepted',                 $q$update public.entries set meal_type = 'light-munching' where id = %L$q$, '1'),
      ('an unknown time of day is refused',             $q$update public.entries set time_of_day = 'teatime' where id = %L$q$, 'ERR:23514'),
      ('an unknown rank is refused',                    $q$update public.entries set personal_rank = 'best' where id = %L$q$, 'ERR:23514'),
      ('an unknown would-eat-again is refused',         $q$update public.entries set would_eat_again = 'definitely' where id = %L$q$, 'ERR:23514'),
      ('an unknown place source is refused',            $q$update public.entries set place_source = 'satellite' where id = %L$q$, 'ERR:23514'),
      ('a nonsense exact time is refused',              $q$update public.entries set exact_time = '25:99' where id = %L$q$, 'ERR:23514'),
      ('a real exact time is accepted',                 $q$update public.entries set exact_time = '07:05' where id = %L$q$, '1'),
      ('a cuisine in the person''s own words is accepted',  $q$update public.entries set cuisine = 'Nepalese' where id = %L$q$, '1'),
      ('a place type in their own words is accepted',   $q$update public.entries set place_type = 'Christmas market' where id = %L$q$, '1'),
      ('a cook named by the person is accepted',        $q$update public.entries set made_by = 'Pooja' where id = %L$q$, '1'),
      ('a cuisine of exactly 250 characters is accepted', $q$update public.entries set cuisine = repeat('x', 250) where id = %L$q$, '1'),
      ('a cuisine of 251 characters is refused',        $q$update public.entries set cuisine = repeat('x', 251) where id = %L$q$, 'ERR:23514'),
      ('a dish name of 500 characters is accepted',     $q$update public.entries set food = repeat('x', 500) where id = %L$q$, '1'),
      ('a dish name of 501 characters is refused',      $q$update public.entries set food = repeat('x', 501) where id = %L$q$, 'ERR:23514'),
      ('a reflection of 5000 characters is accepted',   $q$update public.entries set reflection = repeat('x', 5000) where id = %L$q$, '1'),
      ('a reflection of 5001 characters is refused',    $q$update public.entries set reflection = repeat('x', 5001) where id = %L$q$, 'ERR:23514'),
      ('a meal from 1998 is accepted',                  $q$update public.entries set ate_on = date '1998-09-20' where id = %L$q$, '1'),
      ('a date before 1900 is refused',                 $q$update public.entries set ate_on = date '1899-12-31' where id = %L$q$, 'ERR:23514'),
      ('a date in the year 9999 is refused',            $q$update public.entries set ate_on = date '9999-01-01' where id = %L$q$, 'ERR:23514'),
      ('a date three days ahead is refused',            $q$update public.entries set ate_on = current_date + 3 where id = %L$q$, 'ERR:23514'),
      ('tomorrow is accepted (time zones)',             $q$update public.entries set ate_on = current_date + 1 where id = %L$q$, '1'),
      ('real coordinates are accepted',                 $q$update public.entries set coords = '{"lat": 40.5, "lon": -74.2}'::jsonb where id = %L$q$, '1'),
      ('a latitude of 200 is refused',                  $q$update public.entries set coords = '{"lat": 200, "lon": 0}'::jsonb where id = %L$q$, 'ERR:23514'),
      ('coordinates that are not an object are refused', $q$update public.entries set coords = '"abc"'::jsonb where id = %L$q$, 'ERR:23514'),
      ('coordinates given as text are refused',         $q$update public.entries set coords = '{"lat": "x", "lon": 1}'::jsonb where id = %L$q$, 'ERR:23514'),
      ('five photos are accepted',                      $q$update public.entries set photos = '[{},{},{},{},{}]'::jsonb where id = %L$q$, '1'),
      ('six photos are refused',                        $q$update public.entries set photos = '[{},{},{},{},{},{}]'::jsonb where id = %L$q$, 'ERR:23514'),
      ('five video links are refused',                  $q$update public.entries set videos = '[1,2,3,4,5]'::jsonb where id = %L$q$, 'ERR:23514'),
      ('twelve companion types are accepted',           $q$update public.entries set companion_types = array(select 'x' from generate_series(1, 12)) where id = %L$q$, '1'),
      ('thirteen companion types are refused',          $q$update public.entries set companion_types = array(select 'x' from generate_series(1, 13)) where id = %L$q$, 'ERR:23514'),
      ('a notification of an unknown type is refused',  $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'bogus', 'x')$q$, 'ERR:23514'),
      ('a notification with an unknown status is refused', $q$insert into public.notifications (user_id, type, message, status) values (auth.uid(), 'reaction', 'x', 'weird')$q$, 'ERR:23514'),
      ('a notification message of 2001 characters is refused', $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'reaction', repeat('x', 2001))$q$, 'ERR:23514'),
      ('an ordinary notification is accepted',          $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'nudge_week', 'x')$q$, '1'),
      ('the entry-transferred notification type is accepted', $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'entry_transferred', 'x')$q$, '1'),
      ('an invite on an unknown channel is refused',    $q$insert into public.invites (invited_email, invited_by, channel) values ('c@example.com', auth.uid(), 'carrier-pigeon')$q$, 'ERR:23514'),
      ('an invite with an unknown status is refused',   $q$insert into public.invites (invited_email, invited_by, status) values ('d@example.com', auth.uid(), 'x')$q$, 'ERR:23514'),
      ('an ordinary text-message invite is accepted',   $q$insert into public.invites (invited_phone, invited_by, channel) values ('+15551234567', auth.uid(), 'sms')$q$, '1'),
      ('a trip that ends before it starts is refused',  $q$insert into public.trips (owner_id, name, starts_on, ends_on) values (auth.uid(), 'T', date '2026-05-10', date '2026-05-01')$q$, 'ERR:23514'),
      ('a normal trip is accepted',                     $q$insert into public.trips (owner_id, name, starts_on, ends_on) values (auth.uid(), 'T', date '2026-05-01', date '2026-05-10')$q$, '1'),
      ('a trip name of 201 characters is refused',      $q$insert into public.trips (owner_id, name) values (auth.uid(), repeat('x', 201))$q$, 'ERR:23514'),
      ('a profile name of 101 characters is refused',   $q$update public.profiles set name = repeat('x', 101) where id = auth.uid()$q$, 'ERR:23514'),
      ('a profile name of 100 characters is accepted',  $q$update public.profiles set name = repeat('x', 100) where id = auth.uid()$q$, '1'),
      ('a birthday before 1900 is refused',             $q$update public.profiles set birthday = date '1800-01-01' where id = auth.uid()$q$, 'ERR:23514'),
      ('a wishlist title of 201 characters is refused', $q$insert into public.wishlist (owner_id, title) values (auth.uid(), repeat('x', 201))$q$, 'ERR:23514'),
      ('an ordinary wishlist item is accepted',         $q$insert into public.wishlist (owner_id, title) values (auth.uid(), 'Thai Basil')$q$, '1'),
      ('a place note of 5001 characters is refused',    $q$insert into public.place_notes (owner_id, place_name, note) values (auth.uid(), 'P', repeat('x', 5001))$q$, 'ERR:23514'),
      ('an event name of 65 characters is refused',     $q$insert into public.events (user_id, name) values (auth.uid(), repeat('x', 65))$q$, 'ERR:23514')
    ) as t(name, stmt, want) loop
      v_rep := v_rep || test_harness.line('values: ' || v_chk.name, test_harness.as_user(a, 'authenticated',
        'with u as (' || format(v_chk.stmt, e2) || ' returning 1) select count(*)::text from u'), v_chk.want);
    end loop;

    -- ---------- hide, mute, block, report, and the daily limit on new people (031) ----------
    -- Before 031 a person could not decline, hide, block or report what someone shared with them.
    -- Setup, as the database owner: d (whose e3 is already shared with b) gets a second entry and
    -- shares e3 with c; two fresh senders (s1 a brand-new account, s2 three days old) own entries,
    -- and 21 fresh people stand ready to be shared with. Then each line runs as an ordinary person.
    insert into auth.users (id) values (s1), (s2);
    insert into auth.users (id) select ('a1000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 21) g;
    update public.profiles set created_at = now() - interval '3 days' where id = s2;
    insert into public.entries (id, owner_id, status, food, place_name, rating, ate_on) values
      (e4, d, 'complete', 'test dish 4', 'Test Place', 4, current_date),
      (e5, s1, 'complete', 'test dish 5', 'Test Place', 4, current_date),
      (e6, s2, 'complete', 'test dish 6', 'Test Place', 4, current_date),
      (e7, s1, 'complete', 'test dish 7', 'Test Place', 4, current_date);
    insert into public.shares (entry_id, shared_by, shared_with) values (e3, d, c);
    -- Reactions that a block must clear: c once loved d's e3, and d once loved an entry of c's (e8).
    insert into public.entries (id, owner_id, status, food, place_name, rating, ate_on) values (e8, c, 'complete', 'test dish 8', 'Test Place', 4, current_date);
    insert into public.reactions (entry_id, user_id, kind) values (e3, c, 'love'), (e8, d, 'love');
    -- Positional arguments in each statement: 1=a 2=b 3=c 4=d 5=z 6=e1 7=e2 8=e3 9=e4 10=e5 11=e6 12=e7 13=s1 14=s2 15=e8.
    for v_chk in select * from (values
      (1,  'a recipient can read an entry shared with them',                  'c',    $q$select count(*)::text from public.entries where id = %8$L$q$, '1'),
      (2,  'muting a person works',                                           'c',    $q$select public.block_user(%4$L, 'mute')::text$q$, ''),
      (3,  'a muted person''s entries disappear for the muter',               'c',    $q$select count(*)::text from public.entries where id = %8$L$q$, '0'),
      (3.5, 'a mute leaves reactions alone',                                  'd',    $q$select count(*)::text from public.reactions where entry_id = %8$L$q$, '1'),
      (4,  'a mute is silent: the sharer still sees the share',               'd',    $q$select count(*)::text from public.shares where shared_by = %4$L and shared_with = %3$L$q$, '1'),
      (5,  'a mute does not hide the muter from the muted person',            'd',    $q$select count(*)::text from public.profile_directory where id = %3$L$q$, '1'),
      (6,  'a muted person can still share (silently)',                       'd',    $q$insert into public.shares (entry_id, shared_by, shared_with) values (%9$L, %4$L, %3$L)$q$, '1'),
      (7,  'a new share from a muted person does not notify the muter',       'c',    $q$select count(*)::text from public.notifications where user_id = %3$L and entry_id = %9$L$q$, '0'),
      (8,  'blocking a person works',                                         'c',    $q$select public.block_user(%4$L, 'block')::text$q$, ''),
      (9,  'blocking removes the shares between the two',                     'c',    $q$select count(*)::text from public.shares where shared_by = %4$L and shared_with = %3$L$q$, '0'),
      (9.5, 'a block removes the blocked person''s reactions on the blocker''s entries', 'c', $q$select count(*)::text from public.reactions where entry_id = %15$L$q$, '0'),
      (9.6, 'a block removes the blocker''s reactions on the blocked person''s entries', 'd', $q$select count(*)::text from public.reactions where entry_id = %8$L$q$, '0'),
      (10, 'the blocked person''s shares with others are untouched',          'd',    $q$select count(*)::text from public.shares where shared_by = %4$L$q$, '1'),
      (11, 'a blocked person cannot share with the blocker',                  'd',    $q$insert into public.shares (entry_id, shared_by, shared_with) values (%9$L, %4$L, %3$L)$q$, 'ERR:42501'),
      (12, 'the blocker no longer shows up for the blocked person',           'd',    $q$select count(*)::text from public.profile_directory where id = %3$L$q$, '0'),
      (13, 'the blocked person still shows up for the blocker',               'c',    $q$select count(*)::text from public.profile_directory where id = %4$L$q$, '1'),
      (14, 'the blocked person cannot read the block list',                   'd',    $q$select count(*)::text from public.blocks$q$, '0'),
      (15, 'the blocker can read their own block list',                       'c',    $q$select count(*)::text from public.blocks where blocked_id = %4$L$q$, '1'),
      (16, 'nobody can block or mute themselves',                             'c',    $q$select public.block_user(%3$L)::text$q$, 'ERR:22023'),
      (17, 'an unknown kind is refused',                                      'c',    $q$select public.block_user(%4$L, 'shout')::text$q$, 'ERR:22023'),
      (18, 'the signed-out cannot block anyone',                              'anon', $q$select public.block_user(%4$L)::text$q$, 'ERR:42501'),
      (19, 'unblocking works',                                                'c',    $q$delete from public.blocks where blocked_id = %4$L$q$, '1'),
      (20, 'after an unblock the person is found again',                      'd',    $q$select count(*)::text from public.profile_directory where id = %3$L$q$, '1'),
      (21, 'after an unblock the person can share again',                     'd',    $q$insert into public.shares (entry_id, shared_by, shared_with) values (%9$L, %4$L, %3$L)$q$, '1'),
      (22, 'a recipient can hide a share from their own view',                'c',    $q$delete from public.shares where entry_id = %9$L and shared_with = %3$L$q$, '1'),
      (23, 'a hidden share is gone for the recipient',                        'c',    $q$select count(*)::text from public.entries where id = %9$L$q$, '0'),
      (24, 'a recipient can report the sender, naming an entry they can see', 'b',    $q$insert into public.reports (reporter_id, reported_id, entry_id, reason, note) values (%2$L, %1$L, %6$L, 'spam', 'unsolicited')$q$, '1'),
      (25, 'a report naming an entry the reporter cannot see is refused',     'c',    $q$insert into public.reports (reporter_id, reported_id, entry_id, reason) values (%3$L, %4$L, %9$L, 'spam')$q$, 'ERR:42501'),
      (26, 'nobody can file a report in someone else''s name',                'b',    $q$insert into public.reports (reporter_id, reported_id, reason) values (%1$L, %3$L, 'spam')$q$, 'ERR:42501'),
      (27, 'nobody can report themselves',                                    'b',    $q$insert into public.reports (reporter_id, reported_id, reason) values (%2$L, %2$L, 'spam')$q$, 'ERR:23514'),
      (28, 'a reporter can read their own reports',                           'b',    $q$select count(*)::text from public.reports$q$, '1'),
      (29, 'nobody else can read them',                                       'c',    $q$select count(*)::text from public.reports$q$, '0'),
      (30, 'a reporter cannot change a report',                               'b',    $q$update public.reports set status = 'actioned'$q$, 'ERR:42501'),
      (31, 'an ordinary person sees an empty admin queue',                    'b',    $q$select count(*)::text from public.admin_list_reports()$q$, '0'),
      (32, 'an admin sees the report',                                        'z',    $q$select count(*)::text from public.admin_list_reports()$q$, '1'),
      (33, 'the signed-out cannot read the queue',                            'anon', $q$select count(*)::text from public.admin_list_reports()$q$, 'ERR:42501'),
      (34, 'an ordinary person cannot resolve a report',                      'b',    $q$select public.admin_resolve_report((select id from public.reports limit 1), 'dismiss')::text$q$, 'ERR:42501'),
      (35, 'an admin cannot use an unknown action',                           'z',    $q$select public.admin_resolve_report((select r.id from public.admin_list_reports() r limit 1), 'delete_everything')::text$q$, 'ERR:22023'),
      (36, 'an admin can pause the reported account''s sharing',              'z',    $q$select public.admin_resolve_report((select r.id from public.admin_list_reports() r limit 1), 'pause_sharing', 'checked')::text$q$, ''),
      (37, 'the reported account''s sharing is now paused',                   'a',    $q$select count(*)::text from public.profiles where id = %1$L and sharing_paused$q$, '1'),
      (38, 'the report is marked as acted on',                                'z',    $q$select status from public.admin_list_reports() limit 1$q$, 'actioned'),
      (39, 'filing more than 20 reports a day is refused, even in one request', 'b',  $q$insert into public.reports (reporter_id, reported_id, reason) select %2$L, %1$L, 'spam' from generate_series(1, 25)$q$, 'ERR:54000'),
      (40, 'a brand-new account can start sharing with 5 new people at once', 's1',   $q$insert into public.shares (entry_id, shared_by, shared_with) select %10$L, %13$L, ('a1000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 5) g$q$, '5'),
      (41, '...but not a sixth',                                              's1',   $q$insert into public.shares (entry_id, shared_by, shared_with) values (%10$L, %13$L, 'a1000000-0000-4000-8000-000000000006')$q$, 'ERR:54000'),
      (42, 'another entry for someone already shared with today does not count', 's1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%12$L, %13$L, 'a1000000-0000-4000-8000-000000000001')$q$, '1'),
      (43, 'five more new people in a single request cannot slip past',        's1',   $q$insert into public.shares (entry_id, shared_by, shared_with) select %10$L, %13$L, ('a1000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(6, 10) g$q$, 'ERR:54000'),
      (44, 'an established account can share with 20 new people at once',     's2',   $q$insert into public.shares (entry_id, shared_by, shared_with) select %11$L, %14$L, ('a1000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 20) g$q$, '20'),
      (45, '...but not a 21st',                                               's2',   $q$insert into public.shares (entry_id, shared_by, shared_with) values (%11$L, %14$L, 'a1000000-0000-4000-8000-000000000021')$q$, 'ERR:54000')
    ) as t(seq, name, who, stmt, want) order by seq loop
      v_sql := case when left(v_chk.stmt, 6) = 'select'
                    then format(v_chk.stmt, a, b, c, d, z, e1, e2, e3, e4, e5, e6, e7, s1, s2, e8)
                    else 'with u as (' || format(v_chk.stmt, a, b, c, d, z, e1, e2, e3, e4, e5, e6, e7, s1, s2, e8) || ' returning 1) select count(*)::text from u' end;
      v_rep := v_rep || test_harness.line('safety: ' || v_chk.name,
        case when v_chk.who = 'anon' then test_harness.as_user(null, 'anon', v_sql)
             else test_harness.as_user(case v_chk.who when 'a' then a when 'b' then b when 'c' then c when 'd' then d when 'z' then z when 's1' then s1 when 's2' then s2 end, 'authenticated', v_sql) end,
        v_chk.want);
    end loop;

    -- ---------- accept-first sharing (032) ----------
    -- Before 032 a share was readable the moment it was sent, and a share also exposed the places,
    -- dates and coordinates of ALL of a person's entries (the duplicate-detection view). Setup, as the
    -- database owner: p1 is the sender, with four complete entries (m1-m4, titles that must never leak
    -- into an offer); p2 and p4 have never accepted anyone; p3 already trusts p1; p2 has an entry of
    -- their own (m5) and p1's first entry has a photo file on record.
    insert into auth.users (id) values (p1), (p2), (p3), (p4);
    insert into public.entries (id, owner_id, status, food, place_name, ate_on) values
      (m1, p1, 'complete', 'secret dish one', 'Place A', current_date),
      (m2, p1, 'complete', 'secret dish two', 'Place A', current_date),
      (m3, p1, 'complete', 'secret dish three', 'Place A', current_date),
      (m4, p1, 'complete', 'secret dish four', 'Place A', current_date),
      (m5, p2, 'complete', 'p2 own dish', 'Place B', current_date);
    -- 033: three more of the sender's entries, none shared. Only the third looks like p2's entry (same place once
    -- the filler word and the capitals are ignored, one day apart); the first has the right place on the wrong day
    -- and the second the right day at another place.
    insert into public.entries (id, owner_id, status, food, place_name, ate_on) values
      (gen_random_uuid(), p1, 'complete', 'far-day dish', 'Place B', current_date - 5),
      (gen_random_uuid(), p1, 'complete', 'other-place dish', 'Place Z', current_date),
      (gen_random_uuid(), p1, 'complete', 'look-alike dish', 'The Place B Restaurant', current_date + 1);
    insert into public.sender_trust (recipient_id, sender_id) values (p3, p1);
    insert into storage.objects (bucket_id, name, metadata)
      values ('photos', p1::text || '/' || m1::text || '/photo.jpg', '{"size": 1000}'::jsonb);
    -- Positional arguments: 1=p1 2=p2 3=p3 4=p4 5=m1 6=m2 7=m3 8=m4 9=m5 10=z.
    for v_chk in select * from (values
      (1,  'a first share from a stranger is an offer, not a gift',          'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%5$L, %1$L, %2$L)$q$, '1'),
      (2,  'it arrives pending',                                              'p2', $q$select status from public.shares where entry_id = %5$L$q$, 'pending'),
      (3,  'a pending offer gives no access to the entry',                    'p2', $q$select count(*)::text from public.entries where id = %5$L$q$, '0'),
      (4,  'nor to the sender''s places, dates and coordinates',              'p2', $q$select count(*)::text from public.entry_signatures where owner_id = %1$L$q$, '0'),
      (5,  'nor does the sender see the recipient''s places and dates',       'p1', $q$select count(*)::text from public.entry_signatures where owner_id = %2$L$q$, '0'),
      (6,  'nor the sender''s photo files',                                   'p2', $q$select count(*)::text from storage.objects where bucket_id = 'photos' and name like '%1$s/%5$s/%%'$q$, '0'),
      (7,  'the offer names the sender and nothing about the dish',           'p2', $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %5$L and message not like '%%secret%%'$q$, '1'),
      (8,  'nobody can accept by editing the table',                          'p2', $q$update public.shares set status = 'accepted' where entry_id = %5$L$q$, '0'),
      (9,  'the offer is still pending after that attempt',                   'p2', $q$select status from public.shares where entry_id = %5$L$q$, 'pending'),
      (10, 'accepting an offer works',                                        'p2', $q$select public.accept_share(%5$L)::text$q$, ''),
      (11, 'an accepted share can be read',                                   'p2', $q$select count(*)::text from public.entries where id = %5$L$q$, '1'),
      (12, 'and its photo files',                                             'p2', $q$select count(*)::text from storage.objects where bucket_id = 'photos' and name like '%1$s/%5$s/%%'$q$, '1'),
      (13, 'accepting settles the offer in the bell',                         'p2', $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %5$L$q$, '0'),
      (14, 'after an accepted share, a person sees only the look-alikes of their own entries', 'p2', $q$select count(*)::text from public.entry_signatures where owner_id = %1$L$q$, '1'),
      (14.1, '...the look-alike is the differently spelled one, a day apart',  'p2', $q$select place_name from public.entry_signatures where owner_id = %1$L$q$, 'The Place B Restaurant'),
      (14.2, '...the same place on a day far away stays hidden',              'p2', $q$select count(*)::text from public.entry_signatures where owner_id = %1$L and place_name = 'Place B'$q$, '0'),
      (14.3, '...another place on the same day stays hidden',                 'p2', $q$select count(*)::text from public.entry_signatures where owner_id = %1$L and place_name = 'Place Z'$q$, '0'),
      (14.4, '...and the person still sees all of their own',                 'p2', $q$select count(*)::text from public.entry_signatures where owner_id = %2$L$q$, '1'),
      (15, '...in both directions',                                           'p1', $q$select count(*)::text from public.entry_signatures where owner_id = %2$L$q$, '1'),
      (16, 'accepting one share does not mean always: the next is pending',   'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%6$L, %1$L, %2$L)$q$, '1'),
      (17, '...pending again',                                                'p2', $q$select status from public.shares where entry_id = %6$L$q$, 'pending'),
      (18, 'accept and always accept works',                                  'p2', $q$select public.accept_share(%6$L, true)::text$q$, ''),
      (19, 'the sender is now trusted',                                       'p2', $q$select count(*)::text from public.sender_trust where sender_id = %1$L$q$, '1'),
      (20, 'nobody else can see who trusts them',                             'p1', $q$select count(*)::text from public.sender_trust$q$, '0'),
      (21, 'a trusted sender''s next share arrives accepted',                 'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%7$L, %1$L, %2$L)$q$, '1'),
      (22, '...accepted',                                                     'p2', $q$select status from public.shares where entry_id = %7$L$q$, 'accepted'),
      (23, '...and announced the usual way',                                  'p2', $q$select count(*)::text from public.notifications where type = 'shared_with_you' and entry_id = %7$L$q$, '1'),
      (24, 'someone who already trusted the sender gets shares accepted',     'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%5$L, %1$L, %3$L)$q$, '1'),
      (25, '...accepted',                                                     'p3', $q$select status from public.shares where entry_id = %5$L$q$, 'accepted'),
      (25.5, 'a connection with no look-alike entries sees none of the sender''s places', 'p3', $q$select count(*)::text from public.entry_signatures where owner_id = %1$L$q$, '0'),
      (26, 'nobody can add themselves to a trusted list',                     'p2', $q$insert into public.sender_trust (recipient_id, sender_id) values (%2$L, %4$L)$q$, 'ERR:42501'),
      (27, 'declining an offer works',                                        'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%8$L, %1$L, %4$L)$q$, '1'),
      (28, '...it was an offer',                                              'p4', $q$select status from public.shares where entry_id = %8$L$q$, 'pending'),
      (29, '...decline it',                                                   'p4', $q$select public.decline_share(%8$L)::text$q$, ''),
      (30, 'a declined offer gives no access',                                'p4', $q$select count(*)::text from public.entries where id = %8$L$q$, '0'),
      (31, '...and leaves no offer in the bell',                              'p4', $q$select count(*)::text from public.notifications where type = 'share_request'$q$, '0'),
      (32, '...and cannot be pushed back by sharing it again',                'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%8$L, %1$L, %4$L)$q$, 'ERR:23505'),
      (33, 'declining and blocking works',                                    'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%5$L, %1$L, %4$L)$q$, '1'),
      (34, '...decline and block',                                            'p4', $q$select public.decline_share(%5$L, true)::text$q$, ''),
      (35, '...the sender is on the block list',                              'p4', $q$select count(*)::text from public.blocks where blocked_id = %1$L$q$, '1'),
      (36, '...and cannot offer anything more',                               'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%6$L, %1$L, %4$L)$q$, 'ERR:42501'),
      (37, 'hiding an accepted share works (it is a silent decline)',         'p2', $q$select public.decline_share(%7$L)::text$q$, ''),
      (38, '...it is gone from view',                                         'p2', $q$select count(*)::text from public.entries where id = %7$L$q$, '0'),
      (39, '...and cannot be pushed back',                                    'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%7$L, %1$L, %2$L)$q$, 'ERR:23505'),
      (40, 'accepting with nothing waiting is refused',                       'p2', $q$select public.accept_share(%6$L)::text$q$, 'ERR:P0002'),
      (41, 'nobody else can accept an offer that is not theirs',              '10', $q$select public.accept_share(%8$L)::text$q$, 'ERR:P0002'),
      (42, 'the signed-out cannot accept',                                    'anon', $q$select public.accept_share(%8$L)::text$q$, 'ERR:42501'),
      (43, 'muting a sender ends "always accept"',                            'p2', $q$select public.block_user(%1$L, 'mute')::text$q$, ''),
      (44, '...it is gone from the trusted list',                             'p2', $q$select count(*)::text from public.sender_trust$q$, '0'),
      (45, 'a muted sender can still offer, silently',                        'p1', $q$insert into public.shares (entry_id, shared_by, shared_with) values (%8$L, %1$L, %2$L)$q$, '1'),
      (46, '...with nothing in the bell',                                     'p2', $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %8$L$q$, '0'),
      (47, 'unmuting brings the waiting offer to notice',                     'p2', $q$delete from public.blocks where blocked_id = %1$L$q$, '1'),
      (48, '...it is in the bell now',                                        'p2', $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %8$L$q$, '1'),
      (49, 'blocking a trusted sender ends the trust and removes the shares', 'p3', $q$select public.block_user(%1$L)::text$q$, ''),
      (50, '...nothing of theirs is left',                                    'p3', $q$select count(*)::text from public.shares$q$, '0'),
      (51, '...and no trust',                                                 'p3', $q$select count(*)::text from public.sender_trust$q$, '0')
    ) as t(seq, name, who, stmt, want) order by seq loop
      v_sql := case when left(v_chk.stmt, 6) in ('select', 'insert', 'update', 'delete') and left(v_chk.stmt, 6) = 'select'
                    then format(v_chk.stmt, p1, p2, p3, p4, m1, m2, m3, m4, m5, z)
                    else 'with u as (' || format(v_chk.stmt, p1, p2, p3, p4, m1, m2, m3, m4, m5, z) || ' returning 1) select count(*)::text from u' end;
      v_rep := v_rep || test_harness.line('accept-first: ' || v_chk.name,
        case when v_chk.who = 'anon' then test_harness.as_user(null, 'anon', v_sql)
             else test_harness.as_user(case v_chk.who when 'p1' then p1 when 'p2' then p2 when 'p3' then p3 when 'p4' then p4 when '10' then z end, 'authenticated', v_sql) end,
        v_chk.want);
    end loop;

    -- ---------- shape of the catalog (only true after migration 023) ----------
    select count(*) into v_n from pg_policies
     where schemaname = 'public'
       and regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
             '\(\s*SELECT\s+auth\.(uid|role)\(\)\s+AS\s+\w+\s*\)', '', 'gi') ~ 'auth\.(uid|role)\(\)';
    v_rep := v_rep || case when p_shape
      then test_harness.line('shape: no public policy calls auth.uid()/auth.role() bare', v_n::text, '0')
      else 'INFO  shape: policies still calling auth.uid()/auth.role() bare = ' || v_n || E' (expected 0 after 023)\n' end;

    select count(*) into v_n from pg_indexes
     where schemaname = 'public' and indexname in (
       'shares_shared_with_entry_idx','shares_entry_idx','shares_shared_by_idx','entries_owner_updated_idx',
       'entries_trip_idx','notifications_user_created_idx','notifications_entry_idx','notifications_other_entry_idx',
       'notifications_other_user_idx','reactions_user_idx','invites_invited_by_idx','invites_claimed_by_idx',
       'invites_entry_idx','trips_owner_idx','user_roles_granted_by_idx','wishlist_entry_idx');
    v_rep := v_rep || case when p_shape
      then test_harness.line('shape: all 16 new indexes exist', v_n::text, '16')
      else 'INFO  shape: new indexes present = ' || v_n || E' (expected 16 after 023)\n' end;

    raise exception 'UNDO_MATRIX';   -- throw the throw-away people away
  exception when others then
    if sqlerrm <> 'UNDO_MATRIX' then
      v_rep := v_rep || 'FAIL  matrix crashed: ' || sqlerrm || E'\n';
    end if;
  end;
  return v_rep;
end
$m$;


-- Speed on synthetic volume: people and entries are created inside a
-- sub-transaction that is rolled back, so the beta data is never touched.
create or replace function test_harness.explain_as(p_uid uuid, p_sql text) returns text
language plpgsql as $x$
declare r record; v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
  for i in 1..2 loop            -- run twice, keep the second (warm) run
    v := '';
    for r in execute 'explain (analyze, costs off, timing on, summary on) ' || p_sql loop
      v := v || r."QUERY PLAN" || E'\n';
    end loop;
  end loop;
  execute 'reset role';
  return v;
end
$x$;

create or replace function test_harness.perf(p_label text, p_users int default 600, p_entries int default 12000) returns text
language plpgsql as $y$
declare
  v_rep text := E'--- ' || p_label || E' ---\n';
  u0 uuid;
  n_e int;
  n_s int;
begin
  perform test_harness.assert_beta();
  begin
    create temp table t_pu (n int primary key, id uuid not null);
    insert into t_pu select g, ('c0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, p_users) g;
    insert into auth.users (id) select id from t_pu;
    insert into public.entries (owner_id, status, food, place_name, rating, ate_on, updated_at)
      select u.id, 'complete', 'dish ' || g, 'place ' || (g % 400), 1 + (g % 5), current_date - (g % 900), now() - make_interval(mins => g)
        from generate_series(1, p_entries) g join t_pu u on u.n = 1 + (g % p_users);
    insert into public.shares (entry_id, shared_by, shared_with)
      select e.id, e.owner_id, p.id
        from (select id, owner_id, row_number() over (order by id) rn from public.entries where owner_id in (select id from t_pu)) e
        join t_pu p on p.n = 1 + ((e.rn * 7) % p_users)
       where e.rn % 5 = 0 and p.id <> e.owner_id;
    analyze public.entries;
    analyze public.shares;
    select id into u0 from t_pu where n = 1;
    select count(*) into n_e from public.entries;
    select count(*) into n_s from public.shares;
    v_rep := v_rep || 'DATA: entries=' || n_e || ' shares=' || n_s || E'\n';
    v_rep := v_rep || E'journal list (select * from entries order by updated_at desc):\n'
      || test_harness.explain_as(u0, 'select * from public.entries order by updated_at desc');
    v_rep := v_rep || E'journal list, owner filter added:\n'
      || test_harness.explain_as(u0, format('select * from public.entries where owner_id = %L order by updated_at desc', u0));
    v_rep := v_rep || E'shares list:\n'
      || test_harness.explain_as(u0, 'select * from public.shares');
    raise exception 'UNDO_PERF';
  exception when others then
    if sqlerrm <> 'UNDO_PERF' then
      v_rep := v_rep || 'FAIL  perf crashed: ' || sqlerrm || E'\n';
    end if;
  end;
  return v_rep;
end
$y$;

revoke all on schema test_harness from public, anon, authenticated;
revoke all on all functions in schema test_harness from public, anon, authenticated;
