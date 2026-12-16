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
-- After ANY edit: python3 scripts/harness_stamp.py --write, then install the file here again. CI does not rely on
-- the installed copy (it installs this file inside its own rolled-back transaction), but recording a beta pass does.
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

-- The same, as a person whose session carries the given assurance level in its token: 'aal1' (password only) or 'aal2' (password and
-- the code from an authenticator app). Migration 047.
create or replace function test_harness.as_user_aal(p_uid uuid, p_role text, p_aal text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role, 'aal', p_aal)::text, true);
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

-- The content stamp of this file (python3 scripts/harness_stamp.py --write keeps it current). run_matrix() prints it
-- on its first line, so a report says which version of the kit produced it, and CI / record_beta_pass.py refuse a
-- report made by a different one (audit item 8.9: the copy installed on the beta stage can silently go stale).
create or replace function test_harness.kit_stamp() returns text
language sql immutable as $k$ select 'sha256:6dab09ada920ffc4'::text $k$;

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
  v_rep  text := 'INFO  test kit ' || test_harness.kit_stamp() || E'\n';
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
  k1  constant uuid := 'a4000000-0000-4000-8000-000000000001';
  k2  constant uuid := 'a4000000-0000-4000-8000-000000000002';
  k3  constant uuid := 'a4000000-0000-4000-8000-000000000003';
  k4  constant uuid := 'a4000000-0000-4000-8000-000000000004';
  k5  constant uuid := 'a4000000-0000-4000-8000-000000000005';
  k6  constant uuid := 'a4000000-0000-4000-8000-000000000006';
  k7  constant uuid := 'a4000000-0000-4000-8000-000000000007';
  k8  constant uuid := 'a4000000-0000-4000-8000-000000000008';
  k9  constant uuid := 'a4000000-0000-4000-8000-000000000009';
  k10 constant uuid := 'a4000000-0000-4000-8000-000000000010';
  k11 constant uuid := 'a4000000-0000-4000-8000-000000000011';
  k12 constant uuid := 'a4000000-0000-4000-8000-000000000012';
  kx  constant uuid := 'a4000000-0000-4000-8000-000000000013';
  kz  constant uuid := 'a4000000-0000-4000-8000-000000000014';
  ke1 constant uuid := 'e4000000-0000-4000-8000-000000000001';
  ke2 constant uuid := 'e4000000-0000-4000-8000-000000000002';
  ki1 constant uuid := 'f4000000-0000-4000-8000-000000000001';
  ki2 constant uuid := 'f4000000-0000-4000-8000-000000000002';
  ki3 constant uuid := 'f4000000-0000-4000-8000-000000000003';
  ki4 constant uuid := 'f4000000-0000-4000-8000-000000000004';
  ki5 constant uuid := 'f4000000-0000-4000-8000-000000000005';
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
      || test_harness.line('directory: a signed-in person lists only themselves and their connections', test_harness.as_user(b, 'authenticated', v_dir), '2')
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
           $q$select count(*)::text from public.admin_last_job_runs() where triggered_by = 'cron' and started_at = now()$q$), '1')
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

    -- Migration 018 meant to block NEW shares to a paused account, but its check could not see the recipient's
    -- profile and never refused anyone. Migration 040 moved the check into the recipient guard (audit 17.1).
    update public.profiles set account_paused = true where id = d;
    v_rep := v_rep
      || test_harness.line('shares: a new share to a paused account is refused at the database', test_harness.as_user(a, 'authenticated',
           format($q$with i as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from i$q$, e2, a, d)), 'ERR:42501');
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
      -- From migration 035 the admin's table decides the daily allowance, not the number the proxy passes.
      if to_regclass('public.rate_limits') is not null then
        update public.rate_limits set per_day = 3 where key = 'ai_per_day';
      end if;
      v_rep := v_rep
        || test_harness.line('ai cap: 1st call is counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '1')
        || test_harness.line('ai cap: 2nd call is counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '2')
        || test_harness.line('ai cap: 3rd call (the last slot) is allowed', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'true')
        || test_harness.line('ai cap: 4th call is refused', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'false')
        || test_harness.line('ai cap: a refused call is not counted', test_harness.as_user(a, 'authenticated', $q$select public.ai_take_slot(3)->>'used'$q$), '3')
        || test_harness.line('ai cap: another person has their own allowance', test_harness.as_user(b, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'true')
        || test_harness.line('ai cap: the number the caller passes decides only before 035 (a limit of 0 allows nothing); after it, the table does',
             test_harness.as_user(c, 'authenticated', $q$select public.ai_take_slot(0)->>'ok'$q$),
             case when to_regclass('public.rate_limits') is not null then 'true' else 'false' end);
      if to_regclass('public.rate_limits') is not null then
        update public.rate_limits set per_day = 5000 where key = 'ai_per_day';
      end if;
      v_rep := v_rep
        || test_harness.line('ai cap: a huge limit is clamped to 1000', test_harness.as_user(c, 'authenticated', $q$select public.ai_take_slot(1000000)->>'limit'$q$), '1000');
      if to_regclass('public.rate_limits') is not null then
        update public.rate_limits set per_day = 3 where key = 'ai_per_day';
      end if;
      v_rep := v_rep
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
      -- From 036 a report needs an accepted share between the two people (the look-alike must be visible to the
      -- reporter); it is removed again at the end of this block so later checks see the same data as before.
      if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'notifications_one_nudge') then
        insert into public.shares (entry_id, shared_by, shared_with, status) values (e3, d, a, 'accepted');
      end if;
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
      delete from public.shares where entry_id = e3 and shared_with = a and shared_by = d;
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
      ('a notification of an unknown type is refused (036: by the insert rule, with the table check behind it)', $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'bogus', 'x')$q$, 'ERR:42501'),
      ('a notification with an unknown status is refused', $q$insert into public.notifications (user_id, type, message, status) values (auth.uid(), 'nudge_month', 'x', 'weird')$q$, 'ERR:23514'),
      ('a notification message of 2001 characters is refused', $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'nudge_month', repeat('x', 2001))$q$, 'ERR:23514'),
      ('an ordinary notification is accepted',          $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'nudge_month', 'x')$q$, '1'),
      ('a person cannot create a system notification (entry-transferred) for themselves (036)', $q$insert into public.notifications (user_id, type, message) values (auth.uid(), 'entry_transferred', 'x')$q$, 'ERR:42501'),
      ('an invite on an unknown channel is refused',    $q$insert into public.invites (invited_email, invited_by, channel) values ('c@example.com', auth.uid(), 'carrier-pigeon')$q$, 'ERR:23514'),
      ('an invite with an unknown status is refused',   $q$insert into public.invites (invited_email, invited_by, status) values ('d@example.com', auth.uid(), 'x')$q$, 'ERR:23514'),
      ('an ordinary text-message invite is accepted',   $q$insert into public.invites (invited_phone, invited_by, channel) values ('+15551234567', auth.uid(), 'sms')$q$, '1'),
      ('a trip that ends before it starts is refused',  $q$insert into public.trips (owner_id, name, starts_on, ends_on) values (auth.uid(), 'T', date '2026-05-10', date '2026-05-01')$q$, 'ERR:23514'),
      ('a normal trip is accepted',                     $q$insert into public.trips (owner_id, name, starts_on, ends_on) values (auth.uid(), 'T', date '2026-05-01', date '2026-05-10')$q$, '1'),
      ('a trip name of 201 characters is refused',      $q$insert into public.trips (owner_id, name) values (auth.uid(), repeat('x', 201))$q$, 'ERR:23514'),
      ('a profile name of 101 characters is refused',   $q$update public.profiles set name = repeat('x', 101) where id = auth.uid()$q$, 'ERR:23514'),
      ('a profile name of 100 characters is accepted',  $q$update public.profiles set name = repeat('x', 100) where id = auth.uid()$q$, '1'),
      ('a birthday before 1900 is saved without its year, not refused (051)', $q$update public.profiles set birthday = date '1800-01-01' where id = auth.uid()$q$, '1'),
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
      (20, 'after an unblock the person stays hidden until they connect again', 'd',  $q$select count(*)::text from public.profile_directory where id = %3$L$q$, '0'),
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

    -- ---------- connections only, invitations as offers (034) ----------
    -- Before 034 every signed-in person could read every other person's name, avatar and id. Setup, as the
    -- database owner: k1 (established) shared an entry with k3 (accepted) and offered it to k2 (waiting);
    -- k4 and kz are strangers; k1 muted k5; k6 blocked k1 while an accepted share is still on record;
    -- k7 always accepts k1. Invitations: k8 follows a link, k9 blocked k1, k10 always accepts k1, k11 has a
    -- confirmed email and k12 an unconfirmed one (both addressed by email).
    insert into auth.users (id) values (k1), (k2), (k3), (k4), (k5), (k6), (k7), (k8), (k9), (k10), (kx), (kz);
    insert into auth.users (id, email, email_confirmed_at) values
      (k11, 'k11@invite.test', now()), (k12, 'k12@invite.test', null);
    update public.profiles set created_at = now() - interval '3 days' where id in (k1, kx);
    insert into public.entries (id, owner_id, status, food, place_name, ate_on) values
      (ke1, k1, 'complete', 'secret dish k', 'Place K', current_date),
      (ke2, kx, 'complete', 'dish kx', 'Place KX', current_date);
    insert into public.shares (entry_id, shared_by, shared_with) values (ke1, k1, k3), (ke1, k1, k6);
    perform set_config('bb.offer', '1', true);
    insert into public.shares (entry_id, shared_by, shared_with) values (ke1, k1, k2);
    perform set_config('bb.offer', '0', true);
    insert into public.blocks (blocker_id, blocked_id, kind) values (k1, k5, 'mute'), (k6, k1, 'block'), (k9, k1, 'block');
    insert into public.sender_trust (recipient_id, sender_id) values (k7, k1), (k10, k1);
    insert into public.invites (id, invited_by, entry_id, invited_phone, channel) values
      (ki1, k1, ke1, '+15550000001', 'sms'), (ki2, k1, ke1, '+15550000002', 'sms'), (ki3, k1, ke1, '+15550000003', 'sms');
    insert into public.invites (id, invited_by, entry_id, invited_email) values
      (ki4, k1, ke1, 'k11@invite.test'), (ki5, k1, ke1, 'k12@invite.test');
    -- Positional arguments: 1=k1 2=k2 3=k3 4=k4 5=k5 6=k6 7=k7 8=k8 9=k9 10=k10 11=k11 12=k12 13=ke1
    --   14=ki1 15=ki2 16=ki3 17=ki4 18=ki5 19=kx 20=ke2.
    for v_chk in select * from (values
      (1,  'a stranger sees only themselves in the directory',               'k4',  $q$select count(*)::text from public.profile_directory$q$, '1'),
      (2,  '...and cannot look anyone up by id',                             'k4',  $q$select count(*)::text from public.profile_directory where id = %1$L$q$, '0'),
      (3,  'a person sees someone they share with',                          'k1',  $q$select count(*)::text from public.profile_directory where id = %3$L$q$, '1'),
      (4,  '...and is seen by them',                                         'k3',  $q$select count(*)::text from public.profile_directory where id = %1$L$q$, '1'),
      (5,  'a person with an offer waiting sees who is offering',            'k2',  $q$select count(*)::text from public.profile_directory where id = %1$L$q$, '1'),
      (6,  'the sender does not see a person who has not answered yet',      'k1',  $q$select count(*)::text from public.profile_directory where id = %2$L$q$, '0'),
      (7,  'a person they muted is still listed, so the mute can be undone', 'k1',  $q$select count(*)::text from public.profile_directory where id = %5$L$q$, '1'),
      (8,  'someone who blocked you stays hidden from you, share on record or not', 'k1', $q$select count(*)::text from public.profile_directory where id = %6$L$q$, '0'),
      (9,  '...while the blocker still sees the person they blocked',        'k6',  $q$select count(*)::text from public.profile_directory where id = %1$L$q$, '1'),
      (10, 'a person they always accept is listed',                          'k7',  $q$select count(*)::text from public.profile_directory where id = %1$L$q$, '1'),
      (11, 'the signed-out cannot read the directory',                       'anon', $q$select count(*)::text from public.profile_directory$q$, 'ERR:42501'),
      (12, 'the visibility helper answers only about the caller''s own relationships', 'k4', $q$select public.bb_can_see_person(%1$L)::text$q$, 'false'),
      (20, 'following an invitation makes an offer, not access',             'k8',  $q$select share_status from public.claim_pending_invites(%14$L)$q$, 'pending'),
      (21, '...the entry stays unreadable',                                  'k8',  $q$select count(*)::text from public.entries where id = %13$L$q$, '0'),
      (22, '...an offer reaches their bell',                                 'k8',  $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %13$L$q$, '1'),
      (23, '...naming the sender and nothing about the dish',                'k8',  $q$select count(*)::text from public.notifications where type = 'share_request' and entry_id = %13$L and message not like '%%secret%%'$q$, '1'),
      (24, '...the inviter does not see them until they accept',             'k1',  $q$select count(*)::text from public.profile_directory where id = %8$L$q$, '0'),
      (25, '...but sees that the invitation was followed',                   'k1',  $q$select status from public.invites where id = %14$L$q$, 'claimed'),
      (26, 'accepting the offer works',                                      'k8',  $q$select public.accept_share(%13$L)::text$q$, ''),
      (27, '...and lets them read the entry',                                'k8',  $q$select count(*)::text from public.entries where id = %13$L$q$, '1'),
      (28, '...and the inviter now sees them',                               'k1',  $q$select count(*)::text from public.profile_directory where id = %8$L$q$, '1'),
      (29, 'an invitation to someone who blocked the sender makes nothing',  'k9',  $q$select coalesce(share_status, 'none') from public.claim_pending_invites(%15$L)$q$, 'none'),
      (30, '...no share is created',                                         'k9',  $q$select count(*)::text from public.shares where shared_with = %9$L$q$, '0'),
      (31, 'someone who always accepts the sender gets the share accepted',  'k10', $q$select share_status from public.claim_pending_invites(%16$L)$q$, 'accepted'),
      (32, '...and can read it',                                             'k10', $q$select count(*)::text from public.entries where id = %13$L$q$, '1'),
      (33, 'an invitation to a confirmed email arrives as an offer after sign-in', 'k11', $q$select share_status from public.claim_pending_invites()$q$, 'pending'),
      (34, 'an unconfirmed email collects nothing',                          'k12', $q$select count(*)::text from public.claim_pending_invites()$q$, '0'),
      (35, 'an invitation already followed cannot be followed again',        'k4',  $q$select count(*)::text from public.claim_pending_invites(%14$L)$q$, '0'),
      (36, 'the signed-out cannot follow invitations',                       'anon', $q$select count(*)::text from public.claim_pending_invites(%14$L)$q$, 'ERR:42501'),
      (40, 'an established account can invite 20 new people at once',        'kx',  $q$insert into public.invites (invited_by, invited_phone, channel) select %19$L, '+1555010' || lpad(g::text, 4, '0'), 'sms' from generate_series(1, 20) g$q$, '20'),
      (41, '...but not a 21st',                                              'kx',  $q$insert into public.invites (invited_by, invited_phone, channel) values (%19$L, '+15550109999', 'sms')$q$, 'ERR:54000'),
      (42, '...inviting someone already invited today does not count',       'kx',  $q$insert into public.invites (invited_by, entry_id, invited_phone, channel) values (%19$L, %20$L, '+15550100001', 'sms')$q$, '1'),
      (43, 'a brand-new account can invite 5 new people',                    'k4',  $q$insert into public.invites (invited_by, invited_phone, channel) select %4$L, '+1555020' || lpad(g::text, 4, '0'), 'sms' from generate_series(1, 5) g$q$, '5'),
      (44, '...but not a sixth',                                             'k4',  $q$insert into public.invites (invited_by, invited_phone, channel) values (%4$L, '+15550209999', 'sms')$q$, 'ERR:54000'),
      (45, 'six new people in a single request cannot slip past the limit',  'k3',  $q$insert into public.invites (invited_by, invited_phone, channel) select %3$L, '+1555030' || lpad(g::text, 4, '0'), 'sms' from generate_series(1, 6) g$q$, 'ERR:54000')
    ) as t(seq, name, who, stmt, want) order by seq loop
      v_sql := case when left(v_chk.stmt, 6) = 'select'
                    then format(v_chk.stmt, k1, k2, k3, k4, k5, k6, k7, k8, k9, k10, k11, k12, ke1, ki1, ki2, ki3, ki4, ki5, kx, ke2)
                    else 'with u as (' || format(v_chk.stmt, k1, k2, k3, k4, k5, k6, k7, k8, k9, k10, k11, k12, ke1, ki1, ki2, ki3, ki4, ki5, kx, ke2) || ' returning 1) select count(*)::text from u' end;
      v_rep := v_rep || test_harness.line('connections: ' || v_chk.name,
        case when v_chk.who = 'anon' then test_harness.as_user(null, 'anon', v_sql)
             else test_harness.as_user(case v_chk.who when 'k1' then k1 when 'k2' then k2 when 'k3' then k3 when 'k4' then k4
                                         when 'k6' then k6 when 'k7' then k7 when 'k8' then k8 when 'k9' then k9
                                         when 'k10' then k10 when 'k11' then k11 when 'k12' then k12 when 'kx' then kx end,
                                       'authenticated', v_sql) end,
        v_chk.want);
    end loop;

    -- No open reads: a person with no connection and no data of their own (kz) must see NOTHING of anyone
    -- else in any table or view a signed-in person can read. Their own profile and directory row are the
    -- only things they are allowed to find. A table added later without a rule shows up here as a FAIL.
    for v_chk in select c.relname from pg_class c
                  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
                    and has_table_privilege('authenticated', c.oid, 'select')
                    -- the knowledge graph's reference data (058, 059) is readable by every signed-in person on purpose: it names no person.
                    -- kg_checks() proves that, and what a stranger may and may not see of venues. (They hold nothing on a masked copy, and rows once real data is loaded.)
                    and c.relname not in ('kg_sources', 'canonical_ingredients', 'canonical_dishes', 'dish_ingredients', 'dish_components', 'dish_aliases', 'kg_dish_terms', 'kg_cuisines', 'venues', 'venue_menu_items')
                  order by c.relname loop
      v_rep := v_rep || test_harness.line('open reads: a stranger sees nothing of anyone else in ' || v_chk.relname,
        test_harness.as_user(kz, 'authenticated', format('select count(*)::text from public.%I', v_chk.relname)),
        case when v_chk.relname in ('profile_directory', 'profiles') then '1' else '0' end);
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

    -- ---------- per-person speed limits and the admin page that sets them (035) ----------
    -- Fresh people so nothing earlier in this matrix has used their allowance, and low numbers so the checks are
    -- quick; the originals come back with the rollback at the end.
    if to_regclass('public.rate_limits') is not null then
      declare
        r1  constant uuid := 'a5000000-0000-4000-8000-000000000001';
        r2  constant uuid := 'a5000000-0000-4000-8000-000000000002';
        r3  constant uuid := 'a5000000-0000-4000-8000-000000000003';
        r4  constant uuid := 'a5000000-0000-4000-8000-000000000004';
        r5  constant uuid := 'a5000000-0000-4000-8000-000000000005';
        fe1 constant uuid := 'e5000000-0000-4000-8000-000000000001';
        fe2 constant uuid := 'e5000000-0000-4000-8000-000000000002';
        fe3 constant uuid := 'e5000000-0000-4000-8000-000000000003';
        fe4 constant uuid := 'e5000000-0000-4000-8000-000000000004';
        fe5 constant uuid := 'e5000000-0000-4000-8000-000000000005';
      begin
        insert into auth.users (id) values (r1), (r2), (r3), (r4), (r5);
        update public.profiles set name = 'R-' || right(id::text, 1) where id in (r1, r2, r3, r4, r5);
        insert into public.entries (id, owner_id, status, food) values
          (fe1, r1, 'complete', 'rl share 1'), (fe2, r1, 'complete', 'rl share 2'), (fe3, r1, 'complete', 'rl share 3'),
          (fe4, r2, 'complete', 'rl share 4'), (fe5, r2, 'complete', 'rl share 5');
        update public.rate_limits set per_hour = 3, per_day = 10 where key = 'entries';
        update public.rate_limits set per_hour = 2, per_day = 5 where key in ('wishlist', 'trips', 'place_notes', 'events', 'offers_per_person');
        v_rep := v_rep
          -- entries: the hourly limit, a whole request, upserts, back-dated rows
          || test_harness.line('rate limits: a person can create entries up to the hourly limit', test_harness.as_user(r1, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) select gen_random_uuid(), %L, 'draft', 'rl ' || g from generate_series(1, 3) g returning 1) select count(*)::text from u$q$, r1)), '3')
          || test_harness.line('rate limits: ...but not one more', test_harness.as_user(r1, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) values (gen_random_uuid(), %L, 'draft', 'rl extra') returning 1) select count(*)::text from u$q$, r1)), 'ERR:54000')
          || test_harness.line('rate limits: one request that inserts five is refused as a whole', test_harness.as_user(r2, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) select gen_random_uuid(), %L, 'draft', 'bulk ' || g from generate_series(1, 5) g returning 1) select count(*)::text from u$q$, r2)), 'ERR:54000')
          || test_harness.line('rate limits: ...and leaves nothing behind', test_harness.as_user(r2, 'authenticated', $q$select count(*)::text from public.entries where food like 'bulk %'$q$), '0')
          || test_harness.line('rate limits: ...and does not use up the allowance', test_harness.as_user(r2, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) select gen_random_uuid(), %L, 'draft', 'ok ' || g from generate_series(1, 3) g returning 1) select count(*)::text from u$q$, r2)), '3')
          || test_harness.line('rate limits: saving an entry that already exists (autosave, an upsert) is not counted', test_harness.as_user(r1, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) select id, owner_id, status, 'edited' from public.entries where owner_id = %L and food = 'rl 1' on conflict (id) do update set food = excluded.food returning 1) select count(*)::text from u$q$, r1)), '1')
          || test_harness.line('rate limits: back-dated rows do not dodge the limit (created_at is not trusted)', test_harness.as_user(r3, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food, created_at) select gen_random_uuid(), %L, 'draft', 'old ' || g, '2020-01-01' from generate_series(1, 3) g returning 1) select count(*)::text from u$q$, r3)), '3')
          || test_harness.line('rate limits: ...the fourth back-dated row is refused', test_harness.as_user(r3, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food, created_at) values (gen_random_uuid(), %L, 'draft', 'old extra', '2020-01-01') returning 1) select count(*)::text from u$q$, r3)), 'ERR:54000')
          -- the other tables
          || test_harness.line('rate limits: want-to-try items stop at the limit (2 allowed)', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.wishlist (id, owner_id, kind, title) select gen_random_uuid(), %L, 'place', 'w' || g from generate_series(1, 2) g returning 1) select count(*)::text from u$q$, r4)), '2')
          || test_harness.line('rate limits: ...the third is refused', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.wishlist (id, owner_id, kind, title) values (gen_random_uuid(), %L, 'place', 'w3') returning 1) select count(*)::text from u$q$, r4)), 'ERR:54000')
          || test_harness.line('rate limits: trips stop at the limit (2 allowed)', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.trips (id, owner_id, name) select gen_random_uuid(), %L, 't' || g from generate_series(1, 2) g returning 1) select count(*)::text from u$q$, r4)), '2')
          || test_harness.line('rate limits: ...the third is refused', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.trips (id, owner_id, name) values (gen_random_uuid(), %L, 't3') returning 1) select count(*)::text from u$q$, r4)), 'ERR:54000')
          || test_harness.line('rate limits: place notes stop at the limit (2 new places)', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.place_notes (owner_id, place_name, note) select %L, 'p' || g, 'n' from generate_series(1, 2) g returning 1) select count(*)::text from u$q$, r4)), '2')
          || test_harness.line('rate limits: ...a third new place is refused', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.place_notes (owner_id, place_name, note) values (%L, 'p3', 'n') returning 1) select count(*)::text from u$q$, r4)), 'ERR:54000')
          || test_harness.line('rate limits: ...but editing a note that exists is not counted', test_harness.as_user(r4, 'authenticated',
               format($q$with u as (insert into public.place_notes (owner_id, place_name, note) values (%L, 'p1', 'changed') on conflict (owner_id, place_name) do update set note = excluded.note returning 1) select count(*)::text from u$q$, r4)), '1')
          || test_harness.line('rate limits: usage events over the limit are dropped silently, with no error', test_harness.as_user(r5, 'authenticated',
               format($q$with u as (insert into public.events (user_id, name) select %L, 'rl_test' from generate_series(1, 4) returning 1) select count(*)::text from u$q$, r5)), '2')
          -- the same person again and again
          || test_harness.line('rate limits: a person can share with the same other person up to the limit', test_harness.as_user(r1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) select e, %L, %L from unnest(array[%L, %L]::uuid[]) e returning 1) select count(*)::text from u$q$, r1, r5, fe1, fe2)), '2')
          || test_harness.line('rate limits: ...a third share to the same person is refused', test_harness.as_user(r1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, fe3, r1, r5)), 'ERR:54000')
          || test_harness.line('rate limits: ...another sender is unaffected', test_harness.as_user(r2, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, fe4, r2, r5)), '1')
          -- who can see and change the numbers
          || test_harness.line('rate limits: a signed-in person cannot read the table of limits', test_harness.as_user(r1, 'authenticated', $q$select count(*)::text from public.rate_limits$q$), 'ERR:42501')
          || test_harness.line('rate limits: ...nor the counters', test_harness.as_user(r1, 'authenticated', $q$select count(*)::text from public.rate_counters$q$), 'ERR:42501')
          || test_harness.line('rate limits: ...nor the change log', test_harness.as_user(r1, 'authenticated', $q$select count(*)::text from public.rate_limit_changes$q$), 'ERR:42501')
          || test_harness.line('rate limits: the counting function cannot be called from the app', test_harness.as_user(r1, 'authenticated',
               format($q$select public.bb_rate_take(%L, 'entries', '')::text$q$, r1)), 'ERR:42501')
          || test_harness.line('rate limits: an ordinary person cannot use the admin list', test_harness.as_user(r1, 'authenticated', $q$select count(*)::text from public.admin_list_rate_limits()$q$), 'ERR:42501')
          || test_harness.line('rate limits: the signed-out cannot use the admin list', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.admin_list_rate_limits()$q$), 'ERR:42501')
          || test_harness.line('rate limits: an ordinary person cannot change a limit', test_harness.as_user(r1, 'authenticated',
               $q$select public.admin_set_rate_limit('reactions', 20, 100, null, true)::text$q$), 'ERR:42501')
          || test_harness.line('rate limits: an admin sees every limit (thirteen, fifteen once the two expiry settings of 037 exist, and one more each once the place look-up limit of 066 and the error-report limit of 068 exist)', test_harness.as_user(z, 'authenticated', $q$select count(*)::text from public.admin_list_rate_limits()$q$),
               ((case when to_regprocedure('public.expire_old_invitations_and_offers()') is not null then 15 else 13 end)
                 + (case when to_regprocedure('public.place_take_slot()') is not null then 1 else 0 end)
                 + (case when to_regprocedure('public.report_client_error(text, text, text, text, text)') is not null then 1 else 0 end))::text)
          || test_harness.line('rate limits: ...with the busiest use this hour', test_harness.as_user(z, 'authenticated',
               $q$select (busiest_hour >= 3)::text from public.admin_list_rate_limits() where key = 'entries'$q$), 'true')
          -- changing, validating, resetting
          || test_harness.line('rate limits: an admin can change a limit', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('reactions', 20, 100, null, true)::text$q$), '')
          || test_harness.line('rate limits: ...and the new number shows', test_harness.as_user(z, 'authenticated',
               $q$select per_hour::text from public.admin_list_rate_limits() where key = 'reactions'$q$), '20')
          || test_harness.line('rate limits: ...and the change is logged with the old number', test_harness.as_user(z, 'authenticated',
               $q$select (old_values->>'per_hour') || '>' || (new_values->>'per_hour') from public.admin_rate_limit_changes() where key = 'reactions'$q$), '60>20')
          || test_harness.line('rate limits: an hourly number above the daily one is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('entries', 50, 10, null, true)::text$q$), 'ERR:22023')
          || test_harness.line('rate limits: zero is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('entries', 0, 10, null, true)::text$q$), 'ERR:22003')
          || test_harness.line('rate limits: an hourly number on a daily-only limit is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('reports', 5, 20, null, true)::text$q$), 'ERR:22023')
          || test_harness.line('rate limits: the AI allowance cannot be switched off', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('ai_per_day', null, 5, null, false)::text$q$), 'ERR:22023')
          || test_harness.line('rate limits: an unknown limit is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('nonsense', 1, 2, null, true)::text$q$), 'ERR:P0002')
          || test_harness.line('rate limits: an admin can reset a limit to its original numbers', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_reset_rate_limit('reactions')::text$q$), '')
          || test_harness.line('rate limits: ...back to sixty an hour', test_harness.as_user(z, 'authenticated',
               $q$select per_hour::text from public.admin_list_rate_limits() where key = 'reactions'$q$), '60')
          || test_harness.line('rate limits: ...and the reset is logged too', test_harness.as_user(z, 'authenticated',
               $q$select count(*)::text from public.admin_rate_limit_changes() where key = 'reactions'$q$), '2')
          -- switching off, and the older limits reading the same table
          || test_harness.line('rate limits: an admin can switch a limit off', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('entries', 3, 10, null, false)::text$q$), '')
          || test_harness.line('rate limits: ...and a person at the old limit can create again', test_harness.as_user(r3, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) values (gen_random_uuid(), %L, 'draft', 'while off') returning 1) select count(*)::text from u$q$, r3)), '1')
          || test_harness.line('rate limits: switched back on, the limit applies again', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('entries', 3, 10, null, true)::text$q$), '')
          || test_harness.line('rate limits: ...and the person at the limit is refused', test_harness.as_user(r3, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) values (gen_random_uuid(), %L, 'draft', 'after on') returning 1) select count(*)::text from u$q$, r3)), 'ERR:54000')
          || test_harness.line('rate limits: the new-people limit for a new account follows the table', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('new_people_shares', null, 20, 1, true)::text$q$), '')
          || test_harness.line('rate limits: ...a brand-new account may now reach only one new person', test_harness.as_user(r2, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, fe5, r2, r4)), 'ERR:54000')
          || test_harness.line('rate limits: ...and after a reset, the original five', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_reset_rate_limit('new_people_shares')::text$q$), '')
          || test_harness.line('rate limits: ...the same share goes through', test_harness.as_user(r2, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, fe5, r2, r4)), '1')
          || test_harness.line('rate limits: the AI allowance follows the table', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('ai_per_day', null, 2, null, true)::text$q$), '')
          || test_harness.line('rate limits: ...two AI requests are allowed', test_harness.as_user(r4, 'authenticated',
               $q$select (public.ai_take_slot(5)->>'ok') || (public.ai_take_slot(5)->>'ok')$q$), 'truetrue')
          || test_harness.line('rate limits: ...the third is refused, and the limit reported is the table''s', test_harness.as_user(r4, 'authenticated',
               $q$select (public.ai_take_slot(5)->>'ok') || ',' || (public.ai_take_slot(5)->>'limit')$q$), 'false,2');

        -- invitation records, and the brake that fails open
        update public.rate_limits set per_hour = 2, per_day = 5 where key = 'invites_total';
        v_rep := v_rep
          || test_harness.line('rate limits: invitation records stop at the limit (2 allowed)', test_harness.as_user(r5, 'authenticated',
               format($q$with u as (insert into public.invites (invited_by, invited_phone, channel) select %L, '+15550001111', 'sms' from generate_series(1, 2) returning 1) select count(*)::text from u$q$, r5)), '2')
          || test_harness.line('rate limits: ...a third is refused', test_harness.as_user(r5, 'authenticated',
               format($q$with u as (insert into public.invites (invited_by, invited_phone, channel) values (%L, '+15550001111', 'sms') returning 1) select count(*)::text from u$q$, r5)), 'ERR:54000');
        -- If the counting itself breaks, writes must still go through: the limit is a brake, not a gate.
        alter table public.rate_counters rename to rate_counters_off;
        v_rep := v_rep
          || test_harness.line('rate limits: if the counting breaks, a save still goes through', test_harness.as_user(r5, 'authenticated',
               format($q$with u as (insert into public.entries (id, owner_id, status, food) values (gen_random_uuid(), %L, 'draft', 'while broken') returning 1) select count(*)::text from u$q$, r5)), '1');
        alter table public.rate_counters_off rename to rate_counters;
      end;
    end if;

    -- ---------- the forged-notification route is closed (036) ----------
    if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'notifications_one_nudge') then
      declare
        q1 constant uuid := 'a6000000-0000-4000-8000-000000000001';
        q2 constant uuid := 'a6000000-0000-4000-8000-000000000002';
        q3 constant uuid := 'a6000000-0000-4000-8000-000000000003';
        m1 constant uuid := 'e6000000-0000-4000-8000-000000000001';
        m2 constant uuid := 'e6000000-0000-4000-8000-000000000002';
        m3 constant uuid := 'e6000000-0000-4000-8000-000000000003';
        n1 constant uuid := 'e6000000-0000-4000-8000-000000000011';
        n2 constant uuid := 'e6000000-0000-4000-8000-000000000012';
        n3 constant uuid := 'e6000000-0000-4000-8000-000000000013';
        w1 constant uuid := 'e6000000-0000-4000-8000-000000000021';
      begin
        insert into auth.users (id) values (q1), (q2), (q3);
        update public.profiles set name = 'Q-' || right(id::text, 1) where id in (q1, q2, q3);
        insert into public.entries (id, owner_id, status, food, place_name, ate_on) values
          (m1, q1, 'complete', 'q1 meal 1', 'Place Q', current_date), (m2, q1, 'complete', 'q1 meal 2', 'Place Q', current_date),
          (m3, q1, 'complete', 'q1 meal 3', 'Place Q', current_date),
          (n1, q2, 'complete', 'q2 PRIVATE 1', 'Place Q', current_date), (n2, q2, 'complete', 'q2 PRIVATE 2', 'Place Q', current_date),
          (n3, q2, 'complete', 'q2 PRIVATE 3', 'Place Q', current_date),
          (w1, q3, 'complete', 'q3 meal', 'Place Q', current_date);
        -- q1 and q2 are connected (an accepted share of one entry); q3 is a stranger to both
        insert into public.shares (entry_id, shared_by, shared_with, status) values (n1, q2, q1, 'accepted');
        update public.rate_limits set per_hour = 2, per_day = 5 where key = 'duplicate_reports';
        v_rep := v_rep
          || test_harness.line('036: a person cannot forge a "possible duplicate" notice for themselves', test_harness.as_user(q3, 'authenticated',
               format($q$with i as (insert into public.notifications (user_id, type, entry_id, other_user_id, other_entry_id, message) values (%L, 'possible_duplicate_unshared', %L, %L, %L, 'forged') returning 1) select count(*)::text from i$q$, q3, w1, q2, n2)), 'ERR:42501')
          || test_harness.line('036: ...nor a "shared with you" or "share request" notice', test_harness.as_user(q3, 'authenticated',
               format($q$with i as (insert into public.notifications (user_id, type, message) values (%L, 'share_request', 'forged') returning 1) select count(*)::text from i$q$, q3)), 'ERR:42501')
          || test_harness.line('036: the forged route to a stranger''s entry stays shut (no matching notice)', test_harness.as_user(q3, 'authenticated',
               format($q$select public.resolve_duplicate_by_removing_mine(%L, %L, true)::text$q$, w1, n2)), 'ERR:P0001')
          || test_harness.line('036: ...and the stranger''s entry stays unreadable', test_harness.as_user(q3, 'authenticated',
               format($q$select count(*)::text from public.entries where id = %L$q$, n2)), '0')
          || test_harness.line('036: a person can still create their own reminder', test_harness.as_user(q1, 'authenticated',
               format($q$with i as (insert into public.notifications (user_id, type, message) values (%L, 'nudge_week', 'x') returning 1) select count(*)::text from i$q$, q1)), '1')
          || test_harness.line('036: ...but not the same reminder twice', test_harness.as_user(q1, 'authenticated',
               format($q$with i as (insert into public.notifications (user_id, type, message) values (%L, 'nudge_week', 'x') returning 1) select count(*)::text from i$q$, q1)), 'ERR:23505')
          || test_harness.line('036: a person can mark their own notification done', test_harness.as_user(q1, 'authenticated',
               format($q$with u as (update public.notifications set status = 'actioned' where user_id = %L and type = 'nudge_week' returning 1) select count(*)::text from u$q$, q1)), '1')
          || test_harness.line('036: ...but cannot change its kind afterwards', test_harness.as_user(q1, 'authenticated',
               format($q$with u as (update public.notifications set type = 'possible_duplicate_unshared' where user_id = %L returning 1) select count(*)::text from u$q$, q1)), 'ERR:42501')
          || test_harness.line('036: ...nor its entry links', test_harness.as_user(q1, 'authenticated',
               format($q$with u as (update public.notifications set other_entry_id = %L where user_id = %L returning 1) select count(*)::text from u$q$, n2, q1)), 'ERR:42501')
          -- the duplicate report itself
          || test_harness.line('036: a duplicate report of an unknown kind is refused', test_harness.as_user(q1, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'shared_with_you', 'm')::text$q$, m1, q2, n1)), 'ERR:22023')
          || test_harness.line('036: ...and one with a message over 500 characters', test_harness.as_user(q1, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', repeat('x', 501))::text$q$, m1, q2, n1)), 'ERR:22001')
          || test_harness.line('036: ...and one with no message', test_harness.as_user(q1, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', null)::text$q$, m1, q2, n1)), 'ERR:22001')
          || test_harness.line('036: ...and one aimed at the caller''s own entry', test_harness.as_user(q1, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')::text$q$, m1, q1, m2)), 'ERR:22023')
          || test_harness.line('036: a stranger cannot put a notice in anyone''s bell', test_harness.as_user(q3, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')::text$q$, w1, q2, n2)), 'ERR:42501')
          || test_harness.line('036: ...and nothing reached the bell', test_harness.as_user(q2, 'authenticated', format($q$select count(*)::text from public.notifications where other_user_id = %L$q$, q3)), '0')
          || test_harness.line('036: a connected person can report a look-alike', test_harness.as_user(q1, 'authenticated',
               format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, m1, q2, n1)), 'ok')
          || test_harness.line('036: ...and the other person is told', test_harness.as_user(q2, 'authenticated', format($q$select count(*)::text from public.notifications where type = 'possible_duplicate' and entry_id = %L and other_entry_id = %L$q$, n1, m1)), '1')
          || test_harness.line('036: a second report is allowed', test_harness.as_user(q1, 'authenticated',
               format($q$select 'ok' from (select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')) x$q$, m2, q2, n2)), 'ok')
          || test_harness.line('036: ...a third is stopped by the duplicate-report limit (2 an hour here)', test_harness.as_user(q1, 'authenticated',
               format($q$select public.report_possible_duplicate(%L, %L, %L, 'possible_duplicate', 'm')::text$q$, m3, q2, n3)), 'ERR:54000');
      end;
    end if;

    -- ---------- invitations and waiting shares expire; the moment a row was made is the database's to say (037) ----------
    -- The matrix runs in one transaction, so time does not pass: rows are made the normal way and then aged by the
    -- database owner (an UPDATE of created_at, which the owner may do and a signed-in person may not).
    if to_regprocedure('public.expire_old_invitations_and_offers()') is not null then
      declare
        w1  constant uuid := 'a7000000-0000-4000-8000-000000000001';   -- the sender (an established account)
        w2  constant uuid := 'a7000000-0000-4000-8000-000000000002';   -- offer 59 days old
        w3  constant uuid := 'a7000000-0000-4000-8000-000000000003';   -- offer 61 days old
        w4  constant uuid := 'a7000000-0000-4000-8000-000000000004';   -- offer 61 days old
        w5  constant uuid := 'a7000000-0000-4000-8000-000000000005';   -- offer 10 days old
        w6  constant uuid := 'a7000000-0000-4000-8000-000000000006';   -- two offers: 10 and 61 days old
        w7  constant uuid := 'a7000000-0000-4000-8000-000000000007';   -- offer 100 days old
        w8  constant uuid := 'a7000000-0000-4000-8000-000000000008';   -- accepted share, 100 days old
        w9  constant uuid := 'a7000000-0000-4000-8000-000000000009';   -- declined share, 100 days old
        w10 constant uuid := 'a7000000-0000-4000-8000-000000000010';   -- confirmed email, invited 29 days ago
        w11 constant uuid := 'a7000000-0000-4000-8000-000000000011';   -- confirmed email, invited 31 days ago
        w12 constant uuid := 'a7000000-0000-4000-8000-000000000012';   -- follows a link 29 days old
        w13 constant uuid := 'a7000000-0000-4000-8000-000000000013';   -- follows a link 31 days old
        w14 constant uuid := 'a7000000-0000-4000-8000-000000000014';   -- follows a link 100 days old; also a brand-new account
        w15 constant uuid := 'a7000000-0000-4000-8000-000000000015';
        sx1 constant uuid := 'e7000000-0000-4000-8000-000000000001';
        sx2 constant uuid := 'e7000000-0000-4000-8000-000000000002';
        sx3 constant uuid := 'e7000000-0000-4000-8000-000000000003';
        fi1 constant uuid := 'f7000000-0000-4000-8000-000000000001';   -- link, 29 days
        fi2 constant uuid := 'f7000000-0000-4000-8000-000000000002';   -- link, 31 days
        fi3 constant uuid := 'f7000000-0000-4000-8000-000000000003';   -- link, 100 days
        fi4 constant uuid := 'f7000000-0000-4000-8000-000000000004';   -- email w10, 29 days
        fi5 constant uuid := 'f7000000-0000-4000-8000-000000000005';   -- email w11, 31 days
        fi6 constant uuid := 'f7000000-0000-4000-8000-000000000006';   -- already followed, 100 days
        v_got  text;
        v_res  jsonb;
        v_res2 jsonb;
      begin
        -- The owner's setup steps run as no one in particular (earlier blocks leave the last person's identity behind).
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (w1), (w2), (w3), (w4), (w5), (w6), (w7), (w8), (w9), (w12), (w13), (w14), (w15);
        insert into auth.users (id, email, email_confirmed_at) values
          (w10, 'w10@expiry.test', now()), (w11, 'w11@expiry.test', now());
        update public.profiles set name = 'W-' || right(id::text, 2)
         where id in (w1, w2, w3, w4, w5, w6, w7, w8, w9, w10, w11, w12, w13, w14, w15);
        update public.profiles set created_at = now() - interval '3 days' where id = w1;
        update public.rate_limits set per_hour = 1000, per_day = 10000 where key in ('entries', 'invites_total');
        insert into public.entries (id, owner_id, status, food, place_name, ate_on) values
          (sx1, w1, 'complete', 'expiry dish 1', 'Place W', current_date),
          (sx2, w1, 'complete', 'expiry dish 2', 'Place W', current_date),
          (sx3, w14, 'complete', 'expiry dish 3', 'Place W', current_date);
        -- an accepted and a declined share, written by the owner
        insert into public.shares (entry_id, shared_by, shared_with) values (sx1, w1, w8), (sx1, w1, w9);
        update public.shares set status = 'declined' where shared_with = w9;
        -- invitations written by the owner keep the date they are given (a signed-in person's would not)
        insert into public.invites (id, invited_by, entry_id, invited_phone, channel, created_at) values
          (fi1, w1, sx1, '+15557000001', 'sms', now() - interval '29 days'),
          (fi2, w1, sx1, '+15557000002', 'sms', now() - interval '31 days'),
          (fi3, w1, sx1, '+15557000003', 'sms', now() - interval '100 days'),
          (fi6, w1, sx1, '+15557000006', 'sms', now() - interval '100 days');
        insert into public.invites (id, invited_by, entry_id, invited_email, created_at) values
          (fi4, w1, sx1, 'w10@expiry.test', now() - interval '29 days'),
          (fi5, w1, sx1, 'w11@expiry.test', now() - interval '31 days');
        update public.invites set status = 'claimed', claimed_by = w15, claimed_at = now() where id = fi6;

        v_rep := v_rep
          -- the two settings exist with their original values
          || test_harness.line('037: the invitation setting starts at 30 days', test_harness.as_user(z, 'authenticated',
               $q$select days::text || '/' || default_days::text || '/' || enabled::text from public.admin_list_rate_limits() where key = 'invite_expiry'$q$), '30/30/true')
          || test_harness.line('037: the waiting-share setting starts at 60 days', test_harness.as_user(z, 'authenticated',
               $q$select days::text || '/' || default_days::text || '/' || enabled::text from public.admin_list_rate_limits() where key = 'offer_expiry'$q$), '60/60/true')
          -- a sender offers seven things the normal way (a share is always made as an offer)
          || test_harness.line('037: a sender can offer entries to six people (seven offers)', test_harness.as_user(w1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%1$L, %3$L, %4$L), (%1$L, %3$L, %5$L), (%1$L, %3$L, %6$L), (%1$L, %3$L, %7$L), (%1$L, %3$L, %8$L), (%2$L, %3$L, %8$L), (%1$L, %3$L, %9$L) returning 1) select count(*)::text from u$q$,
                 sx1, sx2, w1, w2, w3, w4, w5, w6, w7)), '7');
        -- ...and time passes
        update public.shares set created_at = now() - interval '59 days' where shared_with = w2;
        update public.shares set created_at = now() - interval '61 days' where shared_with in (w3, w4);
        update public.shares set created_at = now() - interval '10 days' where shared_with = w5;
        update public.shares set created_at = now() - interval '10 days' where shared_with = w6 and entry_id = sx1;
        update public.shares set created_at = now() - interval '61 days' where shared_with = w6 and entry_id = sx2;
        update public.shares set created_at = now() - interval '100 days' where shared_with in (w7, w8, w9);
        select count(*) into v_n from public.notifications where user_id = w3 and type = 'share_request' and entry_id = sx1;
        v_rep := v_rep
          || test_harness.line('037: (setup) the offer to the person who will let it expire reached their bell', v_n::text, '1')
          || test_harness.line('037: the owner keeps the date they give a row', (select count(*)::text from public.invites where id = fi3 and created_at < now() - interval '99 days'), '1')
          -- the admin sees how many are waiting and how old the oldest is
          || test_harness.line('037: the admin list counts the invitations still waiting', test_harness.as_user(z, 'authenticated',
               $q$select (waiting_count >= 5 and oldest_days >= 100)::text from public.admin_list_rate_limits() where key = 'invite_expiry'$q$), 'true')
          || test_harness.line('037: ...and the shares still waiting', test_harness.as_user(z, 'authenticated',
               $q$select (waiting_count >= 7 and oldest_days >= 100)::text from public.admin_list_rate_limits() where key = 'offer_expiry'$q$), 'true')
          -- who can see whom
          || test_harness.line('037: a share waiting 10 days shows the person who is offering', test_harness.as_user(w5, 'authenticated',
               format($q$select public.bb_can_see_person(%L)::text$q$, w1)), 'true')
          || test_harness.line('037: ...and appears in their directory', test_harness.as_user(w5, 'authenticated',
               format($q$select count(*)::text from public.profile_directory where id = %L$q$, w1)), '1')
          || test_harness.line('037: a share waiting 61 days no longer shows who offered it', test_harness.as_user(w4, 'authenticated',
               format($q$select public.bb_can_see_person(%L)::text$q$, w1)), 'false')
          || test_harness.line('037: ...and the sender is not in their directory', test_harness.as_user(w4, 'authenticated',
               format($q$select count(*)::text from public.profile_directory where id = %L$q$, w1)), '0')
          -- following an invitation link
          || test_harness.line('037: a link 29 days old still works', test_harness.as_user(w12, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi1)), 'pending')
          || test_harness.line('037: a link 31 days old says it expired', test_harness.as_user(w13, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi2)), 'expired')
          || test_harness.line('037: ...makes no offer', test_harness.as_user(w13, 'authenticated',
               format($q$select count(*)::text from public.shares where shared_with = %L$q$, w13)), '0')
          -- invitations addressed to a confirmed email
          || test_harness.line('037: an invitation to a confirmed email, 29 days old, is collected after sign-in', test_harness.as_user(w10, 'authenticated',
               $q$select share_status from public.claim_pending_invites()$q$), 'pending')
          || test_harness.line('037: ...one 31 days old is not collected', test_harness.as_user(w11, 'authenticated',
               $q$select count(*)::text from public.claim_pending_invites()$q$), '0')
          -- accepting a share
          || test_harness.line('037: a share waiting 59 days can still be accepted', test_harness.as_user(w2, 'authenticated',
               format($q$select public.accept_share(%L)::text$q$, sx1)), '')
          || test_harness.line('037: ...one waiting 61 days cannot', test_harness.as_user(w3, 'authenticated',
               format($q$select public.accept_share(%L)::text$q$, sx1)), 'ERR:P0002')
          || test_harness.line('037: ...nor with "always accept" on it', test_harness.as_user(w3, 'authenticated',
               format($q$select public.accept_share(%L, true)::text$q$, sx1)), 'ERR:P0002')
          || test_harness.line('037: ...nor by editing the row (the recipient cannot change it)', test_harness.as_user(w3, 'authenticated',
               format($q$with u as (update public.shares set status = 'accepted' where shared_with = %L returning 1) select count(*)::text from u$q$, w3)), '0')
          || test_harness.line('037: ...so the entry stays unreadable', test_harness.as_user(w3, 'authenticated',
               format($q$select count(*)::text from public.entries where id = %L$q$, sx1)), '0')
          || test_harness.line('037: "always accept" accepts the offer that is still alive', test_harness.as_user(w6, 'authenticated',
               format($q$select public.accept_share(%L, true)::text$q$, sx1)), '');
        select status into v_got from public.shares where entry_id = sx2 and shared_with = w6;
        v_rep := v_rep || test_harness.line('037: ...but not the expired one from the same sender, which stays unanswered', v_got, 'pending');

        -- the admin changes the setting and what is already waiting follows at once
        v_rep := v_rep
          || test_harness.line('037: an admin can switch the waiting-share expiry off', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', 60, false)::text$q$), '')
          || test_harness.line('037: ...then a share waiting 100 days can be accepted', test_harness.as_user(w7, 'authenticated',
               format($q$select public.accept_share(%L)::text$q$, sx1)), '')
          || test_harness.line('037: ...and an old offer shows its sender again', test_harness.as_user(w4, 'authenticated',
               format($q$select public.bb_can_see_person(%L)::text$q$, w1)), 'true')
          || test_harness.line('037: an admin can set it to 120 days', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', 120, true)::text$q$), '')
          || test_harness.line('037: ...then a share waiting 61 days can be accepted', test_harness.as_user(w4, 'authenticated',
               format($q$select public.accept_share(%L)::text$q$, sx1)), '')
          || test_harness.line('037: ...and the list shows 120', test_harness.as_user(z, 'authenticated',
               $q$select days::text from public.admin_list_rate_limits() where key = 'offer_expiry'$q$), '120')
          || test_harness.line('037: an admin can reset it', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_reset_rate_limit('offer_expiry')::text$q$), '')
          || test_harness.line('037: ...back to 60 days, on', test_harness.as_user(z, 'authenticated',
               $q$select days::text || '/' || enabled::text from public.admin_list_rate_limits() where key = 'offer_expiry'$q$), '60/true')
          || test_harness.line('037: ...and the three changes are in the log', test_harness.as_user(z, 'authenticated',
               $q$select count(*)::text from public.admin_rate_limit_changes() where key = 'offer_expiry'$q$), '3')
          || test_harness.line('037: ...with the old and the new number of days', test_harness.as_user(z, 'authenticated',
               $q$select count(*)::text from public.admin_rate_limit_changes() where key = 'offer_expiry' and old_values->>'days' = '60' and new_values->>'days' = '120'$q$), '1')
          -- who may change it, and what is accepted
          || test_harness.line('037: an ordinary person cannot change an expiry', test_harness.as_user(w1, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', 90, true)::text$q$), 'ERR:42501')
          || test_harness.line('037: the signed-out cannot either', test_harness.as_user(null, 'anon',
               $q$select public.admin_set_expiry('offer_expiry', 90, true)::text$q$), 'ERR:42501')
          || test_harness.line('037: fewer than 7 days is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', 6, true)::text$q$), 'ERR:22003')
          || test_harness.line('037: more than 3650 days is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', 3651, true)::text$q$), 'ERR:22003')
          || test_harness.line('037: no number is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('offer_expiry', null, true)::text$q$), 'ERR:22003')
          || test_harness.line('037: a speed limit is not an expiry setting', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('entries', 30, true)::text$q$), 'ERR:P0002')
          || test_harness.line('037: an unknown setting is refused', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('nonsense', 30, true)::text$q$), 'ERR:P0002')
          || test_harness.line('037: the speed-limit setter refuses an expiry setting', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('invite_expiry', null, 5, 1, true)::text$q$), 'ERR:22023')
          || test_harness.line('037: ...and nothing changed', test_harness.as_user(z, 'authenticated',
               $q$select days::text from public.admin_list_rate_limits() where key = 'invite_expiry'$q$), '30');

        -- the table itself refuses a nonsense row (a second line of defence behind the admin functions)
        begin
          update public.rate_limits set days = 3 where key = 'offer_expiry';
          v_got := 'allowed';
        exception when check_violation then v_got := 'refused'; end;
        v_rep := v_rep || test_harness.line('037: the table refuses an expiry of 3 days', v_got, 'refused');
        begin
          update public.rate_limits set days = null where key = 'offer_expiry';
          v_got := 'allowed';
        exception when check_violation then v_got := 'refused'; end;
        v_rep := v_rep || test_harness.line('037: ...and an expiry setting with no number', v_got, 'refused');
        begin
          update public.rate_limits set per_day = 5 where key = 'offer_expiry';
          v_got := 'allowed';
        exception when check_violation then v_got := 'refused'; end;
        v_rep := v_rep || test_harness.line('037: ...and an expiry setting that also carries a speed number', v_got, 'refused');

        -- the clean-up
        v_rep := v_rep
          || test_harness.line('037: an ordinary person cannot run the clean-up', test_harness.as_user(w1, 'authenticated',
               $q$select public.expire_old_invitations_and_offers()::text$q$), 'ERR:42501')
          || test_harness.line('037: ...nor the signed-out', test_harness.as_user(null, 'anon',
               $q$select public.expire_old_invitations_and_offers()::text$q$), 'ERR:42501')
          || test_harness.line('037: the expiry test cannot be called by the app', test_harness.as_user(w1, 'authenticated',
               $q$select public.bb_waiting_alive('offer_expiry', now())::text$q$), 'ERR:42501')
          || test_harness.line('037: ...nor the timestamp trigger function', test_harness.as_user(w1, 'authenticated',
               $q$select public.force_server_created_at()::text$q$), 'ERR:42501');
        select count(*) into v_n from cron.job where jobname = 'expire-invitations-and-offers' and schedule = '37 3 * * *'
           and command like '%expire_old_invitations_and_offers%';
        v_rep := v_rep || test_harness.line('037: the clean-up is scheduled every day', v_n::text, '1');
        select count(*) into v_n from public.shares where status = 'pending' and shared_by = w1;   -- w5, w12, w10 are alive; w3 and (w6, sx2) are not
        v_rep := v_rep || test_harness.line('037: (setup) five offers from the sender are waiting before the clean-up', v_n::text, '5');
        v_res := public.expire_old_invitations_and_offers();
        v_res2 := public.expire_old_invitations_and_offers();
        v_rep := v_rep
          || test_harness.line('037: the clean-up removed the two expired offers (at least)', ((v_res->>'shares_removed')::int >= 2)::text, 'true')
          || test_harness.line('037: ...the offer to w3 is gone', (select count(*)::text from public.shares where entry_id = sx1 and shared_with = w3), '0')
          || test_harness.line('037: ...and so is the second offer to w6', (select count(*)::text from public.shares where entry_id = sx2 and shared_with = w6), '0')
          || test_harness.line('037: ...the offers that are still alive are kept (w5, w10, w12)', (select count(*)::text from public.shares where shared_by = w1 and status = 'pending'), '3')
          || test_harness.line('037: ...accepted shares are never removed, however old', (select count(*)::text from public.shares where shared_by = w1 and status = 'accepted'), '5')
          || test_harness.line('037: ...nor declined ones', (select count(*)::text from public.shares where shared_by = w1 and status = 'declined'), '1')
          || test_harness.line('037: ...the card left the bell of the person whose offer expired', (select count(*)::text from public.notifications where user_id = w3 and type = 'share_request' and entry_id = sx1), '0')
          || test_harness.line('037: ...and stayed in the bell of the person whose offer is alive', (select count(*)::text from public.notifications where user_id = w5 and type = 'share_request' and entry_id = sx1), '1')
          || test_harness.line('037: a second clean-up has nothing more to do', (v_res2->>'shares_removed') || '/' || (v_res2->>'invitations_expired') || '/' || (v_res2->>'invitations_revived'), '0/0/0')
          -- invitations are marked
          || test_harness.line('037: expired invitations are marked expired', (select string_agg(status, ',' order by id) from public.invites where id in (fi2, fi3, fi5)), 'expired,expired,expired')
          || test_harness.line('037: ...followed invitations stay followed, however old', (select string_agg(status, ',' order by id) from public.invites where id in (fi1, fi4, fi6)), 'claimed,claimed,claimed')
          || test_harness.line('037: ...the expired link still says so', test_harness.as_user(w13, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi2)), 'expired')
          || test_harness.line('037: the sender can offer the entry again once the old offer is gone', test_harness.as_user(w1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, sx1, w1, w3)), '1')
          || test_harness.line('037: ...and the person can accept the new one', test_harness.as_user(w3, 'authenticated',
               format($q$select public.accept_share(%L)::text$q$, sx1)), '');

        -- raising the setting brings the expired invitations back; the answer is judged live, not by the daily marking
        v_rep := v_rep
          || test_harness.line('037: an admin can lengthen the invitation setting to 120 days', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('invite_expiry', 120, true)::text$q$), '');
        v_res := public.expire_old_invitations_and_offers();
        v_rep := v_rep
          || test_harness.line('037: ...the next clean-up brings the expired invitations back', ((v_res->>'invitations_revived')::int >= 3)::text, 'true')
          || test_harness.line('037: ...a link 100 days old works', test_harness.as_user(w14, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi3)), 'pending')
          || test_harness.line('037: ...and the invitation to w11''s email is collected', test_harness.as_user(w11, 'authenticated',
               $q$select share_status from public.claim_pending_invites()$q$), 'pending')
          || test_harness.line('037: an admin can reset the invitation setting', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_reset_rate_limit('invite_expiry')::text$q$), '')
          || test_harness.line('037: ...back to 30 days', test_harness.as_user(z, 'authenticated',
               $q$select days::text from public.admin_list_rate_limits() where key = 'invite_expiry'$q$), '30')
          || test_harness.line('037: ...and the link 31 days old is refused again at once (it was marked pending, but the answer is live)', test_harness.as_user(w13, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi2)), 'expired')
          || test_harness.line('037: an admin can switch the invitation expiry off', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_expiry('invite_expiry', 30, false)::text$q$), '')
          || test_harness.line('037: ...then the link 31 days old works', test_harness.as_user(w13, 'authenticated',
               format($q$select share_status from public.claim_pending_invites(%L)$q$, fi2)), 'pending');

        -- the moment a row was made is the database's, not the person's
        v_rep := v_rep
          || test_harness.line('037: a back-dated share is stamped with today', test_harness.as_user(w1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with, created_at) values (%L, %L, %L, '2020-01-01') returning created_at) select (created_at > now() - interval '1 hour')::text from u$q$, sx2, w1, w15)), 'true')
          || test_harness.line('037: a future-dated invitation is stamped with now, so it cannot dodge expiry', test_harness.as_user(w1, 'authenticated',
               format($q$with u as (insert into public.invites (invited_by, invited_phone, channel, created_at) values (%L, '+15557000090', 'sms', now() + interval '400 days') returning created_at) select (created_at <= now())::text from u$q$, w1)), 'true')
          || test_harness.line('037: a back-dated report is stamped with today', test_harness.as_user(w2, 'authenticated',
               format($q$with u as (insert into public.reports (reporter_id, reported_id, reason, created_at) values (%L, %L, 'spam', '2020-01-01') returning created_at) select (created_at > now() - interval '1 hour')::text from u$q$, w2, w1)), 'true')
          || test_harness.line('037: back-dated shares do not dodge the new-people limit (a new account, six people in one request)', test_harness.as_user(w14, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with, created_at) select %L, %L, r, '2020-01-01' from unnest(array[%L, %L, %L, %L, %L, %L]::uuid[]) r returning 1) select count(*)::text from u$q$, sx3, w14, w2, w3, w4, w5, w6, w7)), 'ERR:54000')
          || test_harness.line('037: the stamping trigger fires first on shares, invitations and reports', (
               select string_agg(c.relname || '=' || (select t.tgname from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal
                                                       and (t.tgtype & 7) = 7 order by t.tgname limit 1), ',' order by c.relname)
                 from pg_class c where c.oid in ('public.shares'::regclass, 'public.invites'::regclass, 'public.reports'::regclass)),
               'invites=a_server_created_at,reports=a_server_created_at,shares=a_server_created_at');
      end;
    end if;

    -- ---------- accounts are for people 18 or older, and the person says so (038) ----------
    -- The auth service's role cannot be taken on from here, so the guard on sign-up is exercised by switching the
    -- setting atewithme.enforce_legal_signup on (it can only add the check). The real role is proved separately
    -- by a sign-up through the auth service on the beta stage (see the migration's proof note).
    if to_regprocedure('public.accept_legal_terms(text, boolean, boolean)') is not null then
      declare
        l1 constant uuid := 'a8000000-0000-4000-8000-000000000001';
        l2 constant uuid := 'a8000000-0000-4000-8000-000000000002';
        l3 constant uuid := 'a8000000-0000-4000-8000-000000000003';
        l4 constant uuid := 'a8000000-0000-4000-8000-000000000004';
        l5 constant uuid := 'a8000000-0000-4000-8000-000000000005';
        l6 constant uuid := 'a8000000-0000-4000-8000-000000000006';
        l7 constant uuid := 'a8000000-0000-4000-8000-000000000007';
        l8 constant uuid := 'a8000000-0000-4000-8000-000000000008';
        v_ver  text;
        v_got  text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (l1), (l2);
        v_ver := public.current_legal_version();

        v_rep := v_rep
          || test_harness.line('038: the version people agree to is the date on the pages', v_ver, '2026-12-06')
          || test_harness.line('038: the age is 18', public.current_legal_min_age()::text, '18')
          || test_harness.line('038: the table has row-level security on', (select relrowsecurity::text from pg_class where oid = 'public.legal_acceptances'::regclass), 'true')
          || test_harness.line('038: the signed-out cannot read the records', test_harness.as_user(null, 'anon',
               $q$select count(*)::text from public.legal_acceptances$q$), 'ERR:42501')
          || test_harness.line('038: a person with no record sees none', test_harness.as_user(l1, 'authenticated',
               $q$select count(*)::text from public.legal_acceptances$q$), '0')
          || test_harness.line('038: nobody can write a record directly', test_harness.as_user(l1, 'authenticated',
               format($q$with u as (insert into public.legal_acceptances (user_id, version, min_age, source) values (%L, %L, 18, 'agree_page') returning 1) select count(*)::text from u$q$, l1, v_ver)), 'ERR:42501')
          -- the agreement function
          || test_harness.line('038: the signed-out cannot agree', test_harness.as_user(null, 'anon',
               format($q$select public.accept_legal_terms(%L, true, true)::text$q$, v_ver)), 'ERR:42501')
          || test_harness.line('038: an old version is refused', test_harness.as_user(l1, 'authenticated',
               $q$select public.accept_legal_terms('2020-01-01', true, true)::text$q$), 'ERR:22023')
          || test_harness.line('038: no version is refused', test_harness.as_user(l1, 'authenticated',
               $q$select public.accept_legal_terms(null, true, true)::text$q$), 'ERR:22023')
          || test_harness.line('038: an unticked age box is refused', test_harness.as_user(l1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, false, true)::text$q$, v_ver)), 'ERR:22023')
          || test_harness.line('038: an unticked terms box is refused', test_harness.as_user(l1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, true, false)::text$q$, v_ver)), 'ERR:22023')
          || test_harness.line('038: an empty answer is refused', test_harness.as_user(l1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, null, null)::text$q$, v_ver)), 'ERR:22023')
          ;
        -- (a check that reads the table must be its own statement: one statement sees the table as it was when it began)
        v_rep := v_rep
          || test_harness.line('038: nothing was recorded by the refusals', (select count(*)::text from public.legal_acceptances where user_id = l1), '0');
        v_rep := v_rep
          || test_harness.line('038: a person agrees', test_harness.as_user(l1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, true, true)::text$q$, v_ver)), '');
        v_rep := v_rep
          || test_harness.line('038: ...and sees their record', test_harness.as_user(l1, 'authenticated',
               $q$select count(*)::text from public.legal_acceptances$q$), '1')
          || test_harness.line('038: ...recorded as the agreement page, age 18, with the database clock', (
               select source || '/' || min_age || '/' || (accepted_at = now())::text || '/' || version from public.legal_acceptances where user_id = l1),
               'agree_page/18/true/' || v_ver);
        v_rep := v_rep
          || test_harness.line('038: agreeing again changes nothing', test_harness.as_user(l1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, true, true)::text$q$, v_ver)), '');
        v_rep := v_rep
          || test_harness.line('038: ...still one record', (select count(*)::text from public.legal_acceptances where user_id = l1), '1')
          || test_harness.line('038: someone else sees nothing of it', test_harness.as_user(l2, 'authenticated',
               $q$select count(*)::text from public.legal_acceptances$q$), '0')
          || test_harness.line('038: ...and cannot change it', test_harness.as_user(l1, 'authenticated',
               $q$with u as (update public.legal_acceptances set min_age = 13 returning 1) select count(*)::text from u$q$), 'ERR:42501')
          || test_harness.line('038: ...or delete it', test_harness.as_user(l1, 'authenticated',
               $q$with u as (delete from public.legal_acceptances returning 1) select count(*)::text from u$q$), 'ERR:42501')
          || test_harness.line('038: agreeing for oneself leaves the other person without a record', (select count(*)::text from public.legal_acceptances where user_id = l2), '0')
          || test_harness.line('038: the guard and the recorder cannot be called from outside', (
               select bool_or(has_function_privilege(r, f, 'execute'))::text
                 from (values ('anon'), ('authenticated')) x(r),
                      (values ('public.legal_signup_guard()'), ('public.legal_signup_record()')) y(f)), 'false')
          || test_harness.line('038: only a signed-in person can call the agreement', (
               has_function_privilege('anon', 'public.accept_legal_terms(text, boolean, boolean)', 'execute')::text || '/' ||
               has_function_privilege('authenticated', 'public.accept_legal_terms(text, boolean, boolean)', 'execute')::text), 'false/true')
          || test_harness.line('038: the check comes first and the record last', (
               select string_agg(t.tgname || '=' || (t.tgtype & 7)::text, ',' order by t.tgname) from pg_trigger t
                where t.tgrelid = 'auth.users'::regclass and t.tgname in ('a_legal_signup_guard', 'on_auth_user_legal', 'on_auth_user_created')),
               'a_legal_signup_guard=7,on_auth_user_created=5,on_auth_user_legal=5')
          || test_harness.line('038: nothing else on sign-up fires before the check', (
               select count(*)::text from pg_trigger t where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal
                  and (t.tgtype & 7) = 7 and t.tgname < 'a_legal_signup_guard'), '0');

        -- the guard on sign-up (switched on for these statements)
        perform set_config('atewithme.enforce_legal_signup', 'on', true);
        begin insert into auth.users (id) values (l3); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: a sign-up with no answer is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, '{"age_confirmed": false, "legal_version": "2026-11-07"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...one that says under 18 is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, '{"age_confirmed": true}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...one without the version is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, '{"age_confirmed": true, "legal_version": "2020-01-01"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...one naming an old version is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, '{"age_confirmed": "yes", "legal_version": "2026-11-07"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...an answer that is not true is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, '{"age_confirmed": 1, "legal_version": "2026-11-07"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...the number 1 is not an answer', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (l3, jsonb_build_object('age_confirmed', true, 'legal_version', v_ver)); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep || test_harness.line('038: a sign-up that confirms 18 and the current version goes through', v_got, 'ok');
        begin insert into auth.users (id, raw_user_meta_data) values (l4, jsonb_build_object('age_confirmed', 'true', 'legal_version', v_ver)); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: ...also when the answer arrives as the word true', v_got, 'ok');
        v_rep := v_rep
          || test_harness.line('038: the refused attempts left nothing behind (only the two valid people exist)', (select count(*)::text from auth.users where id in (l3, l4)), '2')
          || test_harness.line('038: the sign-up wrote the record: the sign-up path, age 18, the current version', (
               select source || '/' || min_age || '/' || version from public.legal_acceptances where user_id = l3), 'signup/18/' || v_ver)
          || test_harness.line('038: ...and the person has their profile as before', (select count(*)::text from public.profiles where id = l3), '1');
        -- the setting is off again: the database owner is not checked
        perform set_config('atewithme.enforce_legal_signup', 'off', true);
        begin insert into auth.users (id) values (l5); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: the database owner can still make a person (seeds, tools)', v_got, 'ok');
        v_rep := v_rep || test_harness.line('038: ...who has no record until they agree', (select count(*)::text from public.legal_acceptances where user_id = l5), '0');
        begin insert into auth.users (id, raw_user_meta_data) values (l6, jsonb_build_object('age_confirmed', true, 'legal_version', '2020-01-01')); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: an old version never creates a record', (select count(*)::text from public.legal_acceptances where user_id = l6), '0');
        begin insert into auth.users (id, raw_user_meta_data) values (l7, jsonb_build_object('age_confirmed', false, 'legal_version', v_ver)); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: "under 18" never creates a record', (select count(*)::text from public.legal_acceptances where user_id = l7), '0');
        -- a record cannot be forged by a later change to what the person told the sign-up service
        update auth.users set raw_user_meta_data = jsonb_build_object('age_confirmed', true, 'legal_version', v_ver) where id = l8 or id = l5;
        v_rep := v_rep || test_harness.line('038: editing a person''s profile data afterwards does not create a record', (select count(*)::text from public.legal_acceptances where user_id = l5), '0');
        -- deleting the account deletes the record
        delete from auth.users where id = l3;
        v_rep := v_rep || test_harness.line('038: deleting the account deletes the record', (select count(*)::text from public.legal_acceptances where user_id = l3), '0');
        -- one person, one record per version
        begin
          insert into public.legal_acceptances (user_id, version, min_age, source) values (l4, v_ver, 18, 'agree_page');
          v_got := 'ok';
        exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: a second record for the same version is refused', v_got, 'ERR:23505');
        begin
          insert into public.legal_acceptances (user_id, version, min_age, source) values (l4, '2027-01-01', 12, 'agree_page');
          v_got := 'ok';
        exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('038: an age under 13 can never be recorded', v_got, 'ERR:23514');
      end;
    end if;

    -- ---------- signing in with Google or Apple can make an account; the age and terms are asked right after (052) ----------
    -- Same method as 038: the guard is exercised by switching the setting on. The real role is proved separately on the
    -- beta stage (a sign-up through the auth service, and, once Google is set up there, a real Google sign-in).
    if to_regprocedure('public.legal_signup_social_providers()') is not null then
      declare
        s1 constant uuid := 'ad000000-0000-4000-8000-000000000001';
        s2 constant uuid := 'ad000000-0000-4000-8000-000000000002';
        s3 constant uuid := 'ad000000-0000-4000-8000-000000000003';
        s4 constant uuid := 'ad000000-0000-4000-8000-000000000004';
        v_ver  text;
        v_got  text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_ver := public.current_legal_version();
        v_rep := v_rep
          || test_harness.line('052: the providers an account may be made through are Google and Apple', array_to_string(public.legal_signup_social_providers(), ','), 'google,apple')
          || test_harness.line('052: the auth service can call that list (the guard runs as its role)',
               has_function_privilege('supabase_auth_admin', 'public.legal_signup_social_providers()', 'execute')::text, 'true')
          || test_harness.line('052: ...and the guard still cannot be called from outside', (
               select bool_or(has_function_privilege(r, 'public.legal_signup_guard()', 'execute'))::text from (values ('anon'), ('authenticated')) x(r)), 'false');

        perform set_config('atewithme.enforce_legal_signup', 'on', true);
        begin insert into auth.users (id, raw_app_meta_data) values (s1, '{"provider": "google", "providers": ["google"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep || test_harness.line('052: an account made through Google goes through with no answer in the request', v_got, 'ok');
        begin insert into auth.users (id, raw_app_meta_data) values (s2, '{"provider": "apple", "providers": ["apple"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep || test_harness.line('052: ...and so does one made through Apple', v_got, 'ok');
        begin insert into auth.users (id, raw_app_meta_data) values (s3, '{"provider": "email", "providers": ["email"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: an email account with no answer is still refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data) values (s3, '{"provider": "facebook", "providers": ["facebook"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: a provider that is not on the list is refused (Facebook until it is added on purpose)', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data) values (s3, '{"provider": "github", "providers": ["github"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: ...nor is any other', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data) values (s3, '{"provider": "Google"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: the name must match exactly', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data) values (s3, '{"providers": ["google"]}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: a list of providers without the provider itself is refused', v_got, 'ERR:P0001');
        -- the provider cannot be claimed in what the person sends (that lands in user_metadata, which the guard does not read)
        begin insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values (s3, '{"provider": "email"}', '{"provider": "google"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: claiming Google in the person''s own data does not help', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_user_meta_data) values (s3, '{"provider": "google", "iss": "https://accounts.google.com"}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: ...nor does looking like Google''s profile data', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values (s3, '{"provider": "email"}', '{"age_confirmed": false}'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: an email account that says under 18 is still refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values (s4, '{"provider": "email"}', jsonb_build_object('age_confirmed', true, 'legal_version', v_ver)); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('052: an email account that confirms 18 and the current version still goes through', v_got, 'ok');
        v_rep := v_rep
          || test_harness.line('052: the refused attempts left nothing behind', (select count(*)::text from auth.users where id in (s1, s2, s3, s4)), '3');
        v_rep := v_rep
          || test_harness.line('052: a Google account has its profile as every account does', (select count(*)::text from public.profiles where id = s1), '1')
          || test_harness.line('052: ...and no record of agreeing yet (the agreement page asks)', (select count(*)::text from public.legal_acceptances where user_id = s1), '0');
        perform set_config('atewithme.enforce_legal_signup', 'off', true);

        -- the agreement page works for such an account exactly as for any other
        v_rep := v_rep
          || test_harness.line('052: the Google account agrees on the agreement page', test_harness.as_user(s1, 'authenticated',
               format($q$select public.accept_legal_terms(%L, true, true)::text$q$, v_ver)), '');
        v_rep := v_rep
          || test_harness.line('052: ...and is recorded as that page, age 18, the current version', (
               select source || '/' || min_age || '/' || version from public.legal_acceptances where user_id = s1), 'agree_page/18/' || v_ver)
          || test_harness.line('052: ...while the other Google account still has none', (select count(*)::text from public.legal_acceptances where user_id = s2), '0')
          || test_harness.line('052: an unticked box is refused for a Google account too', test_harness.as_user(s2, 'authenticated',
               format($q$select public.accept_legal_terms(%L, false, true)::text$q$, v_ver)), 'ERR:22023');
        delete from auth.users where id in (s1, s2, s4);
        v_rep := v_rep || test_harness.line('052: deleting the account deletes the record', (select count(*)::text from public.legal_acceptances where user_id = s1), '0');
      end;
    end if;

    -- ---------- an admin account is only an admin account: it holds no journal (055, owner's request 2026-11-11) ----------
    -- k1 is on the admin list, k2 and k3 are ordinary people. Direct inserts (as the database owner) isolate the new rule from the
    -- access rules; the calls made as a person show it also holds through the app's own routes.
    if exists (select 1 from pg_trigger where tgname = 'b_no_admin_content' and not tgisinternal) then
      declare
        k1 constant uuid := 'c0550000-0000-4000-8000-000000000001';
        k2 constant uuid := 'c0550000-0000-4000-8000-000000000002';
        k3 constant uuid := 'c0550000-0000-4000-8000-000000000003';
        k4 constant uuid := 'c0550000-0000-4000-8000-000000000004';
        ke2 constant uuid := 'c0551000-0000-4000-8000-000000000002';
        v_got text;
        v_got2 text;
        v_got3 text;
        v_real_free boolean;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id, email) values (k1, 'admin-055@example.test'), (k2, 'k2-055@example.test'), (k3, 'k3-055@example.test'), (k4, 'k4-055@example.test');
        insert into public.admins (user_id) values (k1);
        insert into public.entries (id, owner_id, status, food, place_name, ate_on) values (ke2, k2, 'complete', 'dish 055', 'Place 055', current_date);

        -- an admin account is refused every kind of content; the same row for an ordinary person is accepted (the control)
        v_rep := v_rep
          || test_harness.line('055: an admin account cannot add an entry', test_harness.as_user(k1, 'authenticated',
               format($q$with i as (insert into public.entries (owner_id, status, food) values (%L, 'complete', 'x') returning 1) select count(*)::text from i$q$, k1)), 'ERR:42501')
          || test_harness.line('055: ...the same entry from an ordinary person is accepted', test_harness.as_user(k2, 'authenticated',
               format($q$with i as (insert into public.entries (owner_id, status, food) values (%L, 'complete', 'x') returning 1) select count(*)::text from i$q$, k2)), '1')
          || test_harness.line('055: an admin account cannot add a trip', test_harness.as_user(k1, 'authenticated',
               format($q$with i as (insert into public.trips (owner_id, name) values (%L, 'T') returning 1) select count(*)::text from i$q$, k1)), 'ERR:42501')
          || test_harness.line('055: ...an ordinary person can', test_harness.as_user(k2, 'authenticated',
               format($q$with i as (insert into public.trips (owner_id, name) values (%L, 'T') returning 1) select count(*)::text from i$q$, k2)), '1')
          || test_harness.line('055: an admin account cannot add a wishlist item', test_harness.as_user(k1, 'authenticated',
               format($q$with i as (insert into public.wishlist (owner_id, title) values (%L, 'W') returning 1) select count(*)::text from i$q$, k1)), 'ERR:42501')
          || test_harness.line('055: ...an ordinary person can', test_harness.as_user(k2, 'authenticated',
               format($q$with i as (insert into public.wishlist (owner_id, title) values (%L, 'W') returning 1) select count(*)::text from i$q$, k2)), '1')
          || test_harness.line('055: an admin account cannot add a place note', test_harness.as_user(k1, 'authenticated',
               format($q$with i as (insert into public.place_notes (owner_id, place_name, note) values (%L, 'P', 'n') returning 1) select count(*)::text from i$q$, k1)), 'ERR:42501')
          || test_harness.line('055: ...an ordinary person can', test_harness.as_user(k2, 'authenticated',
               format($q$with i as (insert into public.place_notes (owner_id, place_name, note) values (%L, 'P', 'n') returning 1) select count(*)::text from i$q$, k2)), '1');

        -- the rows that are not the caller's own: a reaction, a share (both directions), an invitation (three ways), a block, a hand-over
        begin insert into public.reactions (entry_id, user_id, kind) values (ke2, k1, 'love'); v_got := 'inserted'; exception when others then v_got := sqlstate; end;
        begin insert into public.reactions (entry_id, user_id, kind) values (ke2, k3, 'love'); v_got2 := 'inserted'; exception when others then v_got2 := sqlstate; end;
        v_rep := v_rep
          || test_harness.line('055: an admin account cannot react to a meal (an ordinary person can)', v_got || '/' || v_got2, '42501/inserted');
        begin insert into public.shares (entry_id, shared_by, shared_with) values (ke2, k2, k1); v_got := 'inserted'; exception when others then v_got := sqlstate; end;
        begin insert into public.shares (entry_id, shared_by, shared_with) values (ke2, k1, k3); v_got2 := 'inserted'; exception when others then v_got2 := sqlstate; end;
        begin insert into public.shares (entry_id, shared_by, shared_with) values (ke2, k2, k3); v_got3 := 'inserted'; exception when others then v_got3 := sqlstate; end;
        v_rep := v_rep
          || test_harness.line('055: nobody can share with an admin account, an admin account cannot share, and ordinary sharing is unchanged', v_got || '/' || v_got2 || '/' || v_got3, '42501/42501/inserted');
        begin insert into public.invites (invited_email, invited_by, entry_id) values ('someone-055@example.test', k1, ke2); v_got := 'inserted'; exception when others then v_got := sqlstate; end;
        begin insert into public.invites (invited_email, invited_by, entry_id) values ('ADMIN-055@example.test', k2, ke2); v_got2 := 'inserted'; exception when others then v_got2 := sqlstate; end;
        begin insert into public.invites (invited_email, invited_by, entry_id) values ('someone-055@example.test', k2, ke2); v_got3 := 'inserted'; exception when others then v_got3 := sqlstate; end;
        v_rep := v_rep
          || test_harness.line('055: an admin account cannot invite, nobody can invite its email (any capitals), ordinary invitations are unchanged', v_got || '/' || v_got2 || '/' || v_got3, '42501/42501/inserted');
        begin insert into public.blocks (blocker_id, blocked_id, kind) values (k1, k3, 'block'); v_got := 'inserted'; exception when others then v_got := sqlstate; end;
        begin insert into public.blocks (blocker_id, blocked_id, kind) values (k2, k3, 'block'); v_got2 := 'inserted'; exception when others then v_got2 := sqlstate; end;
        v_rep := v_rep
          || test_harness.line('055: an admin account cannot block anyone (an ordinary person can)', v_got || '/' || v_got2, '42501/inserted');
        begin update public.entries set owner_id = k1 where id = ke2; v_got := 'updated'; exception when others then v_got := sqlstate; end;
        v_rep := v_rep
          || test_harness.line('055: an entry cannot be handed to an admin account', v_got || '/' || (select owner_id::text from public.entries where id = ke2), '42501/' || k2::text);

        -- the AI allowance and the photo store
        v_rep := v_rep
          || test_harness.line('055: an admin account cannot use the AI allowance', test_harness.as_user(k1, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'ERR:42501')
          || test_harness.line('055: ...an ordinary person still can', test_harness.as_user(k3, 'authenticated', $q$select public.ai_take_slot(3)->>'ok'$q$), 'true')
          || test_harness.line('055: an admin account cannot upload a photo', test_harness.as_user(k1, 'authenticated',
               format($q$with i as (insert into storage.objects (bucket_id, name, metadata) values ('photos', %L, '{"size": 1000}'::jsonb) returning 1) select count(*)::text from i$q$,
                      k1::text || '/' || ke2::text || '/p.jpg')), 'ERR:42501')
          || test_harness.line('055: ...an ordinary person can', test_harness.as_user(k2, 'authenticated',
               format($q$with i as (insert into storage.objects (bucket_id, name, metadata) values ('photos', %L, '{"size": 1000}'::jsonb) returning 1) select count(*)::text from i$q$,
                      k2::text || '/' || ke2::text || '/p.jpg')), '1')
          || test_harness.line('055: the two photo rules are restrictive ones', (select string_agg(policyname || ':' || permissive || ':' || cmd, ',' order by policyname)
               from pg_policies where schemaname = 'storage' and policyname like 'photos: admin accounts cannot%'),
               'photos: admin accounts cannot add files:RESTRICTIVE:INSERT,photos: admin accounts cannot replace files:RESTRICTIVE:UPDATE');

        -- an admin who has typed only the password (the second step is switched on) is not "an admin" to bb_is_admin() but is still refused
        update public.app_settings set value = 'on' where key = 'admin_requires_second_factor';
        v_rep := v_rep
          || test_harness.line('055: (setup) with the second step on, an admin who has not typed the code is not an admin to the admin pages', test_harness.as_user_aal(k1, 'authenticated', 'aal1', 'select public.bb_is_admin()::text'), 'false')
          || test_harness.line('055: ...yet that half-signed-in admin account still cannot add an entry', test_harness.as_user_aal(k1, 'authenticated', 'aal1',
               format($q$with i as (insert into public.entries (owner_id, status, food) values (%L, 'complete', 'x') returning 1) select count(*)::text from i$q$, k1)), 'ERR:42501');
        update public.app_settings set value = 'off' where key = 'admin_requires_second_factor';

        -- what an admin account can still do
        v_rep := v_rep
          || test_harness.line('055: an admin account still reads the admin pages', test_harness.as_user(k1, 'authenticated', 'select (select count(*) from public.admin_overview()) > 0 and public.bb_is_admin()::text = ''true'' '), 'true')
          || test_harness.line('055: ...can set its own name', test_harness.as_user(k1, 'authenticated',
               $q$with u as (update public.profiles set name = 'Admin 055' where id = auth.uid() returning 1) select count(*)::text from u$q$), '1')
          || test_harness.line('055: ...and still reads its own admin-list row', test_harness.as_user(k1, 'authenticated', $q$select count(*)::text from public.admins where user_id = auth.uid()$q$), '1');

        -- the structure: nine tables carry the guard, it runs after the stamping trigger of 037, and nobody outside can call it
        v_rep := v_rep
          || test_harness.line('055: the guard is on exactly these nine tables', (select string_agg(tgrelid::regclass::text, ',' order by tgrelid::regclass::text) from pg_trigger where tgname = 'b_no_admin_content' and not tgisinternal),
               'ai_usage,blocks,entries,invites,place_notes,reactions,shares,trips,wishlist')
          || test_harness.line('055: nobody outside can call the guard function', (has_function_privilege('authenticated', 'public.refuse_admin_content()', 'execute')
               or has_function_privilege('anon', 'public.refuse_admin_content()', 'execute'))::text, 'false');

        -- the data steps, word for word, each rolled back afterwards: 056 removes the others only when the dedicated account is on the list
        v_real_free := not exists (select 1 from auth.users where lower(email) = 'admin.atewithme@gmail.com');
        if v_real_free then
          begin
            insert into public.admins (user_id) values (k4);
            delete from public.admins a
             where exists (select 1 from public.admins n join auth.users u on u.id = n.user_id where lower(u.email) = 'admin.atewithme@gmail.com')
               and a.user_id not in (select u.id from auth.users u where lower(u.email) = 'admin.atewithme@gmail.com');
            select count(*)::text into v_got from public.admins where user_id in (k1, k4);          -- the dedicated account is not there yet: nothing is removed
            update auth.users set email = 'Admin.AteWithMe@gmail.com' where id = k1;                 -- (capitals on purpose)
            delete from public.admins a
             where exists (select 1 from public.admins n join auth.users u on u.id = n.user_id where lower(u.email) = 'admin.atewithme@gmail.com')
               and a.user_id not in (select u.id from auth.users u where lower(u.email) = 'admin.atewithme@gmail.com');
            select string_agg(case user_id when k1 then 'k1' else 'other' end, ',' order by user_id) into v_got2 from public.admins;
            insert into public.admins (user_id) select u.id from auth.users u where lower(u.email) = 'admin.atewithme@gmail.com' on conflict do nothing;
            select count(*)::text into v_got3 from public.admins where user_id = k1;               -- 055's data step is a no-op when the account is already on the list
            raise exception using errcode = 'RB055', message = 'roll back the data-step checks';
          exception when sqlstate 'RB055' then null;
          end;
          v_rep := v_rep
            || test_harness.line('055: 056 removes nothing while the dedicated account is not on the admin list', v_got, '2')
            || test_harness.line('055: ...and once it is, leaves only that account', v_got2, 'k1')
            || test_harness.line('055: the add step is harmless to repeat', v_got3, '1');
        end if;
      end;
    end if;

    -- ---------- every stored upload is checked by what it really is (057, audit 16.6) ----------
    -- The checker itself is an edge function (tests/check-uploads.test.mjs runs it against real bytes); here is the database side: what it
    -- reads, what it writes, who may call it, that a person's records go with the person, and the scheduled job.
    if to_regprocedure('public.pending_upload_checks(interval, integer)') is not null then
      declare
        w1  constant uuid := 'c0570000-0000-4000-8000-000000000001';
        wo1 constant uuid := 'c0570000-0000-4000-8000-0000000000a1';
        wo2 constant uuid := 'c0570000-0000-4000-8000-0000000000a2';
        wo3 constant uuid := 'c0570000-0000-4000-8000-0000000000a3';
        wo4 constant uuid := 'c0570000-0000-4000-8000-0000000000a4';
        wo5 constant uuid := 'c0570000-0000-4000-8000-0000000000a5';
        wo6 constant uuid := 'c0570000-0000-4000-8000-0000000000a6';
        v_got text;
        v_t0  timestamptz := now() - interval '10 minutes';
        v_t1  timestamptz := now() - interval '5 minutes';
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (w1);
        insert into storage.objects (id, bucket_id, name, metadata, created_at, updated_at) values
          (wo1, 'photos', w1 || '/e1/old.jpg',                  '{"mimetype": "image/jpeg", "size": 1000, "cacheControl": "max-age=31536000"}'::jsonb, v_t0, v_t0),
          (wo2, 'photos', w1 || '/e1/new.jpg',                  '{"mimetype": "image/jpeg", "size": 1000}'::jsonb, now(), now()),
          (wo3, 'photos', w1 || '/.emptyFolderPlaceholder',     '{"size": 0}'::jsonb, v_t0, v_t0),
          (wo4, 'photos', 'ffffffff-ffff-4fff-8fff-ffffffffffff/e/x.jpg', '{"size": 10}'::jsonb, v_t0, v_t0),
          (wo5, 'photos', 'loose.jpg',                          '{"size": 10}'::jsonb, v_t0, v_t0);

        v_rep := v_rep
          || test_harness.line('057: the check log is closed to the app (row security on, no policy)', (select c.relrowsecurity::text || '/' || (select count(*)::text from pg_policy p where p.polrelid = c.oid)
               from pg_class c where c.oid = 'public.upload_checks'::regclass), 'true/0')
          || test_harness.line('057: ...and neither the signed-in nor the signed-out can touch it', (
               has_table_privilege('authenticated', 'public.upload_checks', 'select,insert,update,delete')::text || '/' ||
               has_table_privilege('anon', 'public.upload_checks', 'select,insert,update,delete')::text), 'false/false')
          || test_harness.line('057: the four helper functions are for the service role only', (select string_agg(
                 has_function_privilege('authenticated', f, 'execute')::text || has_function_privilege('anon', f, 'execute')::text || has_function_privilege('service_role', f, 'execute')::text, ',' order by f)
               from unnest(array['public.pending_upload_checks(interval, integer)', 'public.upload_check_current(uuid, timestamptz)',
                 'public.record_upload_check(uuid, text, text, text, text, text, timestamptz)', 'public.prune_upload_checks()']) f), 'falsefalsetrue,falsefalsetrue,falsefalsetrue,falsefalsetrue')
          || test_harness.line('057: nobody outside can start the scheduled caller', (
               has_function_privilege('authenticated', 'public.call_upload_check()', 'execute')::text || '/' ||
               has_function_privilege('anon', 'public.call_upload_check()', 'execute')::text), 'false/false')
          || test_harness.line('057: a signed-in person cannot ask for the list', test_harness.as_user(w1, 'authenticated',
               'select count(*)::text from public.pending_upload_checks()'), 'ERR:42501')
          || test_harness.line('057: the signed-out cannot either', test_harness.as_user(null, 'anon',
               'select count(*)::text from public.pending_upload_checks()'), 'ERR:42501');
        if to_regclass('cron.job') is not null then
          v_rep := v_rep
            || test_harness.line('057: the job exists, is active and runs every ten minutes', (select count(*)::text from cron.job
                 where jobname = 'check-uploads' and schedule = '*/10 * * * *' and active and command like '%call_upload_check%'), '1');
        else
          v_rep := v_rep || E'INFO  057: pg_cron is not installed here, the job check was skipped\n';
        end if;

        -- what is waiting: never checked, still for two minutes, a real file
        v_rep := v_rep
          || test_harness.line('057: an old file nobody has checked is listed, with its type, size and cache time', (select string_agg(p.name || '|' || p.declared || '|' || p.size || '|' || p.cache_control, ',')
               from public.pending_upload_checks(interval '2 minutes', 100) p where p.name like w1 || '/%'), w1 || '/e1/old.jpg|image/jpeg|1000|max-age=31536000')
          || test_harness.line('057: ...a file that is still new is not (an upload in flight is never judged)', (select count(*)::text from public.pending_upload_checks(interval '2 minutes', 100) p where p.object_id = wo2), '0')
          || test_harness.line('057: ...asking for "no waiting at all" is raised to a minute', (select count(*)::text from public.pending_upload_checks(interval '0 seconds', 100) p where p.object_id = wo2), '0')
          || test_harness.line('057: ...the empty-folder marker Storage keeps is not a file', (select count(*)::text from public.pending_upload_checks(interval '2 minutes', 100) p where p.object_id = wo3), '0')
          || test_harness.line('057: a silly limit still gives one file', (select count(*)::text from public.pending_upload_checks(interval '2 minutes', -5)), '1');

        -- recording what was done takes the file off the list, and records whose person it is
        perform public.record_upload_check(wo1, w1 || '/e1/old.jpg', 'image/jpeg', 'jpeg', 'stripped', 'removed: Exif', v_t0);
        v_rep := v_rep
          || test_harness.line('057: a checked file is no longer listed', (select count(*)::text from public.pending_upload_checks(interval '2 minutes', 100) p where p.object_id = wo1), '0')
          || test_harness.line('057: ...its record names the person (the first folder), what it was and what was done', (select u.owner_id::text || '|' || u.detected || '|' || u.outcome || '|' || u.note
               from public.upload_checks u where u.object_id = wo1), w1 || '|jpeg|stripped|removed: Exif');
        -- the bytes change later (an owner may replace their own file): Storage itself moves updated_at forward on any change, and the next
        -- look finds the file again once it has been still for two minutes (a record made against an older version stands in for that here)
        update storage.objects set metadata = metadata || '{"size": 1001}'::jsonb where id = wo5;
        v_rep := v_rep
          || test_harness.line('057: Storage moves a file''s updated_at forward when the file is changed (the check relies on it)', (select count(*)::text from storage.objects o where o.id = wo5 and o.updated_at > now() - interval '1 minute'), '1');
        perform public.record_upload_check(wo1, w1 || '/e1/old.jpg', 'image/jpeg', 'jpeg', 'ok', null, v_t0 - interval '1 hour');
        v_rep := v_rep
          || test_harness.line('057: a file whose bytes changed since the check is listed again', (select count(*)::text from public.pending_upload_checks(interval '2 minutes', 100) p where p.object_id = wo1), '1')
          || test_harness.line('057: ...the check asks whether the file is still the version it read: an older version is not', (select public.upload_check_current(wo1, v_t0 - interval '1 hour')::text), 'false')
          || test_harness.line('057: ...the current version is', (select public.upload_check_current(wo1, v_t0)::text), 'true')
          || test_harness.line('057: ...a file that does not exist is not', (select public.upload_check_current(gen_random_uuid(), v_t0)::text), 'false');
        perform public.record_upload_check(wo1, w1 || '/e1/old.jpg', 'image/jpeg', 'jpeg', 'ok', null, v_t0);
        v_rep := v_rep
          || test_harness.line('057: ...checking it again leaves one record, not two, and takes it off the list', (select count(*)::text || '/' || (select count(*)::text from public.pending_upload_checks(interval '2 minutes', 100) p where p.object_id = wo1)
               from public.upload_checks u where u.object_id = wo1), '1/0');

        -- a path that does not start with a person who exists has no owner; a bad outcome is refused; a long note is cut
        perform public.record_upload_check(wo4, 'ffffffff-ffff-4fff-8fff-ffffffffffff/e/x.jpg', 'image/jpeg', null, 'removed', repeat('n', 900), v_t0);
        perform public.record_upload_check(wo5, 'loose.jpg', null, null, 'ok', null, v_t0);
        begin
          perform public.record_upload_check(wo6, w1 || '/e/y.jpg', 'image/jpeg', 'jpeg', 'looks fine to me', null, v_t0);
          v_got := 'accepted';
        exception when others then
          v_got := 'ERR:' || sqlstate;
        end;
        v_rep := v_rep
          || test_harness.line('057: a path that does not start with an existing person has no owner', (select count(*)::text from public.upload_checks u where u.object_id in (wo4, wo5) and u.owner_id is null), '2')
          || test_harness.line('057: an outcome that is not one of the known ones is refused', v_got, 'ERR:23514')
          || test_harness.line('057: a long note is cut to 500 characters', (select length(u.note)::text from public.upload_checks u where u.object_id = wo4), '500');

        -- tidying: the record of a file that is gone goes, except a "removed" record (evidence) for 90 days when it has an owner
        insert into public.upload_checks (object_id, name, owner_id, outcome, object_updated_at, checked_at) values
          ('c0570000-0000-4000-8000-0000000000b1', w1 || '/gone-ok.jpg',      w1, 'ok',      v_t0, now()),
          ('c0570000-0000-4000-8000-0000000000b2', w1 || '/gone-removed.jpg', w1, 'removed', v_t0, now()),
          ('c0570000-0000-4000-8000-0000000000b3', w1 || '/old-removed.jpg',  w1, 'removed', v_t0, now() - interval '91 days'),
          ('c0570000-0000-4000-8000-0000000000b4', 'ffffffff-ffff-4fff-8fff-ffffffffffff/gone-removed.jpg', null, 'removed', v_t0, now());
        v_got := public.prune_upload_checks()::text;
        v_rep := v_rep
          || test_harness.line('057: the tidy-up drops what is about a file that is gone', (select count(*)::text from public.upload_checks u where u.object_id = 'c0570000-0000-4000-8000-0000000000b1'), '0')
          || test_harness.line('057: ...keeps a recent "removed" record that has an owner', (select count(*)::text from public.upload_checks u where u.object_id = 'c0570000-0000-4000-8000-0000000000b2'), '1')
          || test_harness.line('057: ...drops a "removed" record after 90 days', (select count(*)::text from public.upload_checks u where u.object_id = 'c0570000-0000-4000-8000-0000000000b3'), '0')
          || test_harness.line('057: ...and one with nobody left to belong to', (select count(*)::text from public.upload_checks u where u.object_id = 'c0570000-0000-4000-8000-0000000000b4'), '0')
          || test_harness.line('057: ...but never the record of a file that still exists', (select count(*)::text from public.upload_checks u where u.object_id = wo1), '1');

        -- the scheduled caller with no settings logs ONE failed run a day instead of failing quietly or every ten minutes
        begin
          delete from vault.secrets where name in ('cron_secret', 'sweep_url', 'sweep_anon_key');
          delete from public.job_runs where job = 'check-uploads';
          perform public.call_upload_check();
          perform public.call_upload_check();
          v_rep := v_rep
            || test_harness.line('057: with no scheduler settings the job logs one failed run, not one every ten minutes', (select count(*)::text from public.job_runs
                 where job = 'check-uploads' and ok = false and error like 'The scheduler is not configured%'), '1');
          raise exception 'UNDO_VAULT_057';
        exception when others then
          if sqlerrm <> 'UNDO_VAULT_057' then v_rep := v_rep || 'FAIL  057: the missing-settings check crashed: ' || sqlerrm || E'\n'; end if;
        end;

        -- a person who is erased takes their records with them (the privacy promise)
        v_rep := v_rep
          || test_harness.line('057: before the person leaves, their records exist', (select count(*)::text from public.upload_checks u where u.owner_id = w1), '2');
        delete from auth.users where id = w1;
        v_rep := v_rep
          || test_harness.line('057: erasing the person erases their records', (select count(*)::text from public.upload_checks u where u.owner_id = w1 or u.name like w1 || '/%'), '0')
          || test_harness.line('057: ...but not other people''s', (select count(*)::text from public.upload_checks u where u.object_id in (wo4, wo5)), '2');
      end;
    end if;

    -- ---------- push notifications: devices, preferences, the send queue, the generators (054) ----------
    -- Same method as the earlier blocks. Things that depend on the time of day are made to depend on a time zone chosen so that "now" is
    -- the hour the check needs (Etc/GMT zones), so the checks give the same answer at any hour.
    if to_regprocedure('public.register_push_device(text, text, text, text, text)') is not null then
      declare
        w1 constant uuid := 'ae000000-0000-4000-8000-000000000001';
        w2 constant uuid := 'ae000000-0000-4000-8000-000000000002';
        w3 constant uuid := 'ae000000-0000-4000-8000-000000000003';
        we1 constant uuid := 'ae100000-0000-4000-8000-000000000001';
        we2 constant uuid := 'ae100000-0000-4000-8000-000000000002';
        v_web  constant text := 'https://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuvwxyz0123456789';
        v_got text;
        v_utc integer;
        v_n integer;
        v_tz text;
        v_today date;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (w1), (w2), (w3);
        v_utc := extract(hour from now() at time zone 'UTC')::integer;

        -- who may do what with a device
        v_rep := v_rep
          || test_harness.line('054: the signed-out cannot register a device', test_harness.as_user(null, 'anon',
               format($q$select public.register_push_device('web', %L, 'k', 'a')::text$q$, v_web)), 'ERR:42501')
          || test_harness.line('054: a browser registers with a known push service address', test_harness.as_user(w1, 'authenticated',
               format($q$select public.register_push_device('web', %L, 'BPkey', 'authsecret', 'Asia/Kolkata')::text$q$, v_web)), '')
          || test_harness.line('054: ...and sees its device', test_harness.as_user(w1, 'authenticated', $q$select count(*)::text from public.push_devices$q$), '1')
          || test_harness.line('054: an address that is not a known push service is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('web', 'https://evil.example.com/push/abcdefghijklmnopqrstuvwxyz', 'k', 'a')::text$q$), 'ERR:22023')
          || test_harness.line('054: ...so is a plain http one', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('web', 'http://fcm.googleapis.com/fcm/send/abcdefghijklmnopqrstuvwxyz', 'k', 'a')::text$q$), 'ERR:22023')
          || test_harness.line('054: ...so is an address inside a network', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('web', 'https://169.254.169.254/latest/meta-data/abcdefghijklmnop', 'k', 'a')::text$q$), 'ERR:22023')
          || test_harness.line('054: ...so is a service name with something in front of it', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('web', 'https://fcm.googleapis.com.evil.example/fcm/send/abcdefghijklmnopq', 'k', 'a')::text$q$), 'ERR:22023')
          || test_harness.line('054: a browser subscription without its keys is refused', test_harness.as_user(w1, 'authenticated',
               format($q$select public.register_push_device('web', %L)::text$q$, v_web || 'x')), 'ERR:22023')
          || test_harness.line('054: an unknown kind is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('sms', 'abcdefghijklmnopqrstuvwxyz')::text$q$), 'ERR:22023')
          || test_harness.line('054: a token that is too short is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('android', 'short')::text$q$), 'ERR:22023')
          || test_harness.line('054: an app registers with its device token', test_harness.as_user(w1, 'authenticated',
               $q$select public.register_push_device('android', 'android-token-abcdefghijklmnopqrstuvwxyz-0001')::text$q$), '')
          || test_harness.line('054: nobody can write a device directly', test_harness.as_user(w1, 'authenticated',
               format($q$with i as (insert into public.push_devices (user_id, kind, token) values (%L, 'ios', 'ios-token-abcdefghijklmnopqrstuvwxyz-0002') returning 1) select count(*)::text from i$q$, w1)), 'ERR:42501')
          || test_harness.line('054: someone else sees none of it', test_harness.as_user(w2, 'authenticated', $q$select count(*)::text from public.push_devices$q$), '0')
          || test_harness.line('054: ...nor the preferences', test_harness.as_user(w2, 'authenticated', $q$select count(*)::text from public.notification_prefs$q$), '0')
          || test_harness.line('054: a person is held to ten devices', test_harness.as_user(w1, 'authenticated',
               $q$select count(*)::text from (select public.register_push_device('android', 'many-token-abcdefghijklmnopqrstuvwxyz-' || g::text) from generate_series(1, 12) g) x$q$), 'ERR:22023');
        v_rep := v_rep
          || test_harness.line('054: ...a browser registered earlier has preferences made for it, in its time zone', (select tz || '/' || activity::text || nudges::text || memories::text || places::text || '/' || quiet_start || '-' || quiet_end from public.notification_prefs where user_id = w1), 'Asia/Kolkata/truetruetruefalse/21-8');
        -- a phone that is passed on: the second account takes it over and the first stops receiving
        v_got := test_harness.as_user(w2, 'authenticated', $q$select public.register_push_device('android', 'android-token-abcdefghijklmnopqrstuvwxyz-0001')::text$q$);
        v_rep := v_rep
          || test_harness.line('054: a device signed in by a second account moves to it', (select count(*)::text from public.push_devices where token = 'android-token-abcdefghijklmnopqrstuvwxyz-0001' and user_id = w2), '1')
          || test_harness.line('054: ...and the first account no longer has it', (select count(*)::text from public.push_devices where token = 'android-token-abcdefghijklmnopqrstuvwxyz-0001' and user_id = w1), '0')
          || test_harness.line('054: a person can remove only their own device', test_harness.as_user(w1, 'authenticated',
               $q$select public.remove_push_device('android-token-abcdefghijklmnopqrstuvwxyz-0001')::text$q$), '')
          || test_harness.line('054: ...and the other account kept it', (select count(*)::text from public.push_devices where token = 'android-token-abcdefghijklmnopqrstuvwxyz-0001' and user_id = w2), '1');

        -- preferences
        v_rep := v_rep
          || test_harness.line('054: a person with no preferences yet gets the defaults', test_harness.as_user(w3, 'authenticated',
               $q$select (select string_agg(activity::text || nudges::text || memories::text || places::text || quiet_start || quiet_end || tz, ',') from public.get_notification_prefs())$q$), 'truetruetruefalse218UTC')
          || test_harness.line('054: an hour that does not exist is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.set_notification_prefs(true, true, true, false, 25, 8, 'UTC')::text$q$), 'ERR:22023')
          || test_harness.line('054: a time zone that does not exist is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.set_notification_prefs(true, true, true, false, 21, 8, 'Mars/Olympus')::text$q$), 'ERR:22023')
          || test_harness.line('054: an empty choice is refused', test_harness.as_user(w1, 'authenticated',
               $q$select public.set_notification_prefs(null, true, true, false, 21, 8, 'UTC')::text$q$), 'ERR:22023')
          || test_harness.line('054: nobody can write preferences directly', test_harness.as_user(w1, 'authenticated',
               format($q$with u as (update public.notification_prefs set quiet_start = 1 where user_id = %L returning 1) select count(*)::text from u$q$, w1)), 'ERR:42501')
          || test_harness.line('054: the signed-out cannot read them', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.get_notification_prefs()$q$), 'ERR:42501')
          || test_harness.line('054: a person saves their choices', test_harness.as_user(w1, 'authenticated',
               $q$select public.set_notification_prefs(false, true, false, true, 22, 7, 'Europe/London')::text$q$), '')
          || test_harness.line('054: ...and reads them back', test_harness.as_user(w1, 'authenticated',
               $q$select (select string_agg(activity::text || nudges::text || memories::text || places::text || quiet_start || quiet_end || tz, ',') from public.get_notification_prefs())$q$), 'falsetruefalsetrue227Europe/London');
        perform test_harness.as_user(w1, 'authenticated', $q$select public.set_notification_prefs(true, true, true, false, 5, 5, 'UTC')::text$q$);

        -- every notification can be a push: only for a person with a device, only for a kind they allow, never with a name in it
        insert into public.notifications (user_id, type, message) values (w3, 'reaction', 'x');
        v_rep := v_rep
          || test_harness.line('054: no device, no push', (select count(*)::text from public.push_outbox where user_id = w3), '0');
        insert into public.notifications (user_id, type, message) values (w1, 'reaction', 'Priya reacted to Butter Chicken');
        v_rep := v_rep
          || test_harness.line('054: a notification for a person with a device is queued as a push', (select count(*)::text from public.push_outbox where user_id = w1 and category = 'activity'), '1')
          || test_harness.line('054: ...in plain words, with no name or dish in them', (select title || ' | ' || body || ' | ' || url from public.push_outbox where user_id = w1 and category = 'activity' limit 1),
               'Someone reacted to your entry | Open 8w/me to see who. | notifications.html')
          || test_harness.line('054: ...to be sent now when it is not quiet time', (select (send_after <= now())::text from public.push_outbox where user_id = w1 limit 1), 'true');
        perform test_harness.as_user(w1, 'authenticated', $q$select public.set_notification_prefs(false, true, true, false, 5, 5, 'UTC')::text$q$);
        insert into public.notifications (user_id, type, message) values (w1, 'shared_with_you', 'x');
        v_rep := v_rep
          || test_harness.line('054: a kind the person switched off is not queued', (select count(*)::text from public.push_outbox where user_id = w1 and category = 'activity'), '1');
        -- a nudge the app writes while the person is using it is not pushed; one written by the server is
        v_got := test_harness.as_user(w1, 'authenticated', $q$with i as (insert into public.notifications (user_id, type, message) values (auth.uid(), 'nudge_week', 'x') returning 1) select count(*)::text from i$q$);
        v_rep := v_rep
          || test_harness.line('054: a person can still write their own nudge in the app', v_got, '1')
          || test_harness.line('054: ...and it is not pushed to them', (select count(*)::text from public.push_outbox where user_id = w1 and category = 'nudges'), '0')
          || test_harness.line('054: a person cannot write an on-this-day note for themselves', test_harness.as_user(w1, 'authenticated',
               $q$with i as (insert into public.notifications (user_id, type, message) values (auth.uid(), 'on_this_day', 'x') returning 1) select count(*)::text from i$q$), 'ERR:42501');
        delete from public.notifications where user_id = w1 and type = 'nudge_week';
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        insert into public.notifications (user_id, type, message) values (w1, 'nudge_month', 'A month has passed');
        v_rep := v_rep
          || test_harness.line('054: a nudge written by the server is pushed', (select count(*)::text from public.push_outbox where user_id = w1 and category = 'nudges'), '1');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;

        -- quiet hours: a push made in the quiet window waits for it to end, in the person's own time
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, %s, %s, 'UTC')::text$q$, v_utc, (v_utc + 2) % 24));
        insert into public.notifications (user_id, type, message) values (w1, 'reaction', 'x');
        v_rep := v_rep
          || test_harness.line('054: a push made in the quiet hours waits for them to end', (select (send_after > now() and send_after <= now() + interval '3 hours')::text from public.push_outbox where user_id = w1 limit 1), 'true')
          || test_harness.line('054: ...and is sent on the hour the quiet time ends', (select extract(hour from send_after at time zone 'UTC')::text || ':' || extract(minute from send_after)::text from public.push_outbox where user_id = w1 limit 1), ((v_utc + 2) % 24)::text || ':0');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;
        perform test_harness.as_user(w1, 'authenticated', $q$select public.set_notification_prefs(true, true, true, false, 5, 5, 'UTC')::text$q$);
        insert into public.notifications (user_id, type, message) values (w1, 'reaction', 'x');
        v_rep := v_rep
          || test_harness.line('054: no quiet hours means no waiting', (select (send_after <= now())::text from public.push_outbox where user_id = w1 limit 1), 'true');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;

        -- "on this day": 09:00 the person's time, only when they have a meal from this date in an earlier year
        v_n := ((v_utc - 9 + 12) % 24) - 12;
        v_tz := case when v_n >= 0 then 'Etc/GMT+' || v_n::text else 'Etc/GMT-' || (-v_n)::text end;
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 5, 5, %L)::text$q$, v_tz));
        v_today := (now() at time zone v_tz)::date;
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, updated_at)
          values (we1, w1, 'complete', 'dish 054', 'Place 054', (v_today - interval '2 years')::date, now());
        v_got := public.generate_push_memories()::text;
        v_rep := v_rep
          || test_harness.line('054: on this day: the generator makes one note for a person at 09:00 with a meal from this date', v_got, '1');
        v_rep := v_rep
          || test_harness.line('054: ...a note of its own kind, about that meal', (select count(*)::text from public.notifications where user_id = w1 and type = 'on_this_day' and entry_id = we1), '1')
          || test_harness.line('054: ...which is queued as a push that opens the meal', (select url from public.push_outbox where user_id = w1 and category = 'memories'), 'entry-view.html?id=' || we1::text)
          || test_harness.line('054: ...saying how long ago', (select message from public.notifications where user_id = w1 and type = 'on_this_day'), '2 years ago today you wrote a meal down. Open it to remember.')
          || test_harness.line('054: ...and not again the same day', public.generate_push_memories()::text, '0');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, true, false, false, 5, 5, %L)::text$q$, v_tz));
        v_rep := v_rep
          || test_harness.line('054: ...nothing for a person who switched memories off', public.generate_push_memories()::text, '0');
        v_n := (v_utc % 24) - 12;
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 5, 5, %L)::text$q$, case when v_n >= 0 then 'Etc/GMT+' || v_n::text else 'Etc/GMT-' || (-v_n)::text end));
        v_rep := v_rep
          || test_harness.line('054: ...nothing at another hour of the day', public.generate_push_memories()::text, '0');

        -- the gentle nudge: early evening, a person quiet for a week or more, at most one every six days
        v_n := ((v_utc - 17 + 12) % 24) - 12;
        v_tz := case when v_n >= 0 then 'Etc/GMT+' || v_n::text else 'Etc/GMT-' || (-v_n)::text end;
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 5, 5, %L)::text$q$, v_tz));
        update public.entries set created_at = now() - interval '8 days' where id = we1;
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_got := public.generate_push_nudges()::text;
        v_rep := v_rep
          || test_harness.line('054: nudge: a person quiet for eight days gets one at 17:00 their time', v_got, '1');
        v_rep := v_rep
          || test_harness.line('054: ...a week-nudge about their last meal', (select count(*)::text from public.notifications where user_id = w1 and type = 'nudge_week' and entry_id = we1), '1')
          || test_harness.line('054: ...queued as a push', (select count(*)::text from public.push_outbox where user_id = w1 and category = 'nudges'), '1')
          || test_harness.line('054: ...and not another within six days', public.generate_push_nudges()::text, '0');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;
        update public.entries set created_at = now() - interval '2 days' where id = we1;
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('054: ...nothing for a person who wrote something two days ago', public.generate_push_nudges()::text, '0');
        update public.entries set created_at = now() - interval '40 days' where id = we1;
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_got := public.generate_push_nudges()::text;
        v_rep := v_rep
          || test_harness.line('054: ...a month-nudge when it has been forty days', v_got || '/' || (select count(*)::text from public.notifications where user_id = w1 and type = 'nudge_month'), '1/1');
        delete from public.push_outbox where user_id = w1; delete from public.notifications where user_id = w1;
        perform test_harness.as_user(w1, 'authenticated', format($q$select public.set_notification_prefs(true, false, true, false, 5, 5, %L)::text$q$, v_tz));
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('054: ...nothing for a person who switched nudges off', public.generate_push_nudges()::text, '0');
        -- a brand-new account with no meals is asked a day after it was made, not before
        perform test_harness.as_user(w2, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 5, 5, %L)::text$q$, v_tz));
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('054: ...nothing for an account made today', public.generate_push_nudges()::text, '0');
        update auth.users set created_at = now() - interval '2 days' where id = w2;
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_got := public.generate_push_nudges()::text;
        v_rep := v_rep
          || test_harness.line('054: ...a first-entry nudge for an account two days old with no meals', v_got || '/' || (select count(*)::text from public.notifications where user_id = w2 and type = 'nudge_new_user'), '1/1');

        -- the server function's calls
        v_rep := v_rep
          || test_harness.line('054: nobody signed in can call the sender''s functions', test_harness.as_user(w1, 'authenticated', $q$select count(*)::text from public.claim_push_batch(10)$q$), 'ERR:42501')
          || test_harness.line('054: ...nor the signed-out', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.claim_push_batch(10)$q$), 'ERR:42501')
          || test_harness.line('054: the generators and the queue helpers are closed to everyone outside', (select bool_or(has_function_privilege(r, f, 'execute'))::text
               from (values ('anon'), ('authenticated')) x(r),
                    (values ('public.generate_push_nudges()'), ('public.generate_push_memories()'), ('public.queue_push_for_notification()'), ('public.push_send_time(uuid)'),
                            ('public.call_push_sender()'), ('public.finish_push(bigint, text)'), ('public.drop_push_device(uuid)')) y(f)), 'false')
          || test_harness.line('054: the outbox cannot be read or written from outside', test_harness.as_user(w1, 'authenticated', $q$select count(*)::text from public.push_outbox$q$), 'ERR:42501');
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        delete from public.push_outbox where user_id in (w1, w2, w3);
        insert into public.notifications (user_id, type, message) values (w1, 'reaction', 'x');
        v_rep := v_rep
          || test_harness.line('054: the server function claims what is waiting, with the person''s devices listed', test_harness.as_user(null, 'service_role', $q$select count(*)::text || '/' || max(jsonb_array_length(devices))::text from public.claim_push_batch(10)$q$), '1/1')
          || test_harness.line('054: ...each row once: a second claim straight after finds nothing', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_push_batch(10)$q$), '0');
        v_rep := v_rep
          || test_harness.line('054: ...and a claimed row waits ten minutes before it can be tried again', (select (send_after > now() + interval '9 minutes' and attempts = 1)::text from public.push_outbox where user_id = w1 limit 1), 'true');
        perform public.finish_push((select id from public.push_outbox where user_id = w1 limit 1));
        v_rep := v_rep
          || test_harness.line('054: finishing a push marks it sent', (select (sent_at is not null)::text from public.push_outbox where user_id = w1 limit 1), 'true');
        perform public.drop_push_device((select id from public.push_devices where user_id = w1 limit 1));
        v_rep := v_rep
          || test_harness.line('054: a dead device is dropped', (select count(*)::text from public.push_devices where user_id = w1), '0');

        -- the tables are closed, and go with the account
        v_rep := v_rep
          || test_harness.line('054: row-level security is on for all three tables', (select count(*)::text from pg_class where oid in ('public.push_devices'::regclass, 'public.notification_prefs'::regclass, 'public.push_outbox'::regclass) and relrowsecurity), '3')
          || test_harness.line('054: the signed-out can read none of them', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.push_devices$q$), 'ERR:42501');
        delete from auth.users where id in (w1, w2, w3);
        v_rep := v_rep
          || test_harness.line('054: erasing an account erases its devices, choices and queued pushes', (select (select count(*) from public.push_devices where user_id in (w1, w2, w3))::text || '/' ||
               (select count(*) from public.notification_prefs where user_id in (w1, w2, w3))::text || '/' || (select count(*) from public.push_outbox where user_id in (w1, w2, w3))::text), '0/0/0');
      end;
    end if;

    -- ---------- a date on a Want to Try item and the reminder on that date (067) ----------
    -- Same method as the 054 block: the time-of-day rules are tested through time zones (Etc/GMT) chosen so that "now" is the local hour
    -- the check needs, so the answers do not depend on when the matrix runs.
    if to_regprocedure('public.generate_wish_reminders()') is not null then
      declare
        x1 constant uuid := 'af000000-0000-4000-8000-000000000001';
        x2 constant uuid := 'af000000-0000-4000-8000-000000000002';
        x3 constant uuid := 'af000000-0000-4000-8000-000000000003';
        xa constant uuid := 'af100000-0000-4000-8000-00000000000a';
        xb constant uuid := 'af100000-0000-4000-8000-00000000000b';
        xc constant uuid := 'af100000-0000-4000-8000-00000000000c';
        xd constant uuid := 'af100000-0000-4000-8000-00000000000d';
        xe constant uuid := 'af100000-0000-4000-8000-00000000000e';
        xf constant uuid := 'af100000-0000-4000-8000-00000000000f';
        v_web constant text := 'https://fcm.googleapis.com/fcm/send/wishreminderabcdefghijklmnopqrstuvwxyz';
        v_utc integer;
        v_off integer;
        v_noon text;
        v_early text;
        v_today date;
        v_early_today date;
        v_n integer;
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (x1), (x2), (x3);
        -- an earlier block lowers the Want to Try limit to two an hour to test it; these checks add more, so lift it (like the blocks after it do)
        update public.rate_limits set per_hour = 1000, per_day = 10000 where key = 'wishlist';
        v_utc := extract(hour from now() at time zone 'UTC')::integer;
        v_off := ((12 - v_utc + 12) % 24 + 24) % 24 - 12;           -- offset that makes the local hour 12
        v_noon := case when v_off = 0 then 'UTC' when v_off > 0 then 'Etc/GMT-' || v_off else 'Etc/GMT+' || (-v_off) end;
        v_off := ((3 - v_utc + 12) % 24 + 24) % 24 - 12;            -- ...and 3
        v_early := case when v_off = 0 then 'UTC' when v_off > 0 then 'Etc/GMT-' || v_off else 'Etc/GMT+' || (-v_off) end;
        v_today := (now() at time zone v_noon)::date;
        v_early_today := (now() at time zone v_early)::date;
        perform test_harness.as_user(x1, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 21, 8, %L)::text$q$, v_noon));
        perform test_harness.as_user(x3, 'authenticated', format($q$select public.set_notification_prefs(true, true, true, false, 21, 8, %L)::text$q$, v_early));
        perform test_harness.as_user(x1, 'authenticated', format($q$select public.register_push_device('web', %L, 'BPkey', 'authsecret', %L)::text$q$, v_web, v_noon));

        -- setting a date. (A check that reads, as plain SQL, a row written earlier in the same expression would not see it, so each
        -- write-then-read is its own statement, as in the 054 block.)
        v_rep := v_rep
          || test_harness.line('067: a person adds an item with a date', test_harness.as_user(x1, 'authenticated',
               format($q$with i as (insert into public.wishlist (id, owner_id, title, remind_on) values (%L, %L, 'Soup of the day', %L) returning 1) select count(*)::text from i$q$, xa, x1, v_today)), '1')
          || test_harness.line('067: an item can have no date at all', test_harness.as_user(x1, 'authenticated',
               format($q$with i as (insert into public.wishlist (id, owner_id, title) values (%L, %L, 'No date') returning 1) select count(*)::text from i$q$, xf, x1)), '1')
          || test_harness.line('067: a date that cannot be right is refused', test_harness.as_user(x1, 'authenticated',
               format($q$with i as (insert into public.wishlist (owner_id, title, remind_on) values (%L, 'Old', date '1999-05-05') returning 1) select count(*)::text from i$q$, x1)), 'ERR:23514')
          || test_harness.line('067: a person cannot say a reminder was already sent', test_harness.as_user(x1, 'authenticated',
               format($q$with i as (insert into public.wishlist (id, owner_id, title, remind_on, remind_sent_at) values (%L, %L, 'Tomorrow soup', %L, now()) returning 1) select count(*)::text from i$q$, xb, x1, v_today + 1)), '1');
        v_rep := v_rep
          || test_harness.line('067: ...it is stored as not sent', (select (remind_sent_at is null)::text from public.wishlist where id = xb), 'true');
        insert into public.wishlist (id, owner_id, title, remind_on) values (xc, x1, 'Yesterday soup', v_today - 1), (xd, x1, 'Tried soup', v_today), (xe, x2, 'Paused soup', v_today);
        update public.wishlist set status = 'done' where id = xd;
        update public.profiles set account_paused = true where id = x2;
        insert into public.wishlist (id, owner_id, title, remind_on) values ('af100000-0000-4000-8000-000000000010', x3, 'Early soup', v_early_today);

        -- the daily reminder: run by the scheduler, so nobody is signed in
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_n := public.generate_wish_reminders();
        v_rep := v_rep
          || test_harness.line('067: only the item that is due today, open, and on a live account makes a reminder', v_n::text, '1')
          || test_harness.line('067: ...for its owner, as an ordinary notification', (select count(*)::text from public.notifications where type = 'wish_due' and user_id = x1), '1')
          || test_harness.line('067: ...nobody else got one (not before 09:00 for them, not paused, not tried, not tomorrow, not yesterday)', (select count(*)::text from public.notifications where type = 'wish_due' and user_id <> x1), '0')
          || test_harness.line('067: the item is marked as reminded', (select (remind_sent_at is not null)::text from public.wishlist where id = xa), 'true')
          || test_harness.line('067: the message names the item for its owner', (select (message like '%Soup of the day%')::text from public.notifications where type = 'wish_due' and user_id = x1), 'true')
          || test_harness.line('067: the reminder became one push that names nothing', (select count(*)::text || '/' || coalesce(min(category), '-') || '/' || (coalesce(min(body), '') like '%Soup%')::text || '/' || coalesce(min(url), '-')
               from public.push_outbox where user_id = x1 and title = 'A reminder you set is due today'), '1/activity/false/wishlist.html');
        v_got := public.generate_wish_reminders()::text;
        v_rep := v_rep
          || test_harness.line('067: a second run on the same day makes nothing', v_got, '0')
          || test_harness.line('067: the owner sees it, another person does not', test_harness.as_user(x1, 'authenticated', $q$select count(*)::text from public.notifications where type = 'wish_due'$q$) || '/' ||
               test_harness.as_user(x2, 'authenticated', $q$select count(*)::text from public.notifications where type = 'wish_due'$q$), '1/0')
          || test_harness.line('067: a person cannot clear the "sent" mark', test_harness.as_user(x1, 'authenticated',
               format($q$with u as (update public.wishlist set remind_sent_at = null where id = %L returning 1) select count(*)::text from u$q$, xa)), '1');
        v_rep := v_rep
          || test_harness.line('067: ...it is still there', (select (remind_sent_at is not null)::text from public.wishlist where id = xa), 'true');
        v_got := test_harness.as_user(x1, 'authenticated',
               format($q$with u as (update public.wishlist set remind_on = %L where id = %L returning 1) select count(*)::text from u$q$, v_today + 2, xa));
        v_rep := v_rep
          || test_harness.line('067: changing the date makes the item due again', v_got || '/' || (select (remind_sent_at is null)::text from public.wishlist where id = xa), '1/true');
        perform test_harness.as_user(x1, 'authenticated', format($q$with u as (update public.wishlist set remind_on = %L where id = %L returning 1) select count(*)::text from u$q$, v_today, xa));
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_got := public.generate_wish_reminders()::text;
        v_rep := v_rep
          || test_harness.line('067: ...and it reminds again on the new day', v_got || '/' || (select count(*)::text from public.notifications where type = 'wish_due' and user_id = x1), '1/2');
        v_got := test_harness.as_user(x1, 'authenticated',
               format($q$with u as (update public.wishlist set remind_on = null where id = %L returning 1) select count(*)::text from u$q$, xa));
        perform set_config('request.jwt.claims', '', true); perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('067: a person can clear the date again', v_got || '/' || (select (remind_on is null)::text from public.wishlist where id = xa), '1/true')
          || test_harness.line('067: ...and an item with no date makes nothing', public.generate_wish_reminders()::text, '0');

        -- who can run it
        v_rep := v_rep
          || test_harness.line('067: a signed-in person cannot run the generator', test_harness.as_user(x1, 'authenticated', $q$select public.generate_wish_reminders()::text$q$), 'ERR:42501')
          || test_harness.line('067: the signed-out cannot either', test_harness.as_user(null, 'anon', $q$select public.generate_wish_reminders()::text$q$), 'ERR:42501')
          || test_harness.line('067: the hourly job is scheduled', coalesce((select count(*)::text from cron.job where jobname = 'wish-reminders'), '0'), '1');

        -- erasing an account erases its items and its notifications
        delete from auth.users where id in (x1, x2, x3);
        v_rep := v_rep
          || test_harness.line('067: erasing an account erases its items, reminders and pushes', (select (select count(*) from public.wishlist where owner_id in (x1, x2, x3))::text || '/' ||
               (select count(*) from public.notifications where user_id in (x1, x2, x3))::text || '/' || (select count(*) from public.push_outbox where user_id in (x1, x2, x3))::text), '0/0/0');
      end;
    end if;

    -- ---------- erasing an account leaves nothing of the person behind (039) ----------
    if to_regprocedure('public.orphan_photo_paths(interval, integer, boolean)') is not null then
      declare
        d1 constant uuid := 'a9000000-0000-4000-8000-000000000001';   -- the person who is erased
        d2 constant uuid := 'a9000000-0000-4000-8000-000000000002';   -- the person who stays
        d3 constant uuid := 'a9000000-0000-4000-8000-000000000003';   -- the person who claims an invitation, then leaves
        de1 constant uuid := 'a9100000-0000-4000-8000-000000000001';  -- an entry that exists
        de2 constant uuid := 'a9100000-0000-4000-8000-000000000002';  -- an entry that does not
        v_got text;
        v_list text;
        v_n integer;
        v_all integer;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (d1), (d2), (d3);
        insert into public.entries (id, owner_id, food) values (de1, d1, 'Test dish');

        -- 1. invitations go with either person
        insert into public.invites (invited_by, invited_email, channel) values (d1, 'friend-one-039@example.invalid', 'email');
        insert into public.invites (invited_by, invited_phone, channel) values (d1, '+15559390001', 'sms');
        insert into public.invites (invited_by, invited_email, channel, claimed_by, claimed_at, status) values (d2, 'claimer-039@example.invalid', 'email', d3, now(), 'claimed');
        insert into public.invites (invited_by, invited_phone, channel) values (d2, '+15559390002', 'sms');
        v_rep := v_rep
          || test_harness.line('039: before anyone leaves, four invitations exist', (select count(*)::text from public.invites where invited_by in (d1, d2)), '4')
          || test_harness.line('039: the invitation links cascade (sender and claimer)', (
               select string_agg(a.attname || '=' || c.confdeltype::text, ',' order by a.attname)
                 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
                where c.conrelid = 'public.invites'::regclass and c.contype = 'f' and a.attname in ('invited_by', 'claimed_by')), 'claimed_by=c,invited_by=c');
        delete from auth.users where id = d1;
        v_rep := v_rep || test_harness.line('039: the invitations a person sent go when they go', (select count(*)::text from public.invites where invited_email = 'friend-one-039@example.invalid' or invited_phone = '+15559390001'), '0');
        v_rep := v_rep || test_harness.line('039: ...invitations other people sent stay', (select count(*)::text from public.invites where invited_by = d2), '2');
        delete from auth.users where id = d3;
        v_rep := v_rep || test_harness.line('039: an invitation someone claimed goes when the claimer goes (their email is theirs)', (select count(*)::text from public.invites where invited_email = 'claimer-039@example.invalid'), '0');
        v_rep := v_rep || test_harness.line('039: ...the sender''s unclaimed invitation stays', (select count(*)::text from public.invites where invited_phone = '+15559390002'), '1');

        -- 2. a departing person's name leaves other people's inboxes (needs a fresh person)
        insert into auth.users (id) values (d1), (d3);
        insert into public.notifications (user_id, type, other_user_id, message) values
          (d2, 'reaction', d1, '❤️ Departing loved your dish'),
          (d2, 'share_request', d1, '👥 Departing wants to share a meal with you'),
          (d2, 'entry_transferred', d1, '📖 "Dish" is now fully yours. Its owner closed their account.'),
          (d2, 'nudge_week', null, 'A nudge with nobody in it'),
          (d3, 'reaction', d2, '❤️ Staying loved your dish'),
          (d1, 'reaction', d2, '❤️ Staying loved your dish (to the person who leaves)');
        v_rep := v_rep || test_harness.line('039: before the person leaves, their inbox has things from them', (select count(*)::text from public.notifications where other_user_id = d1), '3');
        delete from auth.users where id = d1;
        v_rep := v_rep
          || test_harness.line('039: what was about them is gone from other inboxes (reaction, request)', (select count(*)::text from public.notifications where user_id = d2 and type in ('reaction', 'share_request')), '0')
          || test_harness.line('039: "this entry is now fully yours" stays, unlinked', (select count(*)::text from public.notifications where user_id = d2 and type = 'entry_transferred' and other_user_id is null), '1')
          || test_harness.line('039: ...and a nudge with nobody in it stays', (select count(*)::text from public.notifications where user_id = d2 and type = 'nudge_week'), '1')
          || test_harness.line('039: notifications about other people are untouched', (select count(*)::text from public.notifications where user_id = d3 and other_user_id = d2), '1')
          || test_harness.line('039: the person''s own inbox went with them', (select count(*)::text from public.notifications where user_id = d1), '0')
          || test_harness.line('039: the departing-person trigger runs before the delete', (
               select (t.tgtype & 2 = 2)::text || '/' || (t.tgtype & 8 = 8)::text from pg_trigger t where t.tgname = 'a_forget_departing_person' and t.tgrelid = 'public.profiles'::regclass), 'true/true')
          || test_harness.line('039: it cannot be called from outside', (
               select bool_or(has_function_privilege(r, 'public.forget_departing_person()', 'execute'))::text from (values ('anon'), ('authenticated')) x(r)), 'false');

        -- 2b. a person who is blocked, with a pending request to the blocker, can still be erased
        insert into auth.users (id) values (d1);
        insert into public.entries (id, owner_id, food) values (de2, d1, 'Requested dish');
        perform set_config('bb.offer', '1', true);
        insert into public.shares (entry_id, shared_by, shared_with) values (de2, d1, d2);
        perform set_config('bb.offer', '0', true);
        insert into public.blocks (blocker_id, blocked_id) values (d2, d1);
        begin
          delete from auth.users where id = d1;
          v_got := 'ok';
        exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep
          || test_harness.line('039: a person blocked by someone they had asked can still be erased', v_got, 'ok')
          || test_harness.line('039: ...and no request with their name is left in the blocker''s inbox', (select count(*)::text from public.notifications where user_id = d2 and message like '%wants to share a meal%'), '0');
        delete from public.entries where id = de2;

        -- 3. stored files nobody points to
        insert into auth.users (id) values (d1);
        insert into public.entries (id, owner_id, food) values (de1, d1, 'Kept dish') on conflict (id) do nothing;
        insert into storage.objects (bucket_id, name, created_at) values
          ('photos', d1 || '/' || de1 || '/live-photo.jpg',   now() - interval '9 days'),   -- the entry exists
          ('photos', d1 || '/' || de2 || '/gone-photo.jpg',   now() - interval '9 days'),   -- the entry does not
          ('photos', d1 || '/' || de2 || '/gone-thumb.jpg',   now() - interval '9 days'),
          ('photos', d1 || '/' || de2 || '/fresh-photo.jpg',  now() - interval '1 hour'),   -- too new to judge
          ('photos', d1 || '/not-a-uuid/odd.jpg',             now() - interval '9 days'),   -- not our shape
          ('photos', 'loose-file.jpg',                        now() - interval '9 days');
        select string_agg(path, ',' order by path) into v_list from public.orphan_photo_paths(interval '3 days', 200, false);
        v_rep := v_rep
          || test_harness.line('039: only files whose entry is gone and which are old enough are listed', v_list,
               d1 || '/' || de2 || '/gone-photo.jpg,' || d1 || '/' || de2 || '/gone-thumb.jpg')
          || test_harness.line('039: the list can be cut short', (select count(*)::text from public.orphan_photo_paths(interval '3 days', 1, false)), '1')
          || test_harness.line('039: a silly limit still gives a sensible list', (select count(*)::text from public.orphan_photo_paths(interval '3 days', -5, false)), '1')
          || test_harness.line('039: an absurdly short age is raised to an hour', (select count(*)::text from public.orphan_photo_paths(interval '0 seconds', 200, false) o where o.path like d1 || '/%'), '2')
          || test_harness.line('039: only the daily sweep can ask', (
               has_function_privilege('anon', 'public.orphan_photo_paths(interval, integer, boolean)', 'execute')::text || '/' ||
               has_function_privilege('authenticated', 'public.orphan_photo_paths(interval, integer, boolean)', 'execute')::text || '/' ||
               has_function_privilege('service_role', 'public.orphan_photo_paths(interval, integer, boolean)', 'execute')::text), 'false/false/true');
        -- the signed-in cannot call it even with a token
        v_rep := v_rep || test_harness.line('039: a signed-in person is refused', test_harness.as_user(d2, 'authenticated',
               $q$select count(*)::text from public.orphan_photo_paths()$q$), 'ERR:42501');

        -- the circuit breaker: a long list that looks wrong is not handed over
        begin
          insert into storage.objects (bucket_id, name, created_at)
            select 'photos', d1 || '/' || ('a9200000-0000-4000-8000-' || lpad(g::text, 12, '0')) || '/x.jpg', now() - interval '9 days'
              from generate_series(1, 150) g;
          begin
            select count(*) into v_n from public.orphan_photo_paths(interval '3 days', 200, false);
            v_got := 'listed ' || v_n;
          exception when others then v_got := 'ERR:' || sqlstate || ' ' || split_part(sqlerrm, ':', 1); end;
          v_rep := v_rep || test_harness.line('039: far too many unclaimed files is refused, not listed', v_got, 'ERR:P0001 too_many_unclaimed_files');
          select count(*) into v_n from public.orphan_photo_paths(interval '3 days', 1000, true) o where o.path like d1 || '/%';
          v_rep := v_rep || test_harness.line('039: ...unless someone who looked at them forces it', v_n::text, '152');
          raise exception 'UNDO_BULK';
        exception when others then
          if sqlerrm <> 'UNDO_BULK' then v_rep := v_rep || 'FAIL  039: the bulk files test crashed: ' || sqlerrm || E'\n'; end if;
        end;

        -- the other guard: files exist and no entry does (only three unclaimed files here, so the long-list rule cannot be what answers)
        select count(*) into v_all from public.entries;
        begin
          insert into storage.objects (bucket_id, name, created_at) values ('photos', d1 || '/' || de2 || '/lonely.jpg', now() - interval '9 days');
          delete from public.entries;
          begin
            select count(*) into v_n from public.orphan_photo_paths(interval '3 days', 200, false);
            v_got := 'listed ' || v_n;
          exception when others then v_got := 'ERR:' || sqlstate || ' ' || split_part(sqlerrm, ':', 1); end;
          raise exception 'UNDO_EMPTY_ENTRIES';
        exception when others then
          if sqlerrm <> 'UNDO_EMPTY_ENTRIES' then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end if;
        end;
        v_rep := v_rep
          || test_harness.line('039: with files but no entries at all, nothing is listed (a broken database must not look like a clean-up)', v_got, 'ERR:P0001 too_many_unclaimed_files')
          || test_harness.line('039: ...and that test did not lose any entry', (select count(*)::text from public.entries), v_all::text);
      end;
    end if;

    -- ---------- a paused person takes no new share; an email invitation's link is for that email (040) ----------
    if exists (select 1 from pg_proc where proname = 'shares_recipient_guard' and prosrc like '%recipient_unavailable%') then
      declare
        o1 constant uuid := 'aa000000-0000-4000-8000-000000000001';   -- the owner
        o2 constant uuid := 'aa000000-0000-4000-8000-000000000002';   -- the invited person (confirmed email)
        o3 constant uuid := 'aa000000-0000-4000-8000-000000000003';   -- someone else (confirmed email)
        o4 constant uuid := 'aa000000-0000-4000-8000-000000000004';   -- the invited person, but the email is not confirmed
        o5 constant uuid := 'aa000000-0000-4000-8000-000000000005';   -- a person who paused their account
        o6 constant uuid := 'aa000000-0000-4000-8000-000000000006';   -- a person who stopped taking shares
        o7 constant uuid := 'aa000000-0000-4000-8000-000000000007';   -- an ordinary person
        oe constant uuid := 'aa100000-0000-4000-8000-000000000001';   -- the entry
        i1 constant uuid := 'aa200000-0000-4000-8000-000000000001';   -- email invitation for o2
        i2 constant uuid := 'aa200000-0000-4000-8000-000000000002';   -- email invitation for o4
        i3 constant uuid := 'aa200000-0000-4000-8000-000000000003';   -- phone invitation
        i4 constant uuid := 'aa200000-0000-4000-8000-000000000004';   -- email invitation, written in capitals with spaces
        i5 constant uuid := 'aa200000-0000-4000-8000-000000000005';   -- email invitation, very old
        i6 constant uuid := 'aa200000-0000-4000-8000-000000000006';   -- email invitation for a person who will only open the app
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id, email, email_confirmed_at) values
          (o2, 'bound@e040.test', now()), (o3, 'other@e040.test', now()), (o7, 'seven@e040.test', now());
        insert into auth.users (id, email) values (o4, 'unconfirmed@e040.test');
        insert into auth.users (id) values (o1), (o5), (o6);
        update public.rate_limits set per_hour = 1000, per_day = 10000 where key in ('entries', 'invites_total');
        insert into public.entries (id, owner_id, status, food, place_name, ate_on) values (oe, o1, 'complete', 'invite dish', 'Place 040', current_date);
        update public.profiles set account_paused = true where id = o5;
        update public.profiles set sharing_paused = true where id = o6;

        -- 17.1: a new share to someone who has paused
        v_rep := v_rep
          || test_harness.line('040: a share to a paused account is refused', test_harness.as_user(o1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, oe, o1, o5)), 'ERR:42501')
          || test_harness.line('040: ...so is a share to someone who stopped taking shares', test_harness.as_user(o1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning 1) select count(*)::text from u$q$, oe, o1, o6)), 'ERR:42501')
          || test_harness.line('040: ...and nothing was created by the refusals', (select count(*)::text from public.shares where entry_id = oe), '0')
          || test_harness.line('040: a share to an ordinary person still works (as an offer)', test_harness.as_user(o1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning status) select status from u$q$, oe, o1, o7)), 'pending');
        delete from public.shares where entry_id = oe;
        update public.profiles set account_paused = false where id = o5;
        v_rep := v_rep || test_harness.line('040: once they resume, a share to them works', test_harness.as_user(o1, 'authenticated',
               format($q$with u as (insert into public.shares (entry_id, shared_by, shared_with) values (%L, %L, %L) returning status) select status from u$q$, oe, o1, o5)), 'pending');
        delete from public.shares where entry_id = oe;
        -- the paused person's own existing shares are not touched by a pause (decision 2026-10-10): a share already there stays
        insert into public.shares (entry_id, shared_by, shared_with) values (oe, o1, o3);
        update public.profiles set account_paused = true where id = o3;
        v_rep := v_rep || test_harness.line('040: a share that already exists survives the recipient pausing', (select count(*)::text from public.shares where entry_id = oe and shared_with = o3), '1');
        update public.profiles set account_paused = false where id = o3;
        delete from public.shares where entry_id = oe;

        -- 7.8: invitation links (the owner's setup steps run as no one in particular; the calls above left a person's identity behind)
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into public.invites (id, invited_by, entry_id, invited_email, channel) values
          (i1, o1, oe, 'bound@e040.test', 'email'), (i2, o1, oe, 'unconfirmed@e040.test', 'email'), (i4, o1, oe, '  Mixed.Case@E040.test ', 'email');
        insert into public.invites (id, invited_by, entry_id, invited_phone, channel) values (i3, o1, oe, '+15559400001', 'sms');
        insert into public.invites (id, invited_by, entry_id, invited_email, channel, created_at) values (i5, o1, oe, 'old@e040.test', 'email', now() - interval '400 days');
        insert into public.invites (id, invited_by, entry_id, invited_email, channel) values (i6, o1, oe, 'seven@e040.test', 'email');
        update public.invites set created_at = now() where id in (i1, i2, i3, i4);
        update public.rate_limits set enabled = true, days = 30 where key = 'invite_expiry';   -- (an earlier block leaves it switched off)

        -- (a check that reads a table must be its own statement: one statement sees the tables as they were when it began)
        v_rep := v_rep || test_harness.line('040: someone else following an email invitation''s link is told it is for another address', test_harness.as_user(o3, 'authenticated',
               format($q$select string_agg(coalesce(claimed_entry_id::text, 'none') || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i1)), 'none/other_email');
        v_rep := v_rep
          || test_harness.line('040: ...and gets no share', (select count(*)::text from public.shares where shared_with = o3), '0')
          || test_harness.line('040: ...and the invitation is still open for the right person', (select (claimed_by is null and status = 'pending')::text from public.invites where id = i1), 'true');
        v_rep := v_rep || test_harness.line('040: an account whose email is not confirmed is not that address either', test_harness.as_user(o4, 'authenticated',
               format($q$select string_agg(coalesce(claimed_entry_id::text, 'none') || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i2)), 'none/other_email');
        v_rep := v_rep
          || test_harness.line('040: ...and the invitation is still open', (select (claimed_by is null)::text from public.invites where id = i2), 'true');
        v_rep := v_rep || test_harness.line('040: the invited person following the link gets the offer', test_harness.as_user(o2, 'authenticated',
               format($q$select string_agg(claimed_entry_id::text || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i1)), oe || '/pending');
        v_rep := v_rep
          || test_harness.line('040: ...and the invitation is theirs', (select (claimed_by = o2 and status = 'claimed')::text from public.invites where id = i1), 'true')
          || test_harness.line('040: ...and so is the share, waiting for their answer', (select status from public.shares where entry_id = oe and shared_with = o2), 'pending');
        v_rep := v_rep || test_harness.line('040: a link followed again by the wrong person after it was claimed does nothing', test_harness.as_user(o3, 'authenticated',
               format($q$select count(*)::text from public.claim_pending_invites(%L)$q$, i1)), '0');
        v_rep := v_rep || test_harness.line('040: a phone invitation''s link still works for whoever follows it', test_harness.as_user(o3, 'authenticated',
               format($q$select string_agg(claimed_entry_id::text || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i3)), oe || '/pending');
        v_rep := v_rep
          || test_harness.line('040: capitals and stray spaces in the invited address do not matter', (
               select count(*)::text from public.invites where id = i4 and lower(btrim(invited_email)) = 'mixed.case@e040.test'), '1');
        insert into auth.users (id, email, email_confirmed_at) values ('aa000000-0000-4000-8000-000000000008', 'mixed.case@e040.test', now());
        v_rep := v_rep || test_harness.line('040: ...the person with that address claims it by the link', test_harness.as_user('aa000000-0000-4000-8000-000000000008', 'authenticated',
               format($q$select string_agg(claimed_entry_id::text || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i4)), oe || '/pending');
        v_rep := v_rep || test_harness.line('040: a link for an invitation that expired still says expired, not "other address"', test_harness.as_user(o3, 'authenticated',
               format($q$select string_agg(coalesce(claimed_entry_id::text, 'none') || '/' || share_status, ',') from public.claim_pending_invites(%L)$q$, i5)), 'none/expired');
        v_rep := v_rep || test_harness.line('040: the sweep that runs on opening the app still claims an invitation for the confirmed email', test_harness.as_user(o7, 'authenticated',
               $q$select count(*)::text from public.claim_pending_invites()$q$), '1');
        v_rep := v_rep || test_harness.line('040: an unsigned caller gets nothing', test_harness.as_user(null, 'anon',
               format($q$select count(*)::text from public.claim_pending_invites(%L)$q$, i2)), 'ERR:42501');
      end;
    end if;

    -- ---------- disposable email is refused; abuse shows up for the admin; page views can be pruned; the special-permission surface is reviewed (041, audit 9.6, 9.7, 4.7, 7.10) ----------
    if to_regprocedure('public.admin_abuse_signals()') is not null then
      declare
        a1 constant uuid := 'ab000000-0000-4000-8000-000000000001';   -- an admin
        a2 constant uuid := 'ab000000-0000-4000-8000-000000000002';   -- an ordinary person
        a5 constant uuid := 'ab000000-0000-4000-8000-000000000005';
        a6 constant uuid := 'ab000000-0000-4000-8000-000000000006';
        s1 constant uuid := 'ab000000-0000-4000-8000-000000000011';   -- sends 31 shares in an hour
        s2 constant uuid := 'ab000000-0000-4000-8000-000000000012';   -- sends 29
        s3 constant uuid := 'ab000000-0000-4000-8000-000000000013';   -- sends 16 invitations
        s4 constant uuid := 'ab000000-0000-4000-8000-000000000014';   -- makes 100 entries
        s5 constant uuid := 'ab000000-0000-4000-8000-000000000015';   -- is reported by 3
        s6 constant uuid := 'ab000000-0000-4000-8000-000000000016';   -- is blocked by 5
        s7 constant uuid := 'ab000000-0000-4000-8000-000000000017';   -- is reported by 2
        e1 constant uuid := 'ab100000-0000-4000-8000-000000000001';
        e2 constant uuid := 'ab100000-0000-4000-8000-000000000002';
        v_got text;
        v_n integer;
        v_old integer;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (a1), (a2), (s1), (s2), (s3), (s4), (s5), (s6), (s7);
        insert into public.admins (user_id) values (a1);

        -- 9.6: the list
        v_rep := v_rep
          || test_harness.line('041: a listed domain is blocked', public.email_domain_blocked('someone@mailinator.com')::text, 'true')
          || test_harness.line('041: ...in any case', public.email_domain_blocked(' Someone@MAILINATOR.com ')::text, 'true')
          || test_harness.line('041: ...and a subdomain of it', public.email_domain_blocked('x@box.mailinator.com')::text, 'true')
          || test_harness.line('041: ...and when the address has two at-signs, the last one counts', public.email_domain_blocked('a@b@mailinator.com')::text, 'true')
          || test_harness.line('041: an ordinary address is not blocked', public.email_domain_blocked('x@gmail.com')::text, 'false')
          || test_harness.line('041: a lookalike that merely ends the same is not blocked', public.email_domain_blocked('x@notreallymailinator.com')::text, 'false')
          || test_harness.line('041: a listed name used as a subdomain of something else is not blocked', public.email_domain_blocked('x@mailinator.com.example.org')::text, 'false')
          || test_harness.line('041: no address and no domain are not blocked', coalesce(public.email_domain_blocked(null)::text, 'null') || '/' || public.email_domain_blocked('')::text || '/' || public.email_domain_blocked('nobody@')::text, 'false/false/false')
          || test_harness.line('041: the seed list has well over a hundred services', (select (count(*) > 120)::text from public.blocked_email_domains), 'true')
          || test_harness.line('041: no everyday provider is on it', (select count(*)::text from public.blocked_email_domains
                where domain in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com', 'privaterelay.appleid.com', 'duck.com', 'simplelogin.com', 'gmx.com')), '0')
          || test_harness.line('050: nobody can ask the database whether an address is blocked (the early question was dropped: it let a stranger read the list)', (to_regprocedure('public.email_domain_allowed(text)') is null)::text, 'true')
          || test_harness.line('050: ...a signed-out visitor asking anyway gets "no such function"', test_harness.as_user(null, 'anon', $q$select public.email_domain_allowed('x@mailinator.com')::text$q$), 'ERR:42883')
          || test_harness.line('050: ...and so does a signed-in person', test_harness.as_user(a2, 'authenticated', $q$select public.email_domain_allowed('x@yopmail.com')::text$q$), 'ERR:42883')
          || test_harness.line('041: the underlying check is closed to the app''s roles and open to the auth service', (
               has_function_privilege('anon', 'public.email_domain_blocked(text)', 'execute')::text || '/' ||
               has_function_privilege('authenticated', 'public.email_domain_blocked(text)', 'execute')::text || '/' ||
               has_function_privilege('supabase_auth_admin', 'public.email_domain_blocked(text)', 'execute')::text), 'false/false/true')
          || test_harness.line('041: the list itself cannot be read directly', test_harness.as_user(a2, 'authenticated', 'select count(*)::text from public.blocked_email_domains'), 'ERR:42501')
          || test_harness.line('041: ...or by the signed out', test_harness.as_user(null, 'anon', 'select count(*)::text from public.blocked_email_domains'), 'ERR:42501')
          || test_harness.line('041: the guard cannot be called from outside', (
               select bool_or(has_function_privilege(r, 'public.email_signup_guard()', 'execute'))::text from (values ('anon'), ('authenticated')) x(r)), 'false')
          || test_harness.line('041: the guard sits on sign-up and on email changes, and fires after the age check', (
               select (t.tgtype & 2 = 2)::text || '/' || (t.tgtype & 4 = 4)::text || '/' || (t.tgtype & 16 = 16)::text || '/' || (t.tgname > 'a_legal_signup_guard')::text
                 from pg_trigger t where t.tgname = 'b_email_domain_guard' and t.tgrelid = 'auth.users'::regclass), 'true/true/true/true');

        -- the guard (switched on for these statements: the owner cannot act as the auth service's role)
        perform set_config('atewithme.enforce_email_domains', 'on', true);
        begin insert into auth.users (id, email) values (a5, 'x@mailinator.com'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: a sign-up with a disposable address is refused', v_got, 'ERR:P0001');
        begin insert into auth.users (id, email) values (a5, 'fine@example.org'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: ...an ordinary one goes through', v_got, 'ok');
        begin update auth.users set email = 'y@guerrillamail.com' where id = a5; v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: changing to a disposable address is refused', v_got, 'ERR:P0001');
        begin update auth.users set email = 'other@example.org' where id = a5; v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: ...changing to an ordinary one is fine', v_got, 'ok');
        begin update auth.users set raw_user_meta_data = '{"x": 1}' where id = a5; v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: ...and other changes are not checked', v_got, 'ok');
        perform set_config('atewithme.enforce_email_domains', 'off', true);
        begin insert into auth.users (id, email) values (a6, 'q@mailinator.com'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep || test_harness.line('041: the database owner (seeds, tools) is not checked', v_got, 'ok');

        -- the admin's way to change the list
        v_rep := v_rep
          || test_harness.line('041: an ordinary person cannot block a domain', test_harness.as_user(a2, 'authenticated', $q$select public.admin_block_email_domain('spam-test.example')$q$), 'ERR:42501')
          || test_harness.line('041: the signed out cannot', test_harness.as_user(null, 'anon', $q$select public.admin_block_email_domain('spam-test.example')$q$), 'ERR:42501')
          || test_harness.line('041: an admin can, and the name is tidied', test_harness.as_user(a1, 'authenticated', $q$select public.admin_block_email_domain('  @Spam-Test.Example ')$q$), 'spam-test.example')
          || test_harness.line('041: ...twice is the same as once', test_harness.as_user(a1, 'authenticated', $q$select public.admin_block_email_domain('spam-test.example', 'again')$q$), 'spam-test.example')
          || test_harness.line('041: an everyday provider cannot be blocked', test_harness.as_user(a1, 'authenticated', $q$select public.admin_block_email_domain('gmail.com')$q$), 'ERR:22023')
          || test_harness.line('041: nor a school or government', test_harness.as_user(a1, 'authenticated', $q$select public.admin_block_email_domain('school.edu')$q$), 'ERR:22023')
          || test_harness.line('041: nor something that is not a domain', test_harness.as_user(a1, 'authenticated', $q$select public.admin_block_email_domain('not a domain; drop table x')$q$), 'ERR:22023')
          || test_harness.line('041: the admin sees the list', test_harness.as_user(a1, 'authenticated', $q$select (count(*) > 120 and bool_or(domain = 'spam-test.example'))::text from public.admin_list_blocked_domains()$q$), 'true')
          || test_harness.line('041: an ordinary person sees none of it', test_harness.as_user(a2, 'authenticated', $q$select count(*)::text from public.admin_list_blocked_domains()$q$), '0');
        v_rep := v_rep
          || test_harness.line('041: the new domain is blocked at once', public.email_domain_blocked('x@spam-test.example')::text, 'true')
          || test_harness.line('041: ...exactly once in the list', (select count(*)::text from public.blocked_email_domains where domain = 'spam-test.example'), '1');
        v_rep := v_rep
          || test_harness.line('041: an ordinary person cannot unblock', test_harness.as_user(a2, 'authenticated', $q$select public.admin_unblock_email_domain('spam-test.example')::text$q$), 'ERR:42501')
          || test_harness.line('041: an admin can', test_harness.as_user(a1, 'authenticated', $q$select public.admin_unblock_email_domain(' Spam-Test.Example ')::text$q$), '1')
          || test_harness.line('041: ...and again finds nothing to remove', test_harness.as_user(a1, 'authenticated', $q$select public.admin_unblock_email_domain('spam-test.example')::text$q$), '0');
        v_rep := v_rep || test_harness.line('041: after that the domain is no longer blocked', public.email_domain_blocked('x@spam-test.example')::text, 'false');

        -- 9.7: abuse signals
        update public.profiles set name = 'Burst-' || right(id::text, 2) where id in (s1, s2, s3, s4, s5, s6, s7);
        insert into public.entries (id, owner_id, status, food, place_name, ate_on) values (e1, s1, 'complete', 'burst dish', 'Burst Place', current_date), (e2, s2, 'complete', 'burst dish 2', 'Burst Place', current_date);
        insert into auth.users (id) select ('ab200000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 40) g;
        insert into public.shares (entry_id, shared_by, shared_with)
          select e1, s1, ('ab200000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 31) g;
        insert into public.shares (entry_id, shared_by, shared_with)
          select e2, s2, ('ab200000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 29) g;
        insert into public.invites (invited_by, invited_phone, channel)
          select s3, '+1555941' || lpad(g::text, 4, '0'), 'sms' from generate_series(1, 16) g;
        insert into public.entries (id, owner_id, status, food)
          select ('ab300000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, s4, 'draft', 'bulk ' || g from generate_series(1, 100) g;
        insert into public.reports (reporter_id, reported_id, reason) values (a1, s5, 'spam'), (a2, s5, 'spam'), (s1, s5, 'spam'), (a1, s7, 'spam'), (a2, s7, 'spam'), (a1, s5, 'spam');
        insert into public.blocks (blocker_id, blocked_id, kind)
          select ('ab200000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, s6, 'block' from generate_series(1, 5) g;
        insert into auth.users (id, email, created_at) select ('ab400000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'wave' || g || '@wave-domain.test', now() from generate_series(1, 5) g;
        insert into auth.users (id, email, created_at) select ('ab500000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'person' || g || '@gmail.com', now() from generate_series(1, 6) g;
        v_rep := v_rep
          || test_harness.line('041: the admin sees who sent 31 shares in an hour', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where kind = 'share_burst' and subject like 'Burst-11 %'$q$), '1')
          || test_harness.line('041: ...but not the one who sent 29', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where subject like 'Burst-12 %'$q$), '0')
          || test_harness.line('041: ...and sees 16 invitations in an hour', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where kind = 'invite_burst' and subject like 'Burst-13 %'$q$), '1')
          || test_harness.line('041: ...and 100 entries in an hour', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where kind = 'entry_burst' and subject like 'Burst-14 %'$q$), '1')
          || test_harness.line('041: ...and someone reported by 3 different people (the same reporter twice counts once)', test_harness.as_user(a1, 'authenticated', $q$select n::text from public.admin_abuse_signals() where kind = 'report_target' and subject like 'Burst-15 %'$q$), '3')
          || test_harness.line('041: ...but not someone reported by 2', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where subject like 'Burst-17 %'$q$), '0')
          || test_harness.line('041: ...and someone blocked by 5 different people', test_harness.as_user(a1, 'authenticated', $q$select n::text from public.admin_abuse_signals() where kind = 'block_target' and subject like 'Burst-16 %'$q$), '5')
          || test_harness.line('041: ...and five new accounts from one unusual email domain', test_harness.as_user(a1, 'authenticated', $q$select n::text from public.admin_abuse_signals() where kind = 'new_account_burst' and subject = 'wave-domain.test'$q$), '5')
          || test_harness.line('041: ...but not six from an everyday provider', test_harness.as_user(a1, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals() where subject = 'gmail.com'$q$), '0')
          || test_harness.line('041: an ordinary person sees no signals', test_harness.as_user(a2, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals()$q$), '0')
          || test_harness.line('041: the signed out cannot ask', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.admin_abuse_signals()$q$), 'ERR:42501');

        -- 4.7: page views
        insert into public.events (user_id, name, props, created_at) values
          (a2, 'page_view', '{}', now() - interval '200 days'), (a2, 'page_view', '{}', now() - interval '201 days'), (a2, 'page_view', '{}', now() - interval '365 days'),
          (a2, 'session_start', '{}', now() - interval '200 days'), (a2, 'page_view', '{}', now() - interval '2 days');
        select count(*) into v_old from public.events where name = 'page_view' and created_at < now() - interval '180 days';
        begin perform public.prune_page_views(interval '29 days'); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep
          || test_harness.line('041: page views cannot be pruned to less than 30 days', v_got, 'ERR:P0001')
          || test_harness.line('041: pruning is for the service role only', (
               has_function_privilege('anon', 'public.prune_page_views(interval, integer)', 'execute')::text || '/' ||
               has_function_privilege('authenticated', 'public.prune_page_views(interval, integer)', 'execute')::text || '/' ||
               has_function_privilege('service_role', 'public.prune_page_views(interval, integer)', 'execute')::text), 'false/false/true')
          || test_harness.line('041: a signed-in person cannot prune', test_harness.as_user(a1, 'authenticated', $q$select public.prune_page_views(interval '180 days')::text$q$), 'ERR:42501');
        select public.prune_page_views(interval '180 days', 1) into v_n;
        v_rep := v_rep
          || test_harness.line('041: old page views are deleted, and the count is right', v_n::text, v_old::text)
          || test_harness.line('041: ...nothing old is left', (select count(*)::text from public.events where name = 'page_view' and created_at < now() - interval '180 days'), '0')
          || test_harness.line('041: ...a recent page view stays', (select count(*)::text from public.events where user_id = a2 and name = 'page_view'), '1')
          || test_harness.line('041: ...and other kinds of event stay, however old', (select count(*)::text from public.events where user_id = a2 and name = 'session_start'), '1');

        -- 7.10: the special-permission surface is reviewed: a new function that signed-in or signed-out people can call
        -- makes these fail until it has been looked at and added here
        -- TEMPORARY: the two function-review checks below leave out functions whose name starts with "tw_" (the TerraWatch hackathon
        -- project that shares the beta stage, not part of 8w/me, see supabase/ENVIRONMENTS.md "Unrelated projects on the beta stage").
        -- Remove the `not like 'tw\_%'` lines when the hackathon objects have moved to their owner's own account. Only that prefix is skipped.
        v_rep := v_rep
          || test_harness.line('review: the signed-out can call no special-permission function at all (050)', (
               select coalesce(string_agg(p.proname, ',' order by p.proname collate "C"), '') from pg_proc p
                where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
                  and p.proname not like 'tw\_%'), '')
          || test_harness.line('review: every special-permission function pins its search path', (
               select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef
                  and not coalesce(p.proconfig::text like '%search_path%', false)), '0')
          || test_harness.line('review: the special-permission functions a signed-in person can call are exactly the reviewed list', (
               select string_agg(p.proname, ',' order by p.proname collate "C") from pg_proc p
                where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
                  and p.proname not like 'tw\_%'),
               -- includes the four push-notification functions (054): migration 054 is on the beta stage ahead of its release, and they were reviewed there;
               -- the five paged admin functions of 064; the top-loggers report of 069 (admin_top_loggers); the place look-up counter of 066 (place_take_slot);
               -- and the four knowledge-graph functions that are on the beta stage (the KG project, not part of 8w/me: admin_kg_*, bb_community_dishes, kg_set_entry_dish)
               'accept_legal_terms,accept_share,admin_abuse_signals,admin_attention_counts,admin_audit_page,admin_block_email_domain,admin_funnel,admin_kg_unresolved_terms,admin_kg_venue_candidates,admin_last_job_runs,admin_list_audit_log,admin_list_blocked_domains,admin_list_rate_limits,admin_list_reports,admin_list_roles,admin_overview,admin_pages,admin_people,admin_people_page,admin_rate_limit_changes,admin_reports_page,admin_reset_rate_limit,admin_resolve_report,admin_retention,admin_second_factor_state,admin_set_expiry,admin_set_rate_limit,admin_set_role,admin_set_second_factor_required,admin_sharing,admin_top_loggers,admin_unblock_email_domain,admin_weekly,admin_weekly_recent,ai_take_slot,bb_can_see_person,bb_community_dishes,bb_is_admin,bb_is_blocked_by,bb_my_access,bb_owns_entry,bb_photos_within_cap,bb_recommend_places,bb_visible_people,block_user,claim_pending_invites,decline_share,get_notification_prefs,kg_set_entry_dish,place_take_slot,register_push_device,remove_push_device,report_client_error,report_possible_duplicate,resolve_duplicate_by_removing_mine,set_notification_prefs')
          || test_harness.line('review: every admin function checks that the caller is an admin', (
               select coalesce(string_agg(p.proname, ','), '') from pg_proc p
                where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname like 'admin\_%'
                  and p.proname <> 'admin_second_factor_state'   -- answers by the admin LIST at any session level, so the page can ask for the code (047)
                  and has_function_privilege('authenticated', p.oid, 'execute') and p.prosrc !~ 'bb_is_admin'), '')
          || test_harness.line('review: the one view that runs with its owner''s rights reaches only signed-in people, and shows only where and when', (
               has_table_privilege('anon', 'public.entry_signatures', 'select')::text || '/' || has_table_privilege('authenticated', 'public.entry_signatures', 'select')::text || '/' ||
               (select string_agg(attname, ',' order by attnum) from pg_attribute where attrelid = 'public.entry_signatures'::regclass and attnum > 0 and not attisdropped)),
               'false/true/id,owner_id,place_name,ate_on,coords,created_at')
          || test_harness.line('review: the tables with no policy at all are closed to the app''s roles', (
               select coalesce(string_agg(c.relname, ',' order by c.relname), '') from pg_class c
                where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
                  and not exists (select 1 from pg_policy pol where pol.polrelid = c.oid)
                  and (has_table_privilege('anon', c.oid, 'select, insert, update, delete') or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'))), '');
      end;
    end if;

    -- ---------- what admins do is recorded, and the record cannot be edited (042, audit 12.4, 7.11) ----------
    if to_regprocedure('public.admin_list_audit_log(integer)') is not null then
      declare
        u1 constant uuid := 'ac000000-0000-4000-8000-000000000001';   -- an admin
        u2 constant uuid := 'ac000000-0000-4000-8000-000000000002';   -- an ordinary person
        u3 constant uuid := 'ac000000-0000-4000-8000-000000000003';   -- someone who is reported
        u4 constant uuid := 'ac000000-0000-4000-8000-000000000004';   -- becomes an admin by hand, then stops
        u5 constant uuid := 'ac000000-0000-4000-8000-000000000005';   -- an admin who leaves
        v_rid uuid;
        v_got text;
        v_before bigint;
        v_last text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (u1), (u2), (u3);
        update public.profiles set name = 'Audit Admin' where id = u1;
        insert into public.admins (user_id) values (u1);
        v_rep := v_rep || test_harness.line('042: making an admin by hand is recorded, with nobody as the actor', (
               select count(*)::text from public.admin_audit_log where action = 'admin.added' and subject = u1::text and actor is null), '1');

        -- the log is closed
        v_rep := v_rep
          || test_harness.line('042: a signed-in person cannot read the log directly', test_harness.as_user(u2, 'authenticated', 'select count(*)::text from public.admin_audit_log'), 'ERR:42501')
          || test_harness.line('042: ...even an admin', test_harness.as_user(u1, 'authenticated', 'select count(*)::text from public.admin_audit_log'), 'ERR:42501')
          || test_harness.line('042: ...nor the signed out', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_audit_log'), 'ERR:42501')
          || test_harness.line('042: ...nor write to it', test_harness.as_user(u1, 'authenticated', $q$with i as (insert into public.admin_audit_log (action) values ('x') returning 1) select count(*)::text from i$q$), 'ERR:42501');
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        begin update public.admin_audit_log set action = 'edited'; v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep || test_harness.line('042: no row can be changed, even by the database owner', v_got, 'ERR:P0001 audit_log_is_append_only');
        begin delete from public.admin_audit_log; v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep || test_harness.line('042: ...or removed', v_got, 'ERR:P0001 audit_log_is_append_only');

        -- a person signing up writes nothing
        select count(*) into v_before from public.admin_audit_log;
        insert into auth.users (id) values (u4);
        v_rep := v_rep || test_harness.line('042: an ordinary sign-up writes no audit row', (select (count(*) = v_before)::text from public.admin_audit_log), 'true');

        -- roles
        v_rep := v_rep
          || test_harness.line('042: an admin sets a role', test_harness.as_user(u1, 'authenticated', format($q$select public.admin_set_role(%L, 'power')$q$, u2)), 'power')
          || test_harness.line('042: an ordinary person cannot', test_harness.as_user(u2, 'authenticated', format($q$select public.admin_set_role(%L, 'general')$q$, u3)), 'ERR:P0001');
        v_rep := v_rep
          || test_harness.line('042: ...the role is recorded with the admin as the actor', (select count(*)::text from public.admin_audit_log where action = 'role.insert' and subject = u2::text and actor = u1 and detail ->> 'role' = 'power'), '1')
          || test_harness.line('042: ...and the refused attempt left no row', (select count(*)::text from public.admin_audit_log where subject = u3::text), '0');
        v_rep := v_rep || test_harness.line('042: changing it again is recorded with what it was', test_harness.as_user(u1, 'authenticated', format($q$select public.admin_set_role(%L, 'general')$q$, u2)), 'general');
        v_rep := v_rep || test_harness.line('042: ...as an update', (select count(*)::text from public.admin_audit_log where action = 'role.update' and subject = u2::text and detail ->> 'was' = 'power' and detail ->> 'role' = 'general'), '1');

        -- a report resolved, and a person's sharing paused by an admin
        insert into public.reports (reporter_id, reported_id, reason) values (u2, u3, 'spam') returning id into v_rid;
        v_rep := v_rep || test_harness.line('042: an admin pauses a reported person''s sharing', test_harness.as_user(u1, 'authenticated', format($q$select public.admin_resolve_report(%L, 'pause_sharing', 'test')::text$q$, v_rid)), '');
        v_rep := v_rep
          || test_harness.line('042: ...the report being actioned is recorded', (select count(*)::text from public.admin_audit_log where action = 'report.actioned' and subject = v_rid::text and actor = u1), '1')
          || test_harness.line('042: ...and so is the pause, as done by someone else', (select count(*)::text from public.admin_audit_log where action = 'sharing.paused_by_other' and subject = u3::text and actor = u1), '1');
        v_rep := v_rep || test_harness.line('042: a person pausing or resuming their own sharing is not an admin action', test_harness.as_user(u3, 'authenticated', format($q$with u as (update public.profiles set sharing_paused = false where id = %L returning 1) select count(*)::text from u$q$, u3)), '1');
        v_rep := v_rep || test_harness.line('042: ...so nothing is recorded for it', (select count(*)::text from public.admin_audit_log where action = 'sharing.resumed_by_other'), '0');

        -- limits
        v_rep := v_rep || test_harness.line('042: an admin changes a limit', test_harness.as_user(u1, 'authenticated', $q$select public.admin_set_rate_limit('reactions', 61, 301, null, true)::text$q$), '');
        v_rep := v_rep || test_harness.line('042: ...it is recorded with before and after', (select count(*)::text from public.admin_audit_log
              where action = 'limit.changed' and subject = 'reactions' and actor = u1 and (detail -> 'now' ->> 'per_hour') = '61' and (detail -> 'was' ->> 'per_hour') is not null), '1');

        -- the blocked-email list
        v_rep := v_rep || test_harness.line('042: an admin blocks a domain', test_harness.as_user(u1, 'authenticated', $q$select public.admin_block_email_domain('audit-test.example')$q$), 'audit-test.example');
        v_rep := v_rep || test_harness.line('042: an admin unblocks it', test_harness.as_user(u1, 'authenticated', $q$select public.admin_unblock_email_domain('audit-test.example')::text$q$), '1');
        v_rep := v_rep || test_harness.line('042: both are recorded', (select string_agg(action, ',' order by id) from public.admin_audit_log where subject = 'audit-test.example' and actor = u1), 'email_domain.blocked,email_domain.unblocked');

        -- by hand, in the SQL editor: no actor
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into public.admins (user_id) values (u4);
        delete from public.admins where user_id = u4;
        v_rep := v_rep || test_harness.line('042: adding and removing an admin by hand is recorded', (select string_agg(action || '/' || coalesce(actor::text, 'none'), ',' order by id) from public.admin_audit_log where subject = u4::text), 'admin.added/none,admin.removed/none');

        -- reading it
        select action into v_last from public.admin_audit_log order by id desc limit 1;
        v_rep := v_rep
          || test_harness.line('042: an admin reads the latest first', test_harness.as_user(u1, 'authenticated', $q$select action from public.admin_list_audit_log(1)$q$), v_last)
          || test_harness.line('042: ...with the actor''s name', test_harness.as_user(u1, 'authenticated', format($q$select actor_name from public.admin_list_audit_log(500) where subject = %L and action = 'role.insert'$q$, u2::text)), 'Audit Admin')
          || test_harness.line('042: ...and a silly limit still gives a sensible answer', test_harness.as_user(u1, 'authenticated', $q$select (count(*) between 1 and 500)::text from public.admin_list_audit_log(-3)$q$), 'true')
          || test_harness.line('042: an ordinary person sees nothing', test_harness.as_user(u2, 'authenticated', $q$select count(*)::text from public.admin_list_audit_log()$q$), '0')
          || test_harness.line('042: the signed out cannot ask', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.admin_list_audit_log()$q$), 'ERR:42501');

        -- the record outlives the people in it
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (u5);
        update public.profiles set name = 'Leaving Admin' where id = u5;
        insert into public.admins (user_id) values (u5);
        v_rep := v_rep || test_harness.line('042: (setup) an admin does something', test_harness.as_user(u5, 'authenticated', $q$select public.admin_block_email_domain('gone-actor.example')$q$), 'gone-actor.example');
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        delete from auth.users where id = u5;
        v_rep := v_rep
          || test_harness.line('042: erasing that admin leaves what they did in the record', (select count(*)::text from public.admin_audit_log where actor = u5 and action = 'email_domain.blocked'), '1')
          || test_harness.line('042: ...and the admin reads it with no name for them', test_harness.as_user(u1, 'authenticated', $q$select count(*)::text from public.admin_list_audit_log(500) where subject = 'gone-actor.example' and actor_name is null$q$), '1');

        -- shape
        begin insert into public.admin_audit_log (action, detail) values ('x', jsonb_build_object('a', repeat('x', 5000))); v_got := 'ok'; exception when others then v_got := 'ERR:' || sqlstate; end;
        v_rep := v_rep
          || test_harness.line('042: a row cannot carry a huge detail', v_got, 'ERR:23514')
          || test_harness.line('042: the writers cannot be called from outside', (
               select bool_or(has_function_privilege(r, f, 'execute'))::text from (values ('anon'), ('authenticated')) x(r),
                 (values ('public.audit_admin_change()'), ('public.audit_log_append_only()')) y(f)), 'false')
          || test_harness.line('042: every watched table has its trigger', (
               select string_agg(t.tgname, ',' order by t.tgname) from pg_trigger t where t.tgname in ('audit_user_roles', 'audit_admins', 'audit_rate_limits', 'audit_blocked_domains', 'audit_reports', 'audit_sharing_pause') and not t.tgisinternal),
               'audit_admins,audit_blocked_domains,audit_rate_limits,audit_reports,audit_sharing_pause,audit_user_roles');
      end;
    end if;

    -- ---------- the retention report gives the same numbers, in linear time (043, audit 8.4) ----------
    -- The reference below is the formula the report used before 043 (it was slow, not wrong): written out here so the
    -- two can be compared on a spread of people who sit on either side of every limit.
    if exists (select 1 from pg_proc where proname = 'admin_retention' and prosrc like '%entry_span%') then
      declare
        r0 constant uuid := 'ad000000-0000-4000-8000-000000000000';   -- an admin
        v_ref text;
        v_new text;
        v_cohort bigint;
        v_back bigint;
        i int;
        pid uuid;
        started timestamptz;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (r0);
        insert into public.admins (user_id) values (r0);
        -- 14 people, each started 40 days ago, with activity that ends just before / exactly at / just after each limit
        for i in 1 .. 14 loop
          pid := ('ad000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
          insert into auth.users (id) values (pid);
          started := now() - interval '40 days';
          update public.profiles set created_at = started where id = pid;
          if i = 1 then null;                                                                                                  -- nothing at all
          elsif i = 2 then insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '6 days 23 hours');   -- an entry just short of 7 days
          elsif i = 3 then insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '7 days');            -- exactly 7 days
          elsif i = 4 then insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started + interval '7 days 1 second');
          elsif i = 5 then insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started + interval '29 days 23 hours');
          elsif i = 6 then insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started + interval '30 days');
          elsif i = 7 then insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '35 days');
          elsif i = 8 then                                                                                                        -- both, the latest being the event
            insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '3 days');
            insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started + interval '9 days');
          elsif i = 9 then                                                                                                        -- both, the latest being the entry
            insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '31 days');
            insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started + interval '1 day');
          elsif i = 10 then                                                                                                       -- activity BEFORE the profile existed: it moves the start earlier
            insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started - interval '12 days');
            insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', started - interval '3 days');
          elsif i = 11 then update public.profiles set created_at = now() - interval '3 days' where id = pid;                      -- too new for any window
          elsif i = 12 then update public.profiles set created_at = now() - interval '8 days' where id = pid;                      -- old enough for 7 days only
          elsif i = 13 then
            update public.profiles set created_at = now() - interval '8 days' where id = pid;
            insert into public.events (user_id, name, props, created_at) values (pid, 'page_view', '{}', now() - interval '1 day');  -- came back inside the 7-day window
          else
            insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '10 days');
            insert into public.entries (owner_id, status, food, created_at) values (pid, 'complete', 'x', started + interval '40 days');
          end if;
        end loop;

        -- the formula as it was before 043
        with first_seen as (
          select p.id as user_id, least(coalesce((select min(e.created_at) from public.entries e where e.owner_id = p.id), p.created_at),
                                        coalesce((select min(ev.created_at) from public.events ev where ev.user_id = p.id), p.created_at), p.created_at) as started
            from public.profiles p),
        activity as (select owner_id as user_id, created_at from public.entries union all select user_id, created_at from public.events),
        flags as (
          select f.user_id, f.started <= now() - interval '7 days' as eligible_7, f.started <= now() - interval '30 days' as eligible_30,
                 exists (select 1 from activity a where a.user_id = f.user_id and a.created_at >= f.started + interval '7 days') as back_7,
                 exists (select 1 from activity a where a.user_id = f.user_id and a.created_at >= f.started + interval '30 days') as back_30
            from first_seen f)
        select string_agg(x, ' ' order by x) into v_ref from (
          select '7/' || count(*) filter (where eligible_7) || '/' || count(*) filter (where eligible_7 and back_7) || '/' ||
                 coalesce(round(100.0 * count(*) filter (where eligible_7 and back_7) / nullif(count(*) filter (where eligible_7), 0), 0)::text, 'null') as x from flags
          union all
          select '30/' || count(*) filter (where eligible_30) || '/' || count(*) filter (where eligible_30 and back_30) || '/' ||
                 coalesce(round(100.0 * count(*) filter (where eligible_30 and back_30) / nullif(count(*) filter (where eligible_30), 0), 0)::text, 'null') from flags) t;
        v_rep := v_rep || test_harness.line('043: (setup) the reference formula sees a spread of people', (select (v_ref is not null)::text), 'true');
        v_rep := v_rep || test_harness.line('043: the new report gives exactly the numbers the old formula gives', test_harness.as_user(r0, 'authenticated',
          $q$select string_agg(x, ' ' order by x) from (select window_days || '/' || cohort || '/' || returned || '/' || coalesce(pct::text, 'null') as x from public.admin_retention()) t$q$), v_ref);
        v_rep := v_rep || test_harness.line('043: ...and those numbers are not trivial (some people came back, some did not)', (
          select (split_part(split_part(v_ref, '7/', 2), '/', 1)::int > 5 and split_part(split_part(v_ref, '7/', 2), '/', 2)::int > 0
                  and split_part(split_part(v_ref, '7/', 2), '/', 2)::int < split_part(split_part(v_ref, '7/', 2), '/', 1)::int)::text), 'true');
        v_rep := v_rep || test_harness.line('043: an ordinary person gets empty numbers, nothing about anyone (as before: an aggregate always answers)', test_harness.as_user('ad000000-0000-4000-8000-000000000002', 'authenticated',
          $q$select count(*)::text || '/' || count(*) filter (where cohort <> 0 or returned <> 0 or pct is not null) from public.admin_retention()$q$), '2/0');
        v_rep := v_rep || test_harness.line('043: the signed out cannot ask', test_harness.as_user(null, 'anon', $q$select count(*)::text from public.admin_retention()$q$), 'ERR:42501');
      end;
    end if;

    -- ---------- the connections directory and the look-alike view answer exactly as before, faster (044, audit 8.4) ----------
    -- A web of 16 people is built (accepted, waiting and declined shares, an expired offer, blocks, mutes, always-accept, paused accounts,
    -- near-identical place names, dates a day apart) and, for each person, the new rules are compared with the old ones, which are
    -- written out here. Who can see whom must not change at all.
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profile_directory'
                and policyname = 'profile_directory: you and your connections' and qual not like '%bb_can_see_person%') then
      declare
        n constant int := 16;
        pids uuid[] := '{}';
        eids uuid[] := '{}';
        i int;
        j int;
        r int;
        u uuid;
        v_ref text;
        v_new text;
        v_bad_dir text := '';
        v_bad_sig text := '';
        v_dir_total int := 0;
        v_sig_total int := 0;
        v_connections int := 0;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        for i in 1 .. n loop
          pids[i] := ('ae000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
          eids[i] := ('ae100000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
        end loop;
        insert into auth.users (id) select unnest(pids);
        update public.profiles set name = 'Web ' || right(id::text, 2) where id = any (pids);
        for i in 1 .. n loop
          insert into public.entries (id, owner_id, status, food, place_name, ate_on)
            values (eids[i], pids[i], 'complete', 'web dish ' || i, (array['Roma', 'Roma Restaurant', 'Cafe Luna', 'Café Luna', 'Joes Pizza', 'Joe''s Pizza'])[1 + i % 6], current_date - (i % 3));
          insert into public.entries (owner_id, status, food, place_name, ate_on) values (pids[i], 'complete', 'web undated ' || i, 'Roma', null);
          insert into public.entries (owner_id, status, food, place_name, ate_on) values (pids[i], 'draft', 'web draft ' || i, 'Roma', current_date);
        end loop;
        for i in 1 .. n loop
          for j in 1 .. n loop
            continue when i = j;
            r := abs(('x' || substr(md5(i || '-' || j), 1, 7))::bit(28)::int) % 24;
            if r = 0 then
              insert into public.shares (entry_id, shared_by, shared_with) values (eids[i], pids[i], pids[j]);
            elsif r = 1 or r = 2 then
              perform set_config('bb.offer', '1', true);
              insert into public.shares (entry_id, shared_by, shared_with) values (eids[i], pids[i], pids[j]);
              perform set_config('bb.offer', '0', true);
              if r = 2 then update public.shares set created_at = now() - interval '100 days' where entry_id = eids[i] and shared_with = pids[j]; end if;
            elsif r = 3 then insert into public.blocks (blocker_id, blocked_id, kind) values (pids[i], pids[j], 'block');
            elsif r = 4 then insert into public.blocks (blocker_id, blocked_id, kind) values (pids[i], pids[j], 'mute');
            elsif r = 5 then insert into public.sender_trust (recipient_id, sender_id) values (pids[i], pids[j]);
            elsif r = 6 then
              insert into public.shares (entry_id, shared_by, shared_with) values (eids[i], pids[i], pids[j]);
              update public.shares set status = 'declined' where entry_id = eids[i] and shared_with = pids[j];     -- an offer that was turned down
            end if;
          end loop;
        end loop;
        update public.profiles set account_paused = true where id in (pids[3], pids[9]);
        -- one pair set up on purpose: persons 1 and 7 ate at the same place on the same day, person 1 shared with person 7, and 7 blocked 1
        insert into public.shares (entry_id, shared_by, shared_with) values (eids[1], pids[1], pids[7]) on conflict do nothing;
        update public.shares set status = 'accepted' where entry_id = eids[1] and shared_with = pids[7];
        insert into public.blocks (blocker_id, blocked_id, kind) values (pids[7], pids[1], 'block') on conflict do nothing;
        update public.blocks set kind = 'block' where blocker_id = pids[7] and blocked_id = pids[1];
        select count(*) into v_connections from public.shares where entry_id = any (eids);

        for i in 1 .. n loop
          u := pids[i];
          perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
          perform set_config('request.jwt.claim.sub', u::text, true);
          -- the directory: the old rule asked "can I see this person" of every row
          select coalesce(string_agg(d.id::text, ',' order by d.id), '') into v_ref from public.profile_directory d where public.bb_can_see_person(d.id);
          v_new := test_harness.as_user(u, 'authenticated', $q$select coalesce(string_agg(id::text, ',' order by id), '') from public.profile_directory$q$);
          if v_ref is distinct from v_new then v_bad_dir := v_bad_dir || i || ' '; end if;
          v_dir_total := v_dir_total + array_length(string_to_array(nullif(v_ref, ''), ','), 1);
          -- the look-alike view: the definition as it was before 044, written out
          select coalesce(string_agg(t.id::text, ',' order by t.id), '') into v_ref from (
            with me as materialized (
              select m.ate_on, public.bb_norm_place(m.place_name) as place from public.entries m
               where m.owner_id = auth.uid() and m.status = 'complete' and m.ate_on is not null and m.place_name is not null)
            select e.id from public.entries e
             where e.status = 'complete' and (e.owner_id = auth.uid() or (
                   not exists (select 1 from public.profiles p where p.id = e.owner_id and p.account_paused)
               and exists (select 1 from public.shares s where s.status = 'accepted' and ((s.shared_by = e.owner_id and s.shared_with = auth.uid()) or (s.shared_by = auth.uid() and s.shared_with = e.owner_id)))
               and not exists (select 1 from public.blocks b where (b.blocker_id = e.owner_id and b.blocked_id = auth.uid()) or (b.blocker_id = auth.uid() and b.blocked_id = e.owner_id))
               and e.ate_on is not null
               and exists (select 1 from me where abs(me.ate_on - e.ate_on) <= 1 and public.bb_places_alike(me.place, public.bb_norm_place(e.place_name))))) ) t;
          select coalesce(string_agg(x.id::text, ',' order by x.id), '') into v_new from public.entry_signatures x;
          if v_ref is distinct from v_new then v_bad_sig := v_bad_sig || i || ' '; end if;
          v_sig_total := v_sig_total + (select count(*) from public.entries x where x.id = any (string_to_array(nullif(v_ref, ''), ',')::uuid[]) and x.owner_id <> u);
        end loop;
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);

        v_rep := v_rep
          || test_harness.line('044: (setup) the web has real connections in it', (v_connections >= 20)::text, 'true')
          || test_harness.line('044: the directory shows each of the 16 people exactly the people it showed before', v_bad_dir, '')
          || test_harness.line('044: ...and it is not an empty comparison (people can see people besides themselves)', (v_dir_total > n + 20)::text, 'true')
          || test_harness.line('044: the look-alike view returns exactly what it returned before, for each of the 16 people', v_bad_sig, '')
          || test_harness.line('044: ...and some of those are other people''s meals, not just their own', (v_sig_total > 0)::text, 'true')
          || test_harness.line('044: (setup) the web includes people who blocked each other', (
               select (count(*) > 3)::text from public.blocks b where b.kind = 'block' and b.blocker_id = any (pids) and b.blocked_id = any (pids)), 'true')
          || test_harness.line('044: the signed out still see no directory', test_harness.as_user(null, 'anon', 'select count(*)::text from public.profile_directory'), 'ERR:42501')
          || test_harness.line('044: the look-alike view still reaches only signed-in people', (
               has_table_privilege('anon', 'public.entry_signatures', 'select')::text || '/' || has_table_privilege('authenticated', 'public.entry_signatures', 'select')::text), 'false/true')
          || test_harness.line('044: there is still exactly one directory rule, and it no longer asks about every row separately', (
               select count(*)::text || '/' || bool_and(qual not like '%bb_can_see_person%')::text from pg_policies where schemaname = 'public' and tablename = 'profile_directory'), '1/true');
      end;
    end if;

    -- ---------- the journal digest: a small answer to "did my journal change?" (045, audit 2.10, 8.8, 5.6) ----------
    -- The app downloads the journal only when this answer differs from the one it remembers, so the digest must change when ANYTHING
    -- the person can read changes (any column, an entry coming or going, a share being accepted or withdrawn), and must not change
    -- otherwise (other people's meals, an offer not yet accepted). It must count exactly what a normal read returns.
    if exists (select 1 from pg_proc where proname = 'journal_digest' and pronamespace = 'public'::regnamespace) then
      declare
        j1 constant uuid := 'af000000-0000-4000-8000-000000000001';   -- the person asking
        j2 constant uuid := 'af000000-0000-4000-8000-000000000002';   -- someone who shares with them
        j3 constant uuid := 'af000000-0000-4000-8000-000000000003';   -- a stranger
        je1 constant uuid := 'af100000-0000-4000-8000-000000000001';  -- j1's meals
        je2 constant uuid := 'af100000-0000-4000-8000-000000000002';
        je3 constant uuid := 'af100000-0000-4000-8000-000000000003';  -- j2's meals
        je5 constant uuid := 'af100000-0000-4000-8000-000000000005';
        je4 constant uuid := 'af100000-0000-4000-8000-000000000004';  -- the stranger's meal
        q constant text := $dq$select n || '/' || digest from public.journal_digest()$dq$;
        d0 text; d1 text; d2 text; d3 text; d4 text; d5 text; d6 text; d7 text; d8 text; d9 text; d_other text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (j1), (j2), (j3);
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, updated_at) values
          (je1, j1, 'complete', 'digest dish one', 'Place 045', current_date, '2026-01-01T00:00:00Z'),
          (je2, j1, 'complete', 'digest dish two', 'Place 045', current_date, '2026-01-02T00:00:00Z'),
          (je3, j2, 'complete', 'digest dish three', 'Place 045', current_date, '2026-06-01T00:00:00Z'),
          (je5, j2, 'complete', 'digest dish five', 'Place 045', current_date, '2020-01-01T00:00:00Z'),
          (je4, j3, 'complete', 'digest dish four', 'Place 045', current_date, '2026-01-03T00:00:00Z');

        d0 := test_harness.as_user(j1, 'authenticated', q);
        d1 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep
          || test_harness.line('045: the digest counts the person''s own two meals', split_part(d0, '/', 1), '2')
          || test_harness.line('045: asking twice gives the same answer', (d0 = d1)::text, 'true')
          || test_harness.line('045: it counts exactly what a normal read returns', test_harness.as_user(j1, 'authenticated',
               $dq$select (select count(*) from public.entries)::text || '=' || (select n from public.journal_digest())::text$dq$), '2=2');

        -- any change to a column changes it, even one that leaves the "edited" time alone (a trip removed, a rating set)
        update public.entries set rating = 4 where id = je1;
        d2 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep || test_harness.line('045: a changed rating changes the digest, without a new edited time', (d2 <> d1)::text, 'true');

        -- somebody else's meals do not move it
        update public.entries set food = 'a changed stranger dish' where id = je4;
        update public.entries set rating = 2 where id = je3;                     -- j2's, not shared yet
        d3 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep || test_harness.line('045: other people''s meals that are not shared with them do not change it', (d3 = d2)::text, 'true');

        -- an offer nobody accepted gives no access, so it does not count either
        perform set_config('bb.offer', '1', true);                               -- made as an offer, the way a person's own share is
        insert into public.shares (entry_id, shared_by, shared_with) values (je3, j2, j1);
        perform set_config('bb.offer', '0', true);
        d4 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep || test_harness.line('045: a waiting offer does not change it (it gives no access yet)', (d4 = d3)::text, 'true');

        update public.shares set status = 'accepted' where entry_id = je3 and shared_with = j1;
        d5 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep
          || test_harness.line('045: an accepted share adds the meal to the count', split_part(d5, '/', 1), '3')
          || test_harness.line('045: ...and changes the digest', (d5 <> d4)::text, 'true');

        -- the owner changing the shared meal changes it for the person it is shared with
        update public.entries set rating = 5 where id = je3;
        d6 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep || test_harness.line('045: the owner editing a shared meal changes the digest for the person who sees it', (d6 <> d5)::text, 'true');

        -- one share withdrawn and another given at the same moment keeps the count at 3: the digest must still move
        -- (the replacement meal is OLDER than everything else, so a "latest edit" check would miss it)
        delete from public.shares where entry_id = je3 and shared_with = j1;
        insert into public.shares (entry_id, shared_by, shared_with) values (je5, j2, j1);
        update public.shares set status = 'accepted' where entry_id = je5 and shared_with = j1;
        d7 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep
          || test_harness.line('045: swapping one shared meal for another keeps the count', split_part(d7, '/', 1), '3')
          || test_harness.line('045: ...but changes the digest, even though the new meal is the oldest', (d7 <> d6)::text, 'true');

        -- a meal going away
        delete from public.entries where id = je2;
        d8 := test_harness.as_user(j1, 'authenticated', q);
        v_rep := v_rep
          || test_harness.line('045: deleting a meal lowers the count', split_part(d8, '/', 1), '2')
          || test_harness.line('045: ...and changes the digest', (d8 <> d7)::text, 'true');

        -- the stranger sees only their own
        d_other := test_harness.as_user(j3, 'authenticated', q);
        v_rep := v_rep || test_harness.line('045: a stranger''s count is only their own meal', split_part(d_other, '/', 1), '1');

        -- who may ask, and how the function runs
        d9 := test_harness.as_user(null, 'anon', q);
        v_rep := v_rep
          || test_harness.line('045: the signed out cannot ask', d9, 'ERR:42501')
          || test_harness.line('045: it runs as the caller, not with special rights', (
               select (not p.prosecdef)::text from pg_proc p where p.proname = 'journal_digest' and p.pronamespace = 'public'::regnamespace), 'true')
          || test_harness.line('045: and its search path is pinned', (
               select (coalesce(p.proconfig::text, '') like '%search_path%')::text from pg_proc p where p.proname = 'journal_digest' and p.pronamespace = 'public'::regnamespace), 'true');
      end;
    end if;

    -- ---------- family members have a real table, and a meal names only its own owner's family (046, audit 4.6) ----------
    -- The app keeps writing the profile's list; the database copies it into public.family_members, removes a removed member's id from the
    -- person's meals, and drops ids that match nobody when a meal is saved. Nothing a person sees may change.
    if to_regclass('public.family_members') is not null then
      declare
        f1 constant uuid := 'b2000000-0000-4000-8000-000000000001';   -- the owner of the family
        f2 constant uuid := 'b2000000-0000-4000-8000-000000000002';   -- another person (uses the same member id on purpose)
        f3 constant uuid := 'b2000000-0000-4000-8000-000000000003';   -- who a meal is handed to
        fe1 constant uuid := 'b2100000-0000-4000-8000-000000000001';
        fe2 constant uuid := 'b2100000-0000-4000-8000-000000000002';
        fe3 constant uuid := 'b2100000-0000-4000-8000-000000000003';
        fe4 constant uuid := 'b2100000-0000-4000-8000-000000000004';
        fe5 constant uuid := 'b2100000-0000-4000-8000-000000000005';
        fe6 constant uuid := 'b2100000-0000-4000-8000-000000000006';
        t_before timestamptz;
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (f1), (f2), (f3);
        update public.rate_limits set per_hour = 1000, per_day = 10000 where key in ('entries');

        -- the app saves the profile with its list (here as the person, through the same rule the app is under)
        v_got := test_harness.as_user(f1, 'authenticated', $q$with u as (update public.profiles set family_members = '[
            {"id":"m-ayaan","relationship":"son","name":"Ayaan","birthday":"2004-09-19","anniversary":null},
            {"id":"m-priya","relationship":"spouse","name":"Priya","birthday":"1978-06-02","anniversary":"2001-02-14"},
            {"id":"m-dev","relationship":"cousin","name":"Dev","birthday":"2026-02-31"}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        v_rep := v_rep
          || test_harness.line('046: saving the profile with three family members works', v_got, '1')
          || test_harness.line('046: ...and the table holds the three, in the order the person had them', (
               select string_agg(id, ',' order by sort_order) from public.family_members where owner_id = f1), 'm-ayaan,m-priya,m-dev')
          || test_harness.line('046: ...with what was saved (a son, a birthday, an anniversary)', (
               select string_agg(relationship || ':' || name || ':' || coalesce(birthday::text, '-') || ':' || coalesce(anniversary::text, '-'), ' | ' order by sort_order)
                 from public.family_members where owner_id = f1),
               'son:Ayaan:2004-09-19:- | spouse:Priya:1978-06-02:2001-02-14 | cousin:Dev:-:-')
          || test_harness.line('046: a date that is not a date (31 February) becomes no date, not an error', (
               select (birthday is null)::text from public.family_members where owner_id = f1 and id = 'm-dev'), 'true');

        -- meals say who was there by id; ids that are not this owner's family are dropped when the meal is saved
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids, updated_at) values
          (fe1, f1, 'complete', 'family dish 1', 'Place 046', current_date, array['m-ayaan', 'm-priya'], '2026-03-01T00:00:00Z'),
          (fe2, f1, 'complete', 'family dish 2', 'Place 046', current_date, array['m-priya'], '2026-03-02T00:00:00Z'),
          (fe3, f1, 'complete', 'family dish 3', 'Place 046', current_date, array['m-ayaan', 'ghost', 'm-priya', 'ghost-2'], '2026-03-03T00:00:00Z'),
          (fe4, f2, 'complete', 'other person''s dish', 'Place 046', current_date, array['m-ayaan', 'm-priya'], '2026-03-04T00:00:00Z');
        v_rep := v_rep
          || test_harness.line('046: a meal keeps the family members that exist, in order, and loses the ones that do not', (
               select array_to_string(companion_family_ids, ',') from public.entries where id = fe3), 'm-ayaan,m-priya')
          || test_harness.line('046: a meal cannot name somebody else''s family member', (
               select cardinality(companion_family_ids)::text from public.entries where id = fe4), '0')
          || test_harness.line('046: a meal with no family is untouched', (
               select array_to_string(companion_family_ids, ',') from public.entries where id = fe2), 'm-priya');

        -- changing a name keeps the member and the meals
        v_got := test_harness.as_user(f1, 'authenticated', $q$with u as (update public.profiles set family_members = '[
            {"id":"m-priya","relationship":"spouse","name":"Priya","birthday":"1978-06-02","anniversary":"2001-02-14"},
            {"id":"m-ayaan","relationship":"son","name":"Ayaan R","birthday":"2004-09-19"},
            {"id":"m-dev","relationship":"cousin","name":"Dev"}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        v_rep := v_rep
          || test_harness.line('046: editing a name changes the row and keeps the member', (select name from public.family_members where owner_id = f1 and id = 'm-ayaan'), 'Ayaan R')
          || test_harness.line('046: putting the members in a new order is kept', (select string_agg(id, ',' order by sort_order) from public.family_members where owner_id = f1), 'm-priya,m-ayaan,m-dev')
          || test_harness.line('046: ...and the meals still name them', (select array_to_string(companion_family_ids, ',') from public.entries where id = fe1), 'm-ayaan,m-priya');

        -- another person using the same member id: their own, separate
        v_got := test_harness.as_user(f2, 'authenticated', $q$with u as (update public.profiles set family_members = '[{"id":"m-priya","relationship":"friend","name":"Other Priya"}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids) values
          (fe5, f2, 'complete', 'other family dish', 'Place 046', current_date, array['m-priya']);
        v_rep := v_rep
          || test_harness.line('046: the same member id for two people makes two rows', (select count(*)::text from public.family_members where id = 'm-priya'), '2')
          || test_harness.line('046: ...and each person''s meals follow their own', (select array_to_string(companion_family_ids, ',') from public.entries where id = fe5), 'm-priya');

        -- removing a family member: the row goes, their id goes from the person's meals, and nothing else about the meals changes
        select updated_at into t_before from public.entries where id = fe1;
        v_got := test_harness.as_user(f1, 'authenticated', $q$with u as (update public.profiles set family_members = '[
            {"id":"m-priya","relationship":"spouse","name":"Priya","birthday":"1978-06-02","anniversary":"2001-02-14"},
            {"id":"m-dev","relationship":"cousin","name":"Dev"}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('046: removing a family member removes their row', (select string_agg(id, ',' order by sort_order) from public.family_members where owner_id = f1), 'm-priya,m-dev')
          || test_harness.line('046: ...and their id from every one of the person''s meals', (
               select string_agg(array_to_string(companion_family_ids, ','), ' | ' order by id) from public.entries where id in (fe1, fe2, fe3)), 'm-priya | m-priya | m-priya')
          || test_harness.line('046: ...without changing the meal''s edited time (the journal does not reorder)', (
               select (updated_at = t_before)::text from public.entries where id = fe1), 'true')
          || test_harness.line('046: ...and without touching another person''s family or meals', (
               select count(*)::text from public.family_members where owner_id = f2 and id = 'm-priya'), '1')
          || test_harness.line('046: ...or their meals that use the same id', (select array_to_string(companion_family_ids, ',') from public.entries where id = fe5), 'm-priya');

        -- a profile with odd items still saves; only the sound ones are copied
        v_got := test_harness.as_user(f1, 'authenticated', $q$with u as (update public.profiles set family_members = '[
            {"id":"m-ok","name":"First"}, {"name":"no id"}, "a string", {"id":5}, {"id":""}, {"id":"m-ok","name":"Last one wins"},
            {"id":"m-long-$q$ || repeat('x', 80) || $q$"}, {"id":"m-nulls","name":null,"relationship":null,"birthday":null}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('046: a profile with odd items still saves', v_got, '1')
          || test_harness.line('046: ...only the sound items are copied; for a repeated id the last one wins', (
               select string_agg(id || '=' || coalesce(name, '-'), ',' order by id) from public.family_members where owner_id = f1), 'm-nulls=-,m-ok=Last one wins')
          || test_harness.line('046: ...and meals that named the members no longer in the list lose them', (
               select string_agg(cardinality(companion_family_ids)::text, ',' order by id) from public.entries where id in (fe1, fe2, fe3)), '0,0,0')
          || test_harness.line('046: ...while another person''s meal that uses a removed member''s id is left alone', (
               select array_to_string(companion_family_ids, ',') from public.entries where id = fe5), 'm-priya');

        -- saving another part of the profile leaves the family alone
        v_got := test_harness.as_user(f1, 'authenticated', $q$with u as (update public.profiles set name = 'Renamed 046' where id = auth.uid() returning 1) select count(*)::text from u$q$);
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep || test_harness.line('046: saving only the name does not touch the family', (select count(*)::text from public.family_members where owner_id = f1), '2');

        -- a meal handed to someone else (a deleted account's shared meal) leaves the old owner's family behind
        update public.profiles set family_members = '[{"id":"m-hand","relationship":"son","name":"Handed"}]'::jsonb where id = f1;
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids) values
          (fe6, f1, 'complete', 'handed dish', 'Place 046', current_date, array['m-hand']);
        v_rep := v_rep || test_harness.line('046: (setup) the meal names the member', (select array_to_string(companion_family_ids, ',') from public.entries where id = fe6), 'm-hand');
        update public.entries set owner_id = f3 where id = fe6;
        v_rep := v_rep || test_harness.line('046: a meal handed to a new owner no longer names the old owner''s family', (select cardinality(companion_family_ids)::text from public.entries where id = fe6), '0');

        -- meals already holding ids that match nobody (from before this existed) are cleaned by the one-time statement in the migration
        alter table public.entries disable trigger entries_scrub_family_ids;
        update public.entries set companion_family_ids = array['m-hand', 'long-gone'] where id = fe1;
        alter table public.entries enable trigger entries_scrub_family_ids;
        update public.entries e
           set companion_family_ids = e.companion_family_ids
         where cardinality(e.companion_family_ids) > 0
           and exists (select 1 from unnest(e.companion_family_ids) x
                        where not exists (select 1 from public.family_members f where f.owner_id = e.owner_id and f.id = x));
        v_rep := v_rep
          || test_harness.line('046: the clean-up of old dangling ids keeps the real member and drops the other', (select array_to_string(companion_family_ids, ',') from public.entries where id = fe1), 'm-hand')
          || test_harness.line('046: (setup) the clean-up leaves nothing dangling anywhere on this project', (
               select count(*)::text from public.entries e where cardinality(e.companion_family_ids) > 0
                  and exists (select 1 from unnest(e.companion_family_ids) x where not exists (select 1 from public.family_members f where f.owner_id = e.owner_id and f.id = x))), '0');

        -- the one-time copy in the migration, run against lists written before the table existed (the sync is switched off to stand in for "before")
        alter table public.profiles disable trigger profiles_sync_family;
        update public.profiles set family_members = '[{"id":"old-1","relationship":"daughter","name":"Old One","birthday":"2010-05-05"},{"id":"old-2","name":"Old Two"},{"name":"no id"},"odd"]'::jsonb where id = f2;
        alter table public.profiles enable trigger profiles_sync_family;
        insert into public.family_members (owner_id, id, relationship, name, birthday, anniversary, sort_order)
        select distinct on (p.id, el ->> 'id')
               p.id, el ->> 'id',
               left(nullif(btrim(case when jsonb_typeof(el -> 'relationship') = 'string' then el ->> 'relationship' end), ''), 250),
               left(nullif(btrim(case when jsonb_typeof(el -> 'name') = 'string' then el ->> 'name' end), ''), 250),
               case when jsonb_typeof(el -> 'birthday') = 'string' and (el ->> 'birthday') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then public.family_safe_date(el ->> 'birthday') end,
               case when jsonb_typeof(el -> 'anniversary') = 'string' and (el ->> 'anniversary') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then public.family_safe_date(el ->> 'anniversary') end,
               ord::integer
          from public.profiles p, jsonb_array_elements(case when jsonb_typeof(p.family_members) = 'array' then p.family_members else '[]'::jsonb end) with ordinality as t(el, ord)
         where jsonb_typeof(el) = 'object' and jsonb_typeof(el -> 'id') = 'string' and char_length(el ->> 'id') between 1 and 64
         order by p.id, el ->> 'id', ord desc
        on conflict (owner_id, id) do nothing;
        v_rep := v_rep
          || test_harness.line('046: the one-time copy brings in the old lists (the sound items only)', (
               select count(*)::text from public.family_members where owner_id = f2 and id in ('old-1', 'old-2')), '2')
          || test_harness.line('046: ...with what they held', (
               select relationship || ':' || name || ':' || birthday::text from public.family_members where owner_id = f2 and id = 'old-1'), 'daughter:Old One:2010-05-05');

        -- nobody outside can read or write the table, or call the functions behind it
        v_rep := v_rep
          || test_harness.line('046: the signed in cannot read the table', test_harness.as_user(f1, 'authenticated', 'select count(*)::text from public.family_members'), 'ERR:42501')
          || test_harness.line('046: the signed out cannot either', test_harness.as_user(null, 'anon', 'select count(*)::text from public.family_members'), 'ERR:42501')
          || test_harness.line('046: nobody can write to it directly', test_harness.as_user(f1, 'authenticated',
               format($q$with i as (insert into public.family_members (owner_id, id, name) values (%L, 'sneaky', 'x') returning 1) select count(*)::text from i$q$, f1)), 'ERR:42501')
          || test_harness.line('046: the functions behind it cannot be called from outside', (
               select bool_or(has_function_privilege(r, fn, 'execute'))::text
                 from (values ('anon'), ('authenticated')) x(r),
                      (values ('public.sync_family_members()'), ('public.scrub_removed_family_member()'), ('public.scrub_entry_family_ids()'), ('public.family_safe_date(text)')) y(fn)), 'false')
          || test_harness.line('046: the table has row security on and no policy', (
               select c.relrowsecurity::text || '/' || (select count(*) from pg_policies where schemaname = 'public' and tablename = 'family_members')::text
                 from pg_class c where c.oid = 'public.family_members'::regclass), 'true/0');

        -- erasing the person takes the family with them, with no error, whatever order the platform deletes things in
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids) values
          ('b2100000-0000-4000-8000-000000000009', f1, 'complete', 'erase dish', 'Place 046', current_date, array['m-hand']);
        begin
          delete from auth.users where id = f1;
          v_got := 'ok';
        exception when others then v_got := 'ERR:' || sqlstate || ' ' || sqlerrm; end;
        v_rep := v_rep
          || test_harness.line('046: erasing a person who has family members works', v_got, 'ok')
          || test_harness.line('046: ...and no family rows of theirs remain', (select count(*)::text from public.family_members where owner_id = f1), '0');
      end;
    end if;

    -- ---------- the admin's second factor: with the switch on, a password alone is not an admin (047, audit 12.2) ----------
    -- A session that has passed the authenticator-app step carries aal2 in its token. With the switch off nothing changes for anyone;
    -- with it on, every admin screen and function needs aal2. The switch can only be flipped from a session that has passed the step, and
    -- only on when the person has an authenticator set up (so nobody locks themselves out). Changes are written to the audit log.
    if to_regclass('public.app_settings') is not null then
      declare
        s1 constant uuid := 'b4000000-0000-4000-8000-000000000001';   -- an admin with an authenticator app
        s2 constant uuid := 'b4000000-0000-4000-8000-000000000002';   -- an admin without one
        s3 constant uuid := 'b4000000-0000-4000-8000-000000000003';   -- an ordinary person
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (s1), (s2), (s3);
        insert into public.admins (user_id) values (s1), (s2);
        insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
          values (gen_random_uuid(), s1, 'test authenticator', 'totp', 'verified', now(), now(), 'JBSWY3DPEHPK3PXP');
        update public.app_settings set value = 'off' where key = 'admin_requires_second_factor';

        -- the switch is off: nothing is different
        v_rep := v_rep
          || test_harness.line('047: the switch starts off', (select value from public.app_settings where key = 'admin_requires_second_factor'), 'off')
          || test_harness.line('047: switch off: an admin with only a password is an admin', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select public.bb_is_admin()::text'), 'true')
          || test_harness.line('047: ...and so is one with no authenticator at all', test_harness.as_user_aal(s2, 'authenticated', 'aal1', 'select public.bb_is_admin()::text'), 'true')
          || test_harness.line('047: ...an ordinary person is not', test_harness.as_user_aal(s3, 'authenticated', 'aal1', 'select public.bb_is_admin()::text'), 'false')
          || test_harness.line('047: ...and the admin reports work with only a password', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select count(*)::text from public.admin_overview()'), '1')
          || test_harness.line('047: the page can ask (admin with an authenticator): switch off, authenticator set up, password only', test_harness.as_user_aal(s1, 'authenticated', 'aal1',
               $q$select required::text || '/' || enrolled::text || '/' || level from public.admin_second_factor_state()$q$), 'false/true/aal1')
          || test_harness.line('047: ...an admin with none', test_harness.as_user_aal(s2, 'authenticated', 'aal1',
               $q$select required::text || '/' || enrolled::text || '/' || level from public.admin_second_factor_state()$q$), 'false/false/aal1')
          || test_harness.line('047: ...and nobody else gets an answer', test_harness.as_user_aal(s3, 'authenticated', 'aal1', 'select count(*)::text from public.admin_second_factor_state()'), '0');

        -- who may flip the switch
        v_rep := v_rep
          || test_harness.line('047: an ordinary person cannot flip it', test_harness.as_user_aal(s3, 'authenticated', 'aal2', 'select public.admin_set_second_factor_required(true)::text'), 'ERR:42501')
          || test_harness.line('047: a password-only admin cannot flip it', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select public.admin_set_second_factor_required(true)::text'), 'ERR:42501')
          || test_harness.line('047: nobody can turn it on without an authenticator set up (no locking oneself out)', test_harness.as_user_aal(s2, 'authenticated', 'aal2', 'select public.admin_set_second_factor_required(true)::text'), 'ERR:P0001')
          || test_harness.line('047: the signed out cannot', test_harness.as_user_aal(null, 'anon', 'aal1', 'select public.admin_set_second_factor_required(true)::text'), 'ERR:42501')
          || test_harness.line('047: (setup) none of those refusals changed anything', (select value from public.app_settings where key = 'admin_requires_second_factor'), 'off');
        v_got := test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select public.admin_set_second_factor_required(true)::text');
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('047: an admin who has passed the second step, with an authenticator set up, can turn it on', v_got, '')
          || test_harness.line('047: ...and it is on', (select value from public.app_settings where key = 'admin_requires_second_factor'), 'on')
          || test_harness.line('047: ...and the change is in the audit log with who made it', (
               select (count(*) = 1)::text from public.admin_audit_log where action = 'setting.changed' and subject = 'admin_requires_second_factor' and actor = s1 and detail ->> 'now' = 'on' and detail ->> 'was' = 'off'), 'true');

        -- the switch is on
        v_rep := v_rep
          || test_harness.line('047: switch on: an admin with only a password is NOT an admin', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select public.bb_is_admin()::text'), 'false')
          || test_harness.line('047: ...with the second step they are', test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select public.bb_is_admin()::text'), 'true')
          || test_harness.line('047: ...a token with no assurance level at all counts as password only', test_harness.as_user(s1, 'authenticated', 'select public.bb_is_admin()::text'), 'false')
          || test_harness.line('047: ...an ordinary person is still not an admin, whatever the token says', test_harness.as_user_aal(s3, 'authenticated', 'aal2', 'select public.bb_is_admin()::text'), 'false')
          || test_harness.line('047: ...the admin reports give a password-only admin nothing', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select count(*)::text from public.admin_overview()'), '0')
          || test_harness.line('047: ...and give one who passed the step the numbers', test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select count(*)::text from public.admin_overview()'), '1')
          || test_harness.line('047: ...the audit log is closed to a password-only admin', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select count(*)::text from public.admin_list_audit_log(100)'), '0')
          || test_harness.line('047: ...and open to one who passed the step', test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select (count(*) > 0)::text from public.admin_list_audit_log(100)'), 'true')
          || test_harness.line('047: ...a password-only admin cannot give someone a role', test_harness.as_user_aal(s1, 'authenticated', 'aal1', format($q$select public.admin_set_role(%L, 'power')$q$, s3)), 'ERR:P0001', 'ERR:42501')
          || test_harness.line('047: ...the access check the pages use says "not an admin" to a password-only admin', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select is_admin::text from public.bb_my_access()'), 'false')
          || test_harness.line('047: ...but the page can still ask what it needs to prompt for the code', test_harness.as_user_aal(s1, 'authenticated', 'aal1',
               $q$select required::text || '/' || enrolled::text || '/' || level from public.admin_second_factor_state()$q$), 'true/true/aal1')
          || test_harness.line('047: ...a password-only admin cannot turn it off (they are not an admin until the step is passed)', test_harness.as_user_aal(s1, 'authenticated', 'aal1', 'select public.admin_set_second_factor_required(false)::text'), 'ERR:42501')
          || test_harness.line('047: ...(setup) and it is still on', (select value from public.app_settings where key = 'admin_requires_second_factor'), 'on');
        v_got := test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select public.admin_set_second_factor_required(false)::text');
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        v_rep := v_rep
          || test_harness.line('047: an admin who passed the step can turn it off again', (select value from public.app_settings where key = 'admin_requires_second_factor'), 'off')
          || test_harness.line('047: ...and that is in the audit log too', (select count(*)::text from public.admin_audit_log where action = 'setting.changed' and actor = s1), '2');

        -- the switch and the helpers are out of reach
        v_rep := v_rep
          || test_harness.line('047: the signed in cannot read the switches', test_harness.as_user_aal(s1, 'authenticated', 'aal2', 'select count(*)::text from public.app_settings'), 'ERR:42501')
          || test_harness.line('047: ...or write them', test_harness.as_user_aal(s1, 'authenticated', 'aal2', $q$update public.app_settings set value = 'off' where key = 'admin_requires_second_factor'$q$), 'ERR:42501')
          || test_harness.line('047: ...and the signed out cannot either', test_harness.as_user_aal(null, 'anon', 'aal1', 'select count(*)::text from public.app_settings'), 'ERR:42501')
          || test_harness.line('047: the helper behind the admin check cannot be called from outside', (
               select bool_or(has_function_privilege(r, 'public.bb_second_factor_ok()', 'execute'))::text from (values ('anon'), ('authenticated')) x(r)), 'false')
          || test_harness.line('047: the signed out cannot ask about the switch', has_function_privilege('anon', 'public.admin_second_factor_state()', 'execute')::text || '/' ||
               has_function_privilege('anon', 'public.admin_set_second_factor_required(boolean)', 'execute')::text, 'false/false')
          || test_harness.line('047: the table has row security on and no policy', (
               select c.relrowsecurity::text || '/' || (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings')::text
                 from pg_class c where c.oid = 'public.app_settings'::regclass), 'true/0');
      end;
    end if;

    -- ---------- the AI model's health lines in the run log (048, audit 8.5) ----------
    if exists (select 1 from pg_constraint where conname = 'job_runs_triggered_by_check' and pg_get_constraintdef(oid) like '%app%') then
      declare
        m1 constant uuid := 'b5000000-0000-4000-8000-000000000001';   -- an admin
        m2 constant uuid := 'b5000000-0000-4000-8000-000000000002';   -- an ordinary person
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (m1), (m2);
        insert into public.admins (user_id) values (m1);
        insert into public.job_runs (job, triggered_by, ok, finished_at, error) values ('ai-model', 'app', false, now(), 'The model "x" was not found, and no fallback model is set, so AI requests are failing.');
        v_rep := v_rep
          || test_harness.line('048: the app''s own server function can write a line to the run log', (select count(*)::text from public.job_runs where job = 'ai-model' and triggered_by = 'app'), '1')
          || test_harness.line('048: an admin reads it', test_harness.as_user(m1, 'authenticated', $q$select count(*)::text from public.admin_last_job_runs('ai-model') where triggered_by = 'app' and ok = false$q$), '1')
          || test_harness.line('048: an ordinary person reads nothing', test_harness.as_user(m2, 'authenticated', $q$select count(*)::text from public.admin_last_job_runs('ai-model')$q$), '0')
          || test_harness.line('048: nobody signed in can write to the run log', test_harness.as_user(m2, 'authenticated',
               $q$with i as (insert into public.job_runs (job, triggered_by) values ('ai-model', 'app') returning 1) select count(*)::text from i$q$), 'ERR:42501');
        begin
          insert into public.job_runs (job, triggered_by) values ('ai-model', 'somebody else');
          v_got := 'accepted';
        exception when check_violation then v_got := 'refused'; end;
        v_rep := v_rep || test_harness.line('048: an unknown kind of starter is still refused (it must be cron, manual or app)', v_got, 'refused');
      end;
    end if;

    -- ---------- a request Google could not answer is given back (049, audit 5.7) ----------
    if to_regprocedure('public.ai_give_back_slot(uuid, date)') is not null then
      declare
        g1 constant uuid := 'b6000000-0000-4000-8000-000000000001';
        g2 constant uuid := 'b6000000-0000-4000-8000-000000000002';
        v_got text;
        v_today constant date := (now() at time zone 'utc')::date;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (g1), (g2);
        update public.rate_limits set per_day = 5 where key = 'ai_per_day';
        v_rep := v_rep
          || test_harness.line('049: a granted request says whose it is and which day it counted against', test_harness.as_user(g1, 'authenticated',
               $q$select ((r ->> 'user') = auth.uid()::text and (r ->> 'day')::date = (now() at time zone 'utc')::date and (r ->> 'ok')::boolean)::text from (select public.ai_take_slot(5) as r) x$q$), 'true');
        perform test_harness.as_user(g1, 'authenticated', 'select public.ai_take_slot(5)::text');
        perform test_harness.as_user(g1, 'authenticated', 'select public.ai_take_slot(5)::text');
        perform test_harness.as_user(g1, 'authenticated', 'select public.ai_take_slot(5)::text');
        perform test_harness.as_user(g1, 'authenticated', 'select public.ai_take_slot(5)::text');
        v_rep := v_rep
          || test_harness.line('049: five are granted and the sixth is refused, as before', (select calls::text from public.ai_usage where user_id = g1 and day = v_today), '5')
          || test_harness.line('049: ...refused', test_harness.as_user(g1, 'authenticated', $q$select ((public.ai_take_slot(5)) ->> 'ok')$q$), 'false');
        perform test_harness.as_user(g2, 'authenticated', 'select public.ai_take_slot(5)::text');
        perform test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g1, v_today));
        v_rep := v_rep
          || test_harness.line('049: giving a request back takes one off that person''s count', (select calls::text from public.ai_usage where user_id = g1 and day = v_today), '4')
          || test_harness.line('049: ...and nobody else''s', (select calls::text from public.ai_usage where user_id = g2 and day = v_today), '1')
          || test_harness.line('049: ...so the person can ask again', test_harness.as_user(g1, 'authenticated', $q$select ((public.ai_take_slot(5)) ->> 'ok')$q$), 'true');
        perform test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g2, v_today));
        perform test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g2, v_today));
        perform test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g2, v_today));
        v_rep := v_rep || test_harness.line('049: the count never goes below zero', (select calls::text from public.ai_usage where user_id = g2 and day = v_today), '0');
        v_got := test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g2, v_today));
        v_rep := v_rep || test_harness.line('049: ...and giving back at zero is not an error', coalesce(v_got, ''), '');
        v_got := test_harness.as_user(null, 'service_role', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g1, v_today - 3));
        v_rep := v_rep
          || test_harness.line('049: a day that has no count changes nothing (and is no error)', coalesce(v_got, ''), '')
          || test_harness.line('049: ...and left today alone', (select calls::text from public.ai_usage where user_id = g1 and day = v_today), '5')
          || test_harness.line('049: a signed-in person cannot give their own requests back (that would remove the limit)', test_harness.as_user(g1, 'authenticated', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g1, v_today)), 'ERR:42501')
          || test_harness.line('049: nor can the signed out', test_harness.as_user(null, 'anon', format($q$select public.ai_give_back_slot(%L, %L)::text$q$, g1, v_today)), 'ERR:42501')
          || test_harness.line('049: only the server''s own key can', has_function_privilege('service_role', 'public.ai_give_back_slot(uuid, date)', 'execute')::text || '/' ||
               has_function_privilege('authenticated', 'public.ai_give_back_slot(uuid, date)', 'execute')::text || '/' || has_function_privilege('anon', 'public.ai_give_back_slot(uuid, date)', 'execute')::text, 'true/false/false');
      end;
    end if;

    -- ---------- the app collects less: no home address, no family list, no year of birth (051, audit 3.10) ----------
    -- The database keeps the rule whatever app version a person has open: a birthday or anniversary keeps its month and day and gets the
    -- placeholder year 2000, the home address, its position and the family list are never kept, and a meal can no longer point at a saved
    -- family member. The family table of 046 is gone.
    if to_regprocedure('public.minimise_profile_details()') is not null then
      declare
        q1  constant uuid := 'b7000000-0000-4000-8000-000000000001';
        q2  constant uuid := 'b7000000-0000-4000-8000-000000000002';
        qe1 constant uuid := 'e8000000-0000-4000-8000-000000000001';
        qe2 constant uuid := 'e8000000-0000-4000-8000-000000000002';
        v_got text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (q1), (q2);
        update public.profiles set name = 'Q One' where id = q1;
        v_got := test_harness.as_user(q1, 'authenticated', $q$with u as (update public.profiles set birthday = date '1985-03-14', anniversary = date '1984-02-29',
            home_address = '12 Maple Street, Edison, NJ', home_coords = '{"lat":40.5,"lon":-74.3}'::jsonb,
            family_members = '[{"id":"m-1","relationship":"son","name":"Ayaan","birthday":"2004-09-19"}]'::jsonb where id = auth.uid() returning 1) select count(*)::text from u$q$);
        v_rep := v_rep
          || test_harness.line('051: a profile saved with a full birthday, a home address and a family list is accepted', v_got, '1')
          || test_harness.line('051: ...the birthday keeps its month and day and loses its year', (select birthday::text from public.profiles where id = q1), '2000-03-14')
          || test_harness.line('051: ...so does the anniversary (29 February still fits)', (select anniversary::text from public.profiles where id = q1), '2000-02-29')
          || test_harness.line('051: ...the home address is not kept', (select coalesce(home_address, 'none') from public.profiles where id = q1), 'none')
          || test_harness.line('051: ...nor its position', (select coalesce(home_coords::text, 'none') from public.profiles where id = q1), 'none')
          || test_harness.line('051: ...nor any family member', (select family_members::text from public.profiles where id = q1), '[]')
          || test_harness.line('051: ...and the rest of the profile is saved as before', (select name from public.profiles where id = q1), 'Q One')
          || test_harness.line('051: someone else''s profile is not touched', (select coalesce(birthday::text, 'none') || '/' || coalesce(home_address, 'none') from public.profiles where id = q2), 'none/none');
        v_got := test_harness.as_user(q1, 'authenticated', $q$with u as (update public.profiles set birthday = null, anniversary = null where id = auth.uid() returning 1) select count(*)::text from u$q$);
        v_rep := v_rep || test_harness.line('051: a person can still clear a birthday', coalesce((select birthday::text from public.profiles where id = q1), 'none'), 'none');

        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids, companion_names, updated_at)
          values (qe1, q1, 'complete', 'dish 051', 'Place 051', current_date, array['m-1', 'm-2'], 'Priya', '2026-03-01T00:00:00Z');
        v_rep := v_rep
          || test_harness.line('051: a meal cannot point at a saved family member', (select cardinality(companion_family_ids)::text from public.entries where id = qe1), '0')
          || test_harness.line('051: ...but the names typed on the meal are kept', (select companion_names from public.entries where id = qe1), 'Priya');
        v_got := test_harness.as_user(q1, 'authenticated', $q$with u as (update public.entries set companion_family_ids = array['m-3'] where owner_id = auth.uid() and food = 'dish 051' returning 1) select count(*)::text from u$q$);
        v_rep := v_rep
          || test_harness.line('051: the owner can still edit the meal', v_got, '1')
          || test_harness.line('051: ...also when the owner tries to add a family member later', (select cardinality(companion_family_ids)::text from public.entries where id = qe1), '0')
          || test_harness.line('051: ...and the names are still there', (select companion_names from public.entries where id = qe1), 'Priya');

        v_rep := v_rep
          || test_harness.line('051: the family table of 046 is gone', (to_regclass('public.family_members') is null)::text, 'true')
          || test_harness.line('051: ...with the functions behind it', (to_regprocedure('public.sync_family_members()') is null and to_regprocedure('public.scrub_removed_family_member()') is null
               and to_regprocedure('public.scrub_entry_family_ids()') is null and to_regprocedure('public.family_safe_date(text)') is null)::text, 'true')
          || test_harness.line('051: the two rules are row triggers that run before the write', (select string_agg(tgname || ':' || tgtype::text, ',' order by tgname)
               from pg_trigger where tgname in ('profiles_minimise_details', 'entries_minimise_details') and not tgisinternal), 'entries_minimise_details:23,profiles_minimise_details:23')
          || test_harness.line('051: nobody outside can call the two functions', (has_function_privilege('authenticated', 'public.minimise_profile_details()', 'execute')
               or has_function_privilege('anon', 'public.minimise_profile_details()', 'execute') or has_function_privilege('authenticated', 'public.minimise_entry_details()', 'execute')
               or has_function_privilege('anon', 'public.minimise_entry_details()', 'execute'))::text, 'false');

        -- what is already stored: build old-style data with the two rules switched off, then run the migration's one-time cleanup word for word
        alter table public.profiles disable trigger profiles_minimise_details;
        alter table public.entries disable trigger entries_minimise_details;
        update public.profiles set birthday = date '1985-03-14', anniversary = date '1990-01-02', home_address = '1 Old Road', home_coords = '{"lat":1,"lon":2}'::jsonb,
               family_members = '[{"id":"m","relationship":"son","name":"A"}]'::jsonb where id = q2;
        insert into public.entries (id, owner_id, status, food, place_name, ate_on, companion_family_ids, updated_at)
          values (qe2, q2, 'complete', 'dish 051b', 'Place 051', current_date, array['m'], '2026-03-01T00:00:00Z');
        alter table public.profiles enable trigger profiles_minimise_details;
        alter table public.entries enable trigger entries_minimise_details;
        v_rep := v_rep
          || test_harness.line('051: old-style data: a full birthday, an address and a family list are there before the cleanup', (select (extract(year from birthday) = 1985 and home_address is not null and family_members <> '[]'::jsonb)::text from public.profiles where id = q2), 'true');
        update public.profiles
           set home_address = null, home_coords = null, family_members = '[]'::jsonb
         where home_address is not null or home_coords is not null or family_members <> '[]'::jsonb
            or (birthday is not null and extract(year from birthday) <> 2000)
            or (anniversary is not null and extract(year from anniversary) <> 2000);

        update public.entries
           set companion_family_ids = '{}'
         where cardinality(companion_family_ids) > 0;
        v_rep := v_rep
          || test_harness.line('051: the cleanup keeps the month and day of a birthday and an anniversary', (select birthday::text || '/' || anniversary::text from public.profiles where id = q2), '2000-03-14/2000-01-02')
          || test_harness.line('051: ...removes the address, its position and the family list', (select coalesce(home_address, 'none') || '/' || coalesce(home_coords::text, 'none') || '/' || family_members::text from public.profiles where id = q2), 'none/none/[]')
          || test_harness.line('051: ...and the family ids in meals', (select cardinality(companion_family_ids)::text from public.entries where id = qe2), '0')
          || test_harness.line('051: ...without changing when a meal was last edited', (select to_char(updated_at at time zone 'utc', 'YYYY-MM-DD') from public.entries where id = qe2), '2026-03-01')
          || test_harness.line('051: ...and a second run changes nothing', (select count(*)::text from public.profiles where home_address is not null or home_coords is not null
               or family_members <> '[]'::jsonb or (birthday is not null and extract(year from birthday) <> 2000) or (anniversary is not null and extract(year from anniversary) <> 2000)), '0');
      end;
    end if;

    -- ---------- the admin's lists are read a page at a time (064) ----------
    if to_regprocedure('public.admin_people_page(timestamptz, uuid, text, integer)') is not null then
      v_rep := v_rep || test_harness.admin_paging_checks();
    end if;

    -- ---------- the knowledge graph (058 to 060): its own function, so it can also be run alone ----------
    if to_regprocedure('public.bb_community_dishes(text, text, uuid[], uuid, integer)') is not null then
      v_rep := v_rep || test_harness.kg_checks();
    end if;

    -- ---------- place look-ups are limited per person (066, owner's request 2026-12-06) ----------
    if to_regprocedure('public.place_take_slot()') is not null then
      update public.rate_limits set per_hour = 2, per_day = 5 where key = 'place_lookups';
      v_rep := v_rep
        || test_harness.line('066: the first place look-up is allowed', test_harness.as_user(a, 'authenticated', $q$select public.place_take_slot()->>'ok'$q$), 'true')
        || test_harness.line('066: the second is allowed', test_harness.as_user(a, 'authenticated', $q$select public.place_take_slot()->>'ok'$q$), 'true')
        || test_harness.line('066: the third is refused (two an hour in this test)', test_harness.as_user(a, 'authenticated', $q$select public.place_take_slot()->>'ok'$q$), 'false')
        || test_harness.line('066: another person has their own allowance', test_harness.as_user(b, 'authenticated', $q$select public.place_take_slot()->>'ok'$q$), 'true')
        || test_harness.line('066: the signed-out cannot take a slot', test_harness.as_user(null, 'anon', $q$select public.place_take_slot()->>'ok'$q$), 'ERR:42501')
        || test_harness.line('066: a person cannot read the counters', test_harness.as_user(a, 'authenticated', $q$select count(*)::text from public.rate_counters$q$), 'ERR:42501')
        || test_harness.line('066: the limit cannot be switched off (every look-up can cost money)', test_harness.as_user(z, 'authenticated',
             $q$select public.admin_set_rate_limit('place_lookups', 20, 60, null, false)::text$q$), 'ERR:22023')
        || test_harness.line('066: the starting numbers are 20 an hour and 60 a day', (
             select (default_per_hour::text || '/' || default_per_day::text) from public.rate_limits where key = 'place_lookups'), '20/60');
    end if;

    -- ---------- alerts to the admin mailbox: new sign-ups, errors people hit, failed jobs (068, owner's request 2026-12-13) ----------
    -- Time rules are tested by moving the stored "last looked" time and the accounts' creation times (now() is the same all through this test).
    if to_regprocedure('public.report_client_error(text, text, text, text, text)') is not null then
      declare
        q1 constant uuid := 'b8000000-0000-4000-8000-000000000001';
        q2 constant uuid := 'b8000000-0000-4000-8000-000000000002';
        q3 constant uuid := 'b8000000-0000-4000-8000-000000000003';
        q4 constant uuid := 'b8000000-0000-4000-8000-000000000004';
        q5 constant uuid := 'b8000000-0000-4000-8000-000000000005';
        v_x text;
      begin
        perform set_config('request.jwt.claims', '', true);
        perform set_config('request.jwt.claim.sub', '', true);
        insert into auth.users (id) values (q1), (q2), (q3), (q4), (q5);
        delete from public.admin_alerts; delete from public.admin_alert_mail; delete from public.admin_alert_state; delete from public.client_error_log;
        update public.rate_limits set per_hour = 100, per_day = 100 where key = 'client_error_reports';

        -- who may call what, and what is closed
        v_rep := v_rep
          || test_harness.line('068: the signed-out cannot report an error', test_harness.as_user(null, 'anon',
               $q$select public.report_client_error('/x', 'js/a.js:1', 'boom', 'error', 'web')::text$q$), 'ERR:42501')
          || test_harness.line('068: a signed-in person can', test_harness.as_user(q1, 'authenticated',
               $q$select public.report_client_error('/entries.html', 'js/entries-list.js:10', 'boom one', 'error', 'web')::text$q$), '');
        v_rep := v_rep
          || test_harness.line('068: ...and it is stored', (select count(*)::text from public.client_error_log where message = 'boom one'), '1')
          || test_harness.line('068: nobody signed in or out can read the four tables', (select bool_or(has_table_privilege(r, t, 'select'))::text
               from (values ('anon'), ('authenticated')) x(r),
                    (values ('public.admin_alerts'), ('public.admin_alert_mail'), ('public.admin_alert_state'), ('public.client_error_log')) y(t)), 'false')
          || test_harness.line('068: row-level security is on for all four', (select count(*)::text from pg_class
               where oid in ('public.admin_alerts'::regclass, 'public.admin_alert_mail'::regclass, 'public.admin_alert_state'::regclass, 'public.client_error_log'::regclass)
                 and relrowsecurity), '4')
          || test_harness.line('068: a signed-in person cannot read the log', test_harness.as_user(q1, 'authenticated', $q$select count(*)::text from public.client_error_log$q$), 'ERR:42501')
          || test_harness.line('068: the generators, the queue and the cleaner are closed to everyone outside', (select bool_or(has_function_privilege(r, f, 'execute'))::text
               from (values ('anon'), ('authenticated')) x(r),
                    (values ('public.scrub_report_text(text, integer)'), ('public.generate_signup_alerts()'), ('public.generate_error_alerts()'), ('public.generate_health_alerts()'),
                            ('public.call_admin_alert_sender()'), ('public.claim_admin_alerts(integer)'), ('public.finish_admin_alerts(bigint[], text)'), ('public.purge_admin_alerts()')) y(f)), 'false')
          || test_harness.line('068: only the server function can claim and finish', test_harness.as_user(q1, 'authenticated', $q$select count(*)::text from public.claim_admin_alerts(5)$q$), 'ERR:42501')
          || test_harness.line('068: no account is recorded with an alert or a report (no user column in any of the four)', (select count(*)::text from information_schema.columns
               where table_schema = 'public' and table_name in ('admin_alerts', 'admin_alert_mail', 'admin_alert_state', 'client_error_log')
                 and (column_name like '%user%' or column_name like '%owner%' or column_name like '%account%')), '0')
          || test_harness.line('068: the five scheduler jobs exist', (select count(*)::text from cron.job where jobname in ('admin-alert-signups', 'admin-alert-errors', 'admin-alert-health', 'admin-alert-send', 'admin-alert-purge')), '5')
          || test_harness.line('068: the limit cannot be switched off', test_harness.as_user(z, 'authenticated',
               $q$select public.admin_set_rate_limit('client_error_reports', 20, 60, null, false)::text$q$), 'ERR:22023');

        -- what is blanked
        v_rep := v_rep
          || test_harness.line('068: scrub blanks addresses, e-mails, identifiers, tokens and long numbers',
               public.scrub_report_text('fail at https://atewithme.com/confirm?token_hash=abc123 for a.b@c.com id 123e4567-e89b-12d3-a456-426614174000 call 9876543210 key ' || repeat('x', 40)),
               'fail at [url] for [email] id [id] call [number] key [token]')
          || test_harness.line('068: scrub blanks text between double quotes (an error can quote what someone typed) but keeps a quoted name of a property',
               public.scrub_report_text('Unexpected token ''S'', "Sam''s dish" is not valid JSON, reading ''name'''), 'Unexpected token ''S'', [text] is not valid JSON, reading ''name''')
          || test_harness.line('068: scrub turns line breaks and tabs into spaces', public.scrub_report_text(E'a\nb\rc\td'), 'a b c d')
          || test_harness.line('068: scrub shortens to 240', char_length(public.scrub_report_text(repeat('a b ', 200)))::text, '240')
          || test_harness.line('068: scrub of nothing is nothing', coalesce(public.scrub_report_text(null), 'NULL'), '');

        -- what is stored from a report
        perform test_harness.as_user(q1, 'authenticated', $q$select public.report_client_error('/confirm?token_hash=SECRETSECRETSECRET', 'http://evil.example/x.js:1', 'Bad thing for a.b@c.com', 'weird', 'toaster')::text$q$);
        v_rep := v_rep
          || test_harness.line('068: a page with a query is stored as the root, never with its token', (select page from public.client_error_log where message like 'Bad thing%'), '/')
          || test_harness.line('068: a source that is not a plain file is stored as unknown', (select source from public.client_error_log where message like 'Bad thing%'), 'unknown')
          || test_harness.line('068: an unknown kind and platform become error and web', (select kind || '/' || platform from public.client_error_log where message like 'Bad thing%'), 'error/web')
          || test_harness.line('068: the e-mail in a message is blanked before it is stored', (select message from public.client_error_log where message like 'Bad thing%'), 'Bad thing for [email]');
        perform test_harness.as_user(q1, 'authenticated', $q$select public.report_client_error('/entries.html', 'js/entries-list.js:10', 'boom one', 'error', 'web')::text$q$);
        perform test_harness.as_user(q2, 'authenticated', $q$select public.report_client_error('/entries.html', 'js/entries-list.js:10', 'boom one', 'error', 'web')::text$q$);
        v_rep := v_rep
          || test_harness.line('068: the same error from anyone is one row with a count', (select count::text from public.client_error_log where message = 'boom one'), '3')
          || test_harness.line('068: a message of thousands of characters is accepted and kept short', test_harness.as_user(q1, 'authenticated',
               $q$select public.report_client_error('/x', 'js/a.js:1', repeat('é', 5000), 'error', 'ios')::text$q$), '');
        v_rep := v_rep
          || test_harness.line('068: ...to 240', (select max(char_length(message))::text from public.client_error_log where platform = 'ios'), '240');

        -- the person's own limit and the overall limit
        update public.rate_limits set per_hour = 2, per_day = 5 where key = 'client_error_reports';
        perform test_harness.as_user(q3, 'authenticated', format($q$select public.report_client_error('/p', 'js/a.js:1', 'cap-%s', 'error', 'web')::text$q$, g)) from generate_series(1, 4) g;
        perform test_harness.as_user(q4, 'authenticated', $q$select public.report_client_error('/p', 'js/a.js:1', 'cap-other', 'error', 'web')::text$q$);
        v_rep := v_rep
          || test_harness.line('068: one person can report only two an hour (in this test)', (select count(*)::text from public.client_error_log where message in ('cap-1', 'cap-2', 'cap-3', 'cap-4')), '2')
          || test_harness.line('068: another person has their own allowance', (select count(*)::text from public.client_error_log where message = 'cap-other'), '1');
        update public.rate_limits set per_hour = 100, per_day = 100 where key = 'client_error_reports';
        insert into public.client_error_log (signature, page, source, message, kind, platform)
          select md5('flood' || g), '/', 'js/a.js:1', 'flood' || g, 'error', 'web' from generate_series(1, 200) g;
        insert into public.client_error_log (signature, page, source, message, kind, platform) values (md5('/p|js/a.js:1|flood7'), '/p', 'js/a.js:1', 'flood7', 'error', 'web');
        perform test_harness.as_user(q5, 'authenticated', $q$select public.report_client_error('/p', 'js/a.js:1', 'one too many', 'error', 'web')::text$q$);
        perform test_harness.as_user(q5, 'authenticated', $q$select public.report_client_error('/p', 'js/a.js:1', 'flood7', 'error', 'web')::text$q$);
        v_rep := v_rep
          || test_harness.line('068: past 200 different errors in an hour a new one is not stored', (select count(*)::text from public.client_error_log where message = 'one too many'), '0')
          || test_harness.line('068: ...but one already known still counts', (select count::text from public.client_error_log where message = 'flood7' and page = '/p'), '2');
        delete from public.client_error_log where message like 'flood%' or message like 'cap-%' or message = 'one too many';

        -- the error alert (the first at once, then at most one every 2 hours)
        v_rep := v_rep
          || test_harness.line('068: new errors become one alert', test_harness.as_user(null, 'service_role', $q$select public.generate_error_alerts()::text$q$), '1');
        v_rep := v_rep
          || test_harness.line('068: ...listing the errors, with nothing personal', (select (body like '%boom one%' and body like '%Bad thing for [email]%' and body !~ '@' and body !~ 'SECRET')::text
               from public.admin_alerts where kind = 'error'), 'true');
        insert into public.client_error_log (signature, page, source, message, kind, platform) values (md5('hold-me'), '/', 'js/a.js:1', 'hold me', 'error', 'web');
        v_rep := v_rep
          || test_harness.line('068: a new error within 2 hours of the last error alert waits', test_harness.as_user(null, 'service_role', $q$select public.generate_error_alerts()::text$q$), '0')
          || test_harness.line('068: ...and stays waiting', (select (alerted_at is null)::text from public.client_error_log where message = 'hold me'), 'true');
        update public.admin_alert_state set ts = now() - interval '3 hours' where key = 'errors_alerted';
        v_rep := v_rep
          || test_harness.line('068: after the wait it goes out', test_harness.as_user(null, 'service_role', $q$select public.generate_error_alerts()::text$q$), '1');
        update public.admin_alert_state set ts = now() - interval '3 hours' where key = 'errors_alerted';
        v_rep := v_rep
          || test_harness.line('068: the same errors are not alerted twice', test_harness.as_user(null, 'service_role', $q$select public.generate_error_alerts()::text$q$), '0');

        -- the sign-up alert (no trigger; the database looks, one minute behind; the first at once, then at most one every 2 hours)
        delete from public.admin_alerts; delete from public.admin_alert_state;
        update public.profiles set created_at = now() - interval '5 minutes' where id in (q1, q2);
        v_rep := v_rep
          || test_harness.line('068: the first look only sets the starting point', public.generate_signup_alerts()::text, '0');
        v_rep := v_rep
          || test_harness.line('068: ...and keeps it', (select count(*)::text from public.admin_alert_state where key = 'signups_seen'), '1');
        update public.admin_alert_state set ts = now() - interval '10 minutes' where key = 'signups_seen';
        v_rep := v_rep
          || test_harness.line('068: new accounts become one alert', public.generate_signup_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...that counts them and carries no name or address', (select (body like '2 new accounts since the last sign-up alert.%' and body !~ '@' and body !~ 'b8000000')::text from public.admin_alerts where kind = 'signup'), 'true');
        update public.profiles set created_at = now() - interval '2 minutes' where id = q3;
        update public.admin_alert_state set ts = now() - interval '3 minutes' where key = 'signups_seen';   -- (now() does not move inside the matrix: put the bookmark between the first two accounts and this one)
        select ts::text into v_x from public.admin_alert_state where key = 'signups_seen';
        v_rep := v_rep
          || test_harness.line('068: an account made within 2 hours of the last sign-up alert waits', public.generate_signup_alerts()::text, '0')
          || test_harness.line('068: ...and the bookmark does not move meanwhile', (select (ts::text = v_x)::text from public.admin_alert_state where key = 'signups_seen'), 'true');
        update public.admin_alert_state set ts = now() - interval '3 hours' where key = 'signups_alerted';
        v_rep := v_rep
          || test_harness.line('068: after the wait it is counted', public.generate_signup_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...on its own, not counted twice', (select (body like '1 new account since%')::text from public.admin_alerts where kind = 'signup' order by id desc limit 1), 'true');
        update public.admin_alert_state set ts = now() - interval '3 hours' where key = 'signups_alerted';
        v_rep := v_rep
          || test_harness.line('068: the same accounts are not alerted twice', public.generate_signup_alerts()::text, '0');
        update public.profiles set created_at = now() - interval '30 seconds' where id = q3;
        update public.admin_alert_state set ts = now() - interval '2 minutes' where key = 'signups_seen';
        v_rep := v_rep
          || test_harness.line('068: an account made in the last minute waits for the next look (it might still be saving)', public.generate_signup_alerts()::text, '0');
        insert into public.admins (user_id) values (q4);
        update public.profiles set created_at = now() - interval '2 minutes' where id in (q4, q5);
        update public.admin_alert_state set ts = now() - interval '4 minutes' where key = 'signups_seen';
        delete from public.admin_alerts;
        v_rep := v_rep
          || test_harness.line('068: an admin account is not counted', public.generate_signup_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...only the one ordinary account is', (select (body like '1 new account since%')::text from public.admin_alerts where kind = 'signup'), 'true');
        delete from public.admins where user_id = q4;

        -- the health alert (at most one every 30 minutes)
        delete from public.admin_alerts; delete from public.admin_alert_state;
        v_rep := v_rep || test_harness.line('068: the first health look only sets the starting point', public.generate_health_alerts()::text, '0');
        update public.admin_alert_state set ts = now() - interval '10 minutes' where key = 'health_seen';
        insert into public.job_runs (job, triggered_by, ok, started_at, finished_at, error)
          values ('check-uploads', 'cron', false, now() - interval '5 minutes', now() - interval '5 minutes', 'boom for a.b@c.com');
        insert into public.push_outbox (user_id, category, title, body, url, attempts, send_after)
          values (q1, 'activity', 't', 'b', 'notifications.html', 4, now() - interval '5 minutes' + interval '10 minutes');
        v_rep := v_rep
          || test_harness.line('068: a failed job and a push given up on become one alert', public.generate_health_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...naming the job and the count, with nothing personal', (select (body like '%check-uploads%' and body like '%1 push notification could not be delivered%' and body !~ '@')::text
               from public.admin_alerts where kind = 'health'), 'true');
        delete from public.push_outbox where user_id = q1;
        update public.admin_alert_state set ts = now() - interval '10 minutes' where key = 'health_seen';
        insert into public.job_runs (job, triggered_by, ok, started_at, finished_at, error)
          values ('check-uploads', 'cron', false, now() - interval '4 minutes', now() - interval '4 minutes', 'second problem');
        v_rep := v_rep
          || test_harness.line('068: a second problem within 30 minutes of the last server-problem alert waits', public.generate_health_alerts()::text, '0')
          || test_harness.line('068: ...and the bookmark does not move meanwhile', (select (ts = now() - interval '10 minutes')::text from public.admin_alert_state where key = 'health_seen'), 'true');
        update public.admin_alert_state set ts = now() - interval '1 hour' where key = 'health_alerted';
        v_rep := v_rep
          || test_harness.line('068: after the wait it is listed', public.generate_health_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...with the problem that waited', (select (body like '%second problem%')::text from public.admin_alerts where kind = 'health' order by id desc limit 1), 'true');
        update public.admin_alert_state set ts = now() - interval '1 hour' where key = 'health_alerted';
        v_rep := v_rep
          || test_harness.line('068: they are not alerted twice', public.generate_health_alerts()::text, '0');
        delete from public.job_runs where job = 'check-uploads' and error in ('boom for a.b@c.com', 'second problem');
        -- the mail function's own "not sent" answer is not turned into a new alert (a broken mailbox cannot be reported by mail)
        update public.admin_alert_state set ts = now() - interval '10 minutes' where key = 'health_seen';
        delete from public.admin_alerts;
        insert into net._http_response (id, status_code, content, created) values
          (2000000001, 502, '{"sent":0,"configured":true,"error":"The e-mail was not sent; it will be tried again."}', now() - interval '5 minutes'),
          (2000000002, 500, '{"x":1}', now() - interval '5 minutes');
        v_rep := v_rep
          || test_harness.line('068: a failed call to another function is alerted', public.generate_health_alerts()::text, '1');
        v_rep := v_rep
          || test_harness.line('068: ...but the mail function''s own failure answer is not counted', (select (body like '%500%' and body not like '%502%')::text from public.admin_alerts where kind = 'health'), 'true');
        delete from net._http_response where id in (2000000001, 2000000002);

        -- the queue, and the daily allowance
        delete from public.admin_alerts; delete from public.admin_alert_mail;
        insert into public.admin_alerts (kind, body) values ('signup', 'one'), ('error', 'two');
        v_rep := v_rep
          || test_harness.line('068: the function claims what is waiting', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_admin_alerts(10)$q$), '2')
          || test_harness.line('068: ...each once: a second claim straight after finds nothing', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_admin_alerts(10)$q$), '0');
        perform public.finish_admin_alerts((select array_agg(id) from public.admin_alerts));
        v_rep := v_rep
          || test_harness.line('068: finishing marks them sent and counts one e-mail', (select (select count(*) from public.admin_alerts where sent_at is not null)::text || '/' || (select count(*) from public.admin_alert_mail)::text), '2/1');
        delete from public.admin_alerts;
        insert into public.admin_alerts (kind, body) values ('error', 'three');
        insert into public.admin_alert_mail (alerts) select 1 from generate_series(1, 10);
        v_rep := v_rep
          || test_harness.line('068: after ten e-mails in a day nothing more is claimed, even with an alert waiting', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_admin_alerts(10)$q$), '0')
          || test_harness.line('068: ...and the minute job does not call the function', (select count(*)::text from net.http_request_queue where url like '%notify-admin%'), '0');
        perform public.call_admin_alert_sender();
        v_rep := v_rep
          || test_harness.line('068: ...even when it runs', (select count(*)::text from net.http_request_queue where url like '%notify-admin%'), '0');
        delete from public.admin_alert_mail;
        update public.admin_alerts set attempts = 0, send_after = now() - interval '1 minute';
        perform public.call_admin_alert_sender();
        v_rep := v_rep
          || test_harness.line('068: with an alert waiting and the day''s allowance unused, the minute job calls the function once (when this project has its three Vault entries)',
               (select count(*)::text from net.http_request_queue where url like '%/notify-admin'),
               (select case when (select count(*) from vault.decrypted_secrets where name in ('push_url', 'cron_secret', 'sweep_anon_key')) = 3 then '1' else '0' end))
          || test_harness.line('068: a day later it is claimed again', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_admin_alerts(10)$q$), '1');
        update public.admin_alerts set created_at = now() - interval '4 days', attempts = 0, send_after = now() - interval '1 minute';
        v_rep := v_rep
          || test_harness.line('068: an alert older than three days is not sent', test_harness.as_user(null, 'service_role', $q$select count(*)::text from public.claim_admin_alerts(10)$q$), '0');

        -- the last 3 of the 10 e-mails a day are for server problems only
        delete from public.admin_alerts; delete from public.admin_alert_mail;
        insert into public.admin_alert_mail (alerts) select 1 from generate_series(1, 7);
        insert into public.admin_alerts (kind, body) values ('signup', 's'), ('error', 'e'), ('health', 'h');
        select count(*)::text into v_x from net.http_request_queue where url like '%/notify-admin';
        v_rep := v_rep
          || test_harness.line('068: after seven e-mails in a day only a server problem is claimed', test_harness.as_user(null, 'service_role',
               $q$select coalesce(string_agg(kind, ',' order by kind), '') from public.claim_admin_alerts(10)$q$), 'health');
        perform public.call_admin_alert_sender();
        v_rep := v_rep
          || test_harness.line('068: ...and the minute job does not wake the function for a sign-up or an error', (select count(*)::text from net.http_request_queue where url like '%/notify-admin'), v_x);
        update public.admin_alerts set attempts = 0, send_after = now() - interval '1 minute' where kind = 'health';
        perform public.call_admin_alert_sender();
        v_rep := v_rep
          || test_harness.line('068: ...but it does for a server problem (when this project has its three Vault entries)',
               (select (count(*) - v_x::integer)::text from net.http_request_queue where url like '%/notify-admin'),
               (select case when (select count(*) from vault.decrypted_secrets where name in ('push_url', 'cron_secret', 'sweep_anon_key')) = 3 then '1' else '0' end));
        delete from public.admin_alerts; delete from public.admin_alert_mail;

        -- keeping it small
        insert into public.client_error_log (signature, page, source, message, kind, platform, last_seen) values ('old', '/', 'js/a.js:1', 'old one', 'error', 'web', now() - interval '40 days');
        insert into public.admin_alerts (kind, body, created_at) values ('error', 'ancient', now() - interval '20 days');
        insert into public.admin_alerts (kind, body) values ('error', 'three');
        perform public.purge_admin_alerts();
        v_rep := v_rep
          || test_harness.line('068: the cleaner removes what is old', (select (select count(*) from public.client_error_log where signature = 'old')::text || '/' || (select count(*) from public.admin_alerts where body = 'ancient')::text), '0/0')
          || test_harness.line('068: ...and keeps what is recent', (select count(*)::text from public.admin_alerts where body = 'three'), '1');

        delete from public.admin_alerts; delete from public.admin_alert_mail; delete from public.admin_alert_state; delete from public.client_error_log;
        delete from auth.users where id in (q1, q2, q3, q4, q5);
      end;
    end if;

    raise exception 'UNDO_MATRIX';   -- throw the throw-away people away
  exception when others then
    if sqlerrm <> 'UNDO_MATRIX' then
      v_rep := v_rep || 'FAIL  matrix crashed: ' || sqlerrm || E'\n';
    end if;
  end;
  return v_rep;
end
$m$;

-- ---------- the admin's lists are read a page at a time (064, owner's request 2026-12-05) ----------
-- Walks every page of one of the three paged admin lists as the given person, handing each page's last row back as the cursor of the next,
-- and says what it saw: rows / distinct rows / pages / whether the order held strictly / whether the last page said "no more".
create or replace function test_harness.walk_pages(p_uid uuid, p_kind text, p_limit integer) returns text
language plpgsql as $w$
declare
  v_ts timestamptz[] := '{}'; v_id uuid[] := '{}'; v_num bigint[] := '{}'; v_flag boolean[] := '{}';
  c_ts timestamptz := null; c_id uuid := null; c_num bigint := null; c_flag boolean := null;
  v_pages int := 0; v_cnt int; v_last_more boolean := null; r record; v_out text;
  v_zero constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  execute 'set local role authenticated';
  loop
    v_pages := v_pages + 1; v_cnt := 0; v_last_more := null;
    if v_pages > 2000 then exit; end if;
    if p_kind = 'people' then
      for r in select * from public.admin_people_page(c_ts, c_id, null, p_limit) loop
        v_cnt := v_cnt + 1; v_last_more := r.has_more;
        v_ts := v_ts || r.joined_at; v_id := v_id || r.user_id; v_num := v_num || 0::bigint; v_flag := v_flag || true;
        c_ts := r.joined_at; c_id := r.user_id;
      end loop;
    elsif p_kind = 'audit' then
      for r in select * from public.admin_audit_page(c_ts, c_num, p_limit) loop
        v_cnt := v_cnt + 1; v_last_more := r.has_more;
        v_ts := v_ts || r.at; v_id := v_id || v_zero; v_num := v_num || r.id; v_flag := v_flag || true;
        c_ts := r.at; c_num := r.id;
      end loop;
    else
      for r in select * from public.admin_reports_page(c_flag, c_ts, c_id, p_limit) loop
        v_cnt := v_cnt + 1; v_last_more := r.has_more;
        v_ts := v_ts || r.created_at; v_id := v_id || r.id; v_num := v_num || 0::bigint; v_flag := v_flag || (r.status = 'open');
        c_flag := (r.status = 'open'); c_ts := r.created_at; c_id := r.id;
      end loop;
    end if;
    exit when v_cnt = 0 or not coalesce(v_last_more, false);
  end loop;
  execute 'reset role';
  select count(*)::text || '/' || count(distinct (u.id, u.num))::text || '/' || v_pages::text || '/'
         || coalesce(bool_and(u.ord = 1 or (u.flag, u.ts, u.id, u.num) < (u.pflag, u.pts, u.pid, u.pnum)), true)::text || '/'
         || coalesce(v_last_more::text, 'none')
    into v_out
    from (select t.flag, t.ts, t.id, t.num, t.ord,
                 lag(t.flag) over (order by t.ord) as pflag, lag(t.ts) over (order by t.ord) as pts,
                 lag(t.id) over (order by t.ord) as pid, lag(t.num) over (order by t.ord) as pnum
            from unnest(v_flag, v_ts, v_id, v_num) with ordinality as t(flag, ts, id, num, ord)) u;
  return v_out;
end
$w$;

create or replace function test_harness.admin_paging_checks() returns text
language plpgsql as $p$
declare
  g1 constant uuid := 'a6400000-0000-4000-8000-000000000001';   -- an admin
  g2 constant uuid := 'a6400000-0000-4000-8000-000000000002';   -- an ordinary person with a journal (3 meals, opened the app on 3 days, logged on 2 of them)
  g3 constant uuid := 'a6400000-0000-4000-8000-000000000003';   -- a name with an underscore in it
  g4 constant uuid := 'a6400000-0000-4000-8000-000000000004';   -- paused
  g5 constant uuid := 'a6400000-0000-4000-8000-000000000005';   -- counting down to erasure
  g6 constant uuid := 'a6400000-0000-4000-8000-000000000006';   -- a name that only a wildcard "_" would match
  g7 constant uuid := 'a6400000-0000-4000-8000-000000000007';   -- a name with a percent sign; the one everybody reports
  v_rep text := '';
  v_np bigint; v_na bigint; v_nr bigint;
begin
  perform test_harness.assert_beta();
  begin
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    insert into auth.users (id) values (g1), (g2), (g3), (g4), (g5), (g6), (g7);
    update public.profiles set name = 'Pager Admin'     where id = g1;
    update public.profiles set name = 'Pager Ann'       where id = g2;
    update public.profiles set name = 'Wild_Card Wanda' where id = g3;
    update public.profiles set name = 'Pager Paused', account_paused = true, paused_at = now() where id = g4;
    update public.profiles set name = 'Pager Leaving', account_paused = true, paused_at = now(), deletion_requested_at = now() where id = g5;
    update public.profiles set name = 'WildXCard Six'   where id = g6;
    update public.profiles set name = 'Pct%Seven'       where id = g7;
    insert into public.admins (user_id) values (g1);
    insert into public.entries (owner_id, status, food, created_at) values
      (g2, 'complete', 'a', now() - interval '10 days'), (g2, 'complete', 'b', now() - interval '10 days'), (g2, 'complete', 'c', now() - interval '3 days');
    insert into public.events (user_id, name, created_at) values
      (g2, 'session_start', now() - interval '100 days'),   -- long ago: only the "older weeks exist" test looks at this
      (g2, 'session_start', now() - interval '10 days'), (g2, 'session_start', now() - interval '5 days'), (g2, 'session_start', now() - interval '3 days');
    -- five reports made at the same instant (the database stamps the time), and two of them closed: ties are the point
    insert into public.reports (reporter_id, reported_id, reason) values (g3, g7, 'spam'), (g4, g7, 'spam'), (g5, g7, 'spam'), (g6, g7, 'spam'), (g2, g7, 'spam');
    update public.reports set status = 'dismissed', handled_at = now() where reporter_id in (g3, g4);
    select count(*) into v_np from public.profiles;
    select count(*) into v_na from public.admin_audit_log;
    select count(*) into v_nr from public.reports;

    -- people: the whole list, three at a time, every person exactly once, in a strict order, however many share a join time
    v_rep := v_rep
      || test_harness.line('064: walking every page of people three at a time sees each person exactly once, in order, and the last page says no more',
           test_harness.walk_pages(g1, 'people', 3), v_np::text || '/' || v_np::text || '/' || ceil(v_np / 3.0)::int::text || '/true/false')
      || test_harness.line('064: ...the same one at a time', test_harness.walk_pages(g1, 'people', 1), v_np::text || '/' || v_np::text || '/' || v_np::text || '/true/false')
      || test_harness.line('064: a silly limit still gives a sensible page (-5 is one row)', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_people_page(null, null, null, -5)'), '1')
      || test_harness.line('064: ...and a huge one is cut to 100', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_people_page(null, null, null, 100000)'), least(v_np, 100)::text)
      || test_harness.line('064: the default page is 25 rows', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_people_page()'), least(v_np, 25)::text)
      || test_harness.line('064: a full page says there is more when there is', test_harness.as_user(g1, 'authenticated', 'select has_more::text from public.admin_people_page(null, null, null, 1) limit 1'), 'true')
      || test_harness.line('064: half a cursor returns nothing, not a guess (time only)', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_people_page(now(), null, null, 25)'), '0')
      || test_harness.line('064: ...(id only)', test_harness.as_user(g1, 'authenticated', format('select count(*)::text from public.admin_people_page(null, %L, null, 25)', g1)), '0');

    -- people: search is a plain, case-blind prefix match; % and _ are ordinary characters
    v_rep := v_rep
      || test_harness.line('064: search finds a name by its first letters, whatever the case', test_harness.as_user(g1, 'authenticated', $q$select string_agg(name, ',' order by name) from public.admin_people_page(null, null, 'pager a', 25)$q$), 'Pager Admin,Pager Ann')
      || test_harness.line('064: an underscore in the search is not a wildcard', test_harness.as_user(g1, 'authenticated', $q$select string_agg(name, ',') from public.admin_people_page(null, null, 'wild_', 25)$q$), 'Wild_Card Wanda')
      || test_harness.line('064: a percent sign in the search is not a wildcard', test_harness.as_user(g1, 'authenticated', $q$select count(*)::text from public.admin_people_page(null, null, 'wild%', 25)$q$), '0')
      || test_harness.line('064: ...and finds the name that really has one', test_harness.as_user(g1, 'authenticated', $q$select name from public.admin_people_page(null, null, 'pct%', 25)$q$), 'Pct%Seven')
      || test_harness.line('064: a lone percent sign matches nobody', test_harness.as_user(g1, 'authenticated', $q$select count(*)::text from public.admin_people_page(null, null, '%', 25)$q$), '0')
      || test_harness.line('064: a blank search is no search', test_harness.as_user(g1, 'authenticated', $q$select count(*)::text from public.admin_people_page(null, null, '   ', 100)$q$), least(v_np, 100)::text);

    -- people: what a row says
    v_rep := v_rep
      || test_harness.line('064: an ordinary person is "active", a paused one "paused", one counting down "deleting"',
           test_harness.as_user(g1, 'authenticated', $q$select string_agg(account_state, ',' order by name) from public.admin_people_page(null, null, 'pager ', 25) where name in ('Pager Ann', 'Pager Leaving', 'Pager Paused')$q$), 'active,deleting,paused')
      || test_harness.line('064: the admin badge is on the admin and nobody else', test_harness.as_user(g1, 'authenticated', $q$select string_agg(name, ',' order by name) from public.admin_people_page(null, null, 'pager ', 25) where is_admin$q$), 'Pager Admin')
      || test_harness.line('064: a person''s numbers are right (3 meals; first, last; opened 4 days, 2 without logging; 50%; last seen)',
           test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/', entries, first_entry, last_entry, days_opened, days_opened_without_logging, pct_pure_remember, last_seen) from public.admin_people_page(null, null, 'pager ann', 25)$q$),
           '3/' || (now() - interval '10 days')::date::text || '/' || (now() - interval '3 days')::date::text || '/4/2/50/' || (now() - interval '3 days')::date::text)
      || test_harness.line('064: ...and they are exactly what the old "person by person" list says for the same person',
           test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/', entries, first_entry, last_entry, days_opened, days_opened_without_logging, pct_pure_remember, last_seen) from public.admin_people_page(null, null, 'pager ann', 25)$q$),
           test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/', entries, first_entry, last_entry, days_opened, days_opened_without_logging, pct_pure_remember, last_seen) from public.admin_people() where name = 'Pager Ann'$q$))
      || test_harness.line('064: ...and what the old roles list says (joined, meals)',
           test_harness.as_user(g1, 'authenticated', $q$select joined_at::date::text || '/' || entries from public.admin_people_page(null, null, 'pager ann', 25)$q$),
           test_harness.as_user(g1, 'authenticated', format($q$select joined::text || '/' || entries from public.admin_list_roles() where user_id = %L$q$, g2)));

    -- audit: several rows share one instant here
    v_rep := v_rep
      || test_harness.line('064: walking every page of the audit record two at a time sees each row exactly once, in order', test_harness.walk_pages(g1, 'audit', 2), v_na::text || '/' || v_na::text || '/' || ceil(v_na / 2.0)::int::text || '/true/false')
      || test_harness.line('064: ...a row keeps what the old list showed', test_harness.as_user(g1, 'authenticated', format($q$select count(*)::text from public.admin_audit_page(null, null, 100) where action = 'admin.added' and subject = %L$q$, g1::text)), '1')
      || test_harness.line('064: a silly audit limit still gives one row', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_audit_page(null, null, 0)'), '1')
      || test_harness.line('064: half an audit cursor returns nothing', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_audit_page(now(), null, 25)'), '0');

    -- reports: open first, then newest, in pages
    v_rep := v_rep
      || test_harness.line('064: walking every page of reports two at a time sees each report exactly once, open ones first', test_harness.walk_pages(g1, 'reports', 2), v_nr::text || '/' || v_nr::text || '/' || ceil(v_nr / 2.0)::int::text || '/true/false')
      || test_harness.line('064: a report shows both people''s names', test_harness.as_user(g1, 'authenticated', format($q$select reporter_name || ' > ' || reported_name from public.admin_reports_page(null, null, null, 100) where reporter_id = %L$q$, g3)), 'Wild_Card Wanda > Pct%Seven')
      || test_harness.line('064: a report is closed or open as in the old list', test_harness.as_user(g1, 'authenticated', format($q$select status from public.admin_reports_page(null, null, null, 100) where reporter_id = %L$q$, g3)), 'dismissed')
      || test_harness.line('064: half a reports cursor returns nothing', test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_reports_page(true, null, null, 25)'), '0');

    -- weekly: only the weeks asked for
    v_rep := v_rep
      || test_harness.line('064: one week is at most one row, and not an older week', test_harness.as_user(g1, 'authenticated', $q$select (count(*) <= 1 and coalesce(min(week) >= date_trunc('week', now())::date, true))::text from public.admin_weekly_recent(1)$q$), 'true')
      || test_harness.line('064: a nonsense number of weeks is treated as one', test_harness.as_user(g1, 'authenticated', $q$select (count(*) <= 1)::text from public.admin_weekly_recent(-3)$q$), 'true')
      || test_harness.line('064: a huge number of weeks is cut', test_harness.as_user(g1, 'authenticated', $q$select (count(*) <= 521)::text from public.admin_weekly_recent(100000)$q$), 'true')
      || test_harness.line('064: it says there are older weeks when there are', test_harness.as_user(g1, 'authenticated', $q$select coalesce(bool_and(has_older), false)::text from public.admin_weekly_recent(2)$q$), 'true')
      || test_harness.line('064: ...and that there are none when the whole history is asked for', test_harness.as_user(g1, 'authenticated', $q$select coalesce(bool_or(has_older), false)::text from public.admin_weekly_recent(520)$q$), 'false')
      || test_harness.line('064: newest week first', test_harness.as_user(g1, 'authenticated', $q$select (array_agg(week) = array_agg(week order by week desc))::text from public.admin_weekly_recent(12)$q$), 'true')
      || test_harness.line('064: the last twelve weeks are exactly what the old week-by-week list says for them',
           test_harness.as_user(g1, 'authenticated', $q$select coalesce(string_agg(week || ':' || people_opened || ':' || sessions || ':' || entries, ',' order by week), 'none') from public.admin_weekly_recent(12)$q$),
           test_harness.as_user(g1, 'authenticated', $q$select coalesce(string_agg(week || ':' || people_opened || ':' || sessions || ':' || entries, ',' order by week), 'none') from public.admin_weekly() where week >= (date_trunc('week', now()) - interval '11 weeks')::date$q$));

    -- the Overview's numbers
    v_rep := v_rep
      || test_harness.line('064: the attention numbers match a direct count (open reports, accounts due, accounts counting down)',
           test_harness.as_user(g1, 'authenticated', 'select concat_ws(''/'', open_reports, deletions_due, deletions_counting_down) from public.admin_attention_counts()'),
           (select count(*) from public.reports where status = 'open')::text || '/' || (select count(*) from public.profiles where deletion_requested_at < now() - interval '30 days')::text
             || '/' || (select count(*) from public.profiles where deletion_requested_at >= now() - interval '30 days')::text)
      || test_harness.line('064: ...the abuse number is the old abuse list''s length', test_harness.as_user(g1, 'authenticated', 'select abuse_signals::text from public.admin_attention_counts()'),
           test_harness.as_user(g1, 'authenticated', 'select count(*)::text from public.admin_abuse_signals()'))
      || test_harness.line('064: a person counting down shows in the numbers', test_harness.as_user(g1, 'authenticated', 'select (deletions_counting_down >= 1)::text from public.admin_attention_counts()'), 'true');

    -- who may ask
    v_rep := v_rep
      || test_harness.line('064: an ordinary person gets nothing: people', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_people_page()'), '0')
      || test_harness.line('064: ...audit', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_audit_page()'), '0')
      || test_harness.line('064: ...reports', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_reports_page()'), '0')
      || test_harness.line('064: ...weeks', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_weekly_recent()'), '0')
      || test_harness.line('064: ...the attention numbers', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_attention_counts()'), '0')
      || test_harness.line('064: the signed-out cannot ask: people', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_people_page()'), 'ERR:42501')
      || test_harness.line('064: ...audit', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_audit_page()'), 'ERR:42501')
      || test_harness.line('064: ...reports', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_reports_page()'), 'ERR:42501')
      || test_harness.line('064: ...weeks', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_weekly_recent()'), 'ERR:42501')
      || test_harness.line('064: ...the attention numbers', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_attention_counts()'), 'ERR:42501')
      || test_harness.line('064: the five are open to signed-in people (they check for an admin inside) and closed to the signed-out', (
           select string_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute')::text || '/' || has_function_privilege('authenticated', p.oid, 'execute')::text, ',' order by p.proname collate "C")
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('admin_people_page', 'admin_audit_page', 'admin_reports_page', 'admin_weekly_recent', 'admin_attention_counts')),
           'admin_attention_counts:false/true,admin_audit_page:false/true,admin_people_page:false/true,admin_reports_page:false/true,admin_weekly_recent:false/true')
      || test_harness.line('064: the five pin their search path, run with the owner''s rights, and only read', (
           select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('admin_people_page', 'admin_audit_page', 'admin_reports_page', 'admin_weekly_recent', 'admin_attention_counts')
              and p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig::text like '%search_path%', false) and p.prosrc ~ 'bb_is_admin'), '5');

    -- ---------- who logged the most meals between two dates (069, owner's request 2026-12-16) ----------
    -- The meals are dated in 2031, where no real data is, so the numbers are exact whatever else is on the beta stage.
    if to_regprocedure('public.admin_top_loggers(date, date, integer)') is not null then
      declare
        t1 constant uuid := 'a6900000-0000-4000-8000-000000000001';   -- 5 meals on 3 days (one dish twice, one typed with spaces and a capital), 2 with a photo; a draft; a meal one second after the period
        t2 constant uuid := 'a6900000-0000-4000-8000-000000000002';   -- 4 meals on 2 days
        t3 constant uuid := 'a6900000-0000-4000-8000-000000000003';   -- 4 meals on 2 days: ties with t2
        t4 constant uuid := 'a6900000-0000-4000-8000-000000000004';   -- a meal in the very first and the very last second of the period, one a second before it
        t6 constant uuid := 'a6900000-0000-4000-8000-000000000006';   -- counting down to erasure, 1 meal
        t7 constant uuid := 'a6900000-0000-4000-8000-000000000007';   -- 9 meals, then made an admin: never listed
      begin
        insert into auth.users (id) values (t1), (t2), (t3), (t4), (t6), (t7);
        update public.profiles set name = 'TL Ann' where id = t1;
        update public.profiles set name = 'TL Bea' where id = t2;
        update public.profiles set name = 'TL Cy'  where id = t3;
        update public.profiles set name = 'TL Dee' where id = t4;
        update public.profiles set name = 'TL Fay', account_paused = true, paused_at = now(), deletion_requested_at = now() where id = t6;
        update public.profiles set name = 'TL Gus' where id = t7;
        insert into public.entries (owner_id, status, food, photos, created_at) values
          (t1, 'complete', 'Dal',   '[{"path":"u/a.jpg"}]'::jsonb, '2031-03-02 10:00:00+00'),
          (t1, 'complete', ' dal ', '[]'::jsonb,                   '2031-03-02 19:00:00+00'),
          (t1, 'complete', 'Rice',  '[{"path":"u/b.jpg"}]'::jsonb, '2031-03-03 12:00:00+00'),
          (t1, 'complete', 'Pasta', '[]'::jsonb,                   '2031-03-04 12:00:00+00'),
          (t1, 'complete', 'Pasta', '[]'::jsonb,                   '2031-03-04 20:00:00+00'),
          (t1, 'draft',    'Soup',  '[]'::jsonb,                   '2031-03-05 12:00:00+00'),
          (t1, 'complete', 'Late',  '[]'::jsonb,                   '2031-04-01 00:00:00+00'),
          (t2, 'complete', 'B1', '[]'::jsonb, '2031-03-02 09:00:00+00'), (t2, 'complete', 'B2', '[]'::jsonb, '2031-03-02 10:00:00+00'),
          (t2, 'complete', 'B3', '[]'::jsonb, '2031-03-03 09:00:00+00'), (t2, 'complete', 'B4', '[]'::jsonb, '2031-03-03 10:00:00+00'),
          (t3, 'complete', 'C1', '[]'::jsonb, '2031-03-03 09:00:00+00'), (t3, 'complete', 'C2', '[]'::jsonb, '2031-03-03 10:00:00+00'),
          (t3, 'complete', 'C3', '[]'::jsonb, '2031-03-04 09:00:00+00'), (t3, 'complete', 'C4', '[]'::jsonb, '2031-03-04 10:00:00+00'),
          (t4, 'complete', 'D1', '[]'::jsonb, '2031-03-01 00:00:00+00'), (t4, 'complete', 'D2', '[]'::jsonb, '2031-03-31 23:59:59+00'),
          (t4, 'complete', 'D0', '[]'::jsonb, '2031-02-28 23:59:59+00'),
          (t6, 'complete', 'F1', '[]'::jsonb, '2031-03-10 12:00:00+00');
        -- the most meals of all, and then made an admin (an account that already holds meals may become one, 055): still never listed
        insert into public.entries (owner_id, status, food, photos, created_at)
          select t7, 'complete', 'Gus ' || n, '[]'::jsonb, '2031-03-05 12:00:00+00'::timestamptz + make_interval(mins => n) from generate_series(1, 9) n;
        insert into public.admins (user_id) values (t7);

        v_rep := v_rep
          || test_harness.line('069: the ranking for the month: best first, a tie shares a rank, drafts, admins and meals outside the period left out',
               test_harness.as_user(g1, 'authenticated', $q$select string_agg(name || ':' || rank || ':' || entries, ',' order by rank, name) from public.admin_top_loggers('2031-03-01', '2031-03-31', 10)$q$),
               'TL Ann:1:5,TL Bea:2:4,TL Cy:2:4,TL Dee:4:2,TL Fay:5:1')
          || test_harness.line('069: a person''s numbers (days on which they logged, different dishes, meals with a photo, first and last day)',
               test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/', active_days, different_dishes, with_photo, first_entry, last_entry) from public.admin_top_loggers('2031-03-01', '2031-03-31', 10) where name = 'TL Ann'$q$),
               '3/3/2/2031-03-02/2031-03-04')
          || test_harness.line('069: every row says how many people and meals the period holds',
               test_harness.as_user(g1, 'authenticated', $q$select string_agg(distinct people_in_range || '/' || entries_in_range, ',') from public.admin_top_loggers('2031-03-01', '2031-03-31', 10)$q$), '5/16')
          || test_harness.line('069: the admin is never listed, however many meals they logged',
               test_harness.as_user(g1, 'authenticated', $q$select count(*)::text from public.admin_top_loggers('2031-03-01', '2031-03-31', 100) where name = 'TL Gus'$q$), '0')
          || test_harness.line('069: a person counting down to erasure is listed, with that said',
               test_harness.as_user(g1, 'authenticated', $q$select account_state from public.admin_top_loggers('2031-03-01', '2031-03-31', 10) where name = 'TL Fay'$q$), 'deleting')
          || test_harness.line('069: the first and the last second of the period count, a second outside does not',
               test_harness.as_user(g1, 'authenticated', $q$select entries::text from public.admin_top_loggers('2031-03-01', '2031-03-31', 10) where name = 'TL Dee'$q$), '2')
          || test_harness.line('069: all time counts everything complete (the late meal too), still not the draft',
               test_harness.as_user(g1, 'authenticated', $q$select string_agg(name || ':' || entries, ',' order by name) from public.admin_top_loggers(null, null, 100) where name in ('TL Ann', 'TL Dee')$q$), 'TL Ann:6,TL Dee:3')
          || test_harness.line('069: a period with no end counts from its start',
               test_harness.as_user(g1, 'authenticated', $q$select string_agg(name || ':' || entries, ',' order by name) from public.admin_top_loggers('2031-03-31', null, 100) where name in ('TL Ann', 'TL Dee')$q$), 'TL Ann:1,TL Dee:1')
          || test_harness.line('069: a period with no start counts up to its end, the whole last day included',
               test_harness.as_user(g1, 'authenticated', $q$select entries::text from public.admin_top_loggers(null, '2031-02-28', 100) where name = 'TL Dee'$q$), '1')
          || test_harness.line('069: one day is the whole day',
               test_harness.as_user(g1, 'authenticated', $q$select string_agg(name, ',' order by name) from public.admin_top_loggers('2031-03-02', '2031-03-02', 10) where rank = 1$q$), 'TL Ann,TL Bea')
          || test_harness.line('069: a period that ends before it starts is empty',
               test_harness.as_user(g1, 'authenticated', $q$select count(*)::text from public.admin_top_loggers('2031-03-31', '2031-03-01', 10)$q$), '0')
          || test_harness.line('069: the limit cuts the list; a silly or missing limit still gives a sensible one (2, -5, 0, none)',
               test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/',
                  (select count(*) from public.admin_top_loggers('2031-03-01', '2031-03-31', 2)),
                  (select count(*) from public.admin_top_loggers('2031-03-01', '2031-03-31', -5)),
                  (select count(*) from public.admin_top_loggers('2031-03-01', '2031-03-31', 0)),
                  (select count(*) from public.admin_top_loggers('2031-03-01', '2031-03-31', null)))$q$), '2/1/1/5')
          || test_harness.line('069: a huge limit is cut to 100',
               test_harness.as_user(g1, 'authenticated', $q$select (count(*) <= 100)::text from public.admin_top_loggers(null, null, 100000)$q$), 'true')
          || test_harness.line('069: it says when people tied at the last rank shown do not all fit (limits 2, 3, 1, 10)',
               test_harness.as_user(g1, 'authenticated', $q$select concat_ws('/',
                  (select bool_or(tied_beyond_limit) from public.admin_top_loggers('2031-03-01', '2031-03-31', 2)),
                  (select bool_or(tied_beyond_limit) from public.admin_top_loggers('2031-03-01', '2031-03-31', 3)),
                  (select bool_or(tied_beyond_limit) from public.admin_top_loggers('2031-03-01', '2031-03-31', 1)),
                  (select bool_or(tied_beyond_limit) from public.admin_top_loggers('2031-03-01', '2031-03-31', 10)))$q$), 't/f/f/f')
          || test_harness.line('069: a person who is not an admin gets nothing', test_harness.as_user(g2, 'authenticated', 'select count(*)::text from public.admin_top_loggers(null, null, 100)'), '0')
          || test_harness.line('069: a signed-out visitor is refused', test_harness.as_user(null, 'anon', 'select count(*)::text from public.admin_top_loggers(null, null, 100)'), 'ERR:42501')
          || test_harness.line('069: it runs with the owner''s rights, pins its search path, only reads, and asks for an admin first', (
               select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'admin_top_loggers'
                  and p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig::text like '%search_path%', false) and p.prosrc ~ 'bb_is_admin'), '1')
          || test_harness.line('069: what it returns holds no entry text, place, address or email',
               (pg_get_function_result('public.admin_top_loggers(date, date, integer)'::regprocedure) !~* '(food|place|email|address|reflection|reason)')::text, 'true')
          || test_harness.line('069: who may run it (signed out / signed in)',
               has_function_privilege('anon', 'public.admin_top_loggers(date, date, integer)', 'execute')::text || '/' || has_function_privilege('authenticated', 'public.admin_top_loggers(date, date, integer)', 'execute')::text, 'false/true');
      end;
    end if;

    raise exception 'UNDO_PAGING';   -- throw the throw-away people away
  exception when others then
    if sqlerrm <> 'UNDO_PAGING' then
      v_rep := v_rep || 'FAIL  064 paging checks crashed: ' || sqlerrm || E'\n';
    end if;
  end;
  return v_rep;
end
$p$;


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
