-- ============================================================
-- Invitations expire after 30 days, waiting shares after 60; both set from the admin's Rate limits page.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 036.
--
-- What was wrong. Nothing ever expired. An invitation link, or an invitation addressed to an email, could be
-- opened years later (an email address that has since been given to someone else would collect it as an offer),
-- and a shared entry nobody had answered sat in the person's bell for ever.
--
-- What this does:
--  1. Two settings in public.rate_limits (the table behind the Rate limits page): invite_expiry (30 days) and
--     offer_expiry (60 days). Each can be changed (7 to 3,650 days), switched off (= never expires, as before) or
--     reset, only by an admin, through the same logged admin functions.
--  2. Expiry is judged from the moment the row was made, live, at the moment it is used (bb_waiting_alive()), so a
--     changed setting applies at once to what is already waiting, and an expired item cannot be used in the hours
--     before the daily clean-up reaches it:
--       - an expired invitation is not claimed, by link or by email; a person who follows an expired link is told
--         so ("expired") instead of silently landing on the journal;
--       - an expired waiting share cannot be accepted (neither one at a time nor by "always accept"), and its
--         sender no longer shows in the accepter's directory.
--     Accepted shares never expire. A declined share stays declined.
--  3. A daily clean-up (03:37 UTC, expire_old_invitations_and_offers()): marks expired invitations "expired" (and
--     brings them back if the setting is raised or switched off), and removes expired waiting shares quietly, so
--     the card leaves the person's bell and the sender can offer again. The sender is not told. At most 5,000
--     shares a run.
--  4. The moment a row was made can no longer be chosen by the person who makes it (shares, invitations, reports).
--     Before, a sender could back-date a share, an invitation or a report to dodge the daily limits that count by
--     that moment (new people, invitations, reports), or future-date one so that it would never expire. A
--     signed-in person's rows are now stamped by the database.
--
-- Not changed: who can read or write what.
--
-- UNDO (in this order):
--   select cron.unschedule('expire-invitations-and-offers');
--   drop trigger if exists a_server_created_at on public.shares;  drop trigger if exists a_server_created_at on public.invites;
--   drop trigger if exists a_server_created_at on public.reports;
--   drop function if exists public.force_server_created_at(), public.expire_old_invitations_and_offers(),
--     public.admin_set_expiry(text, integer, boolean), public.bb_waiting_alive(text, timestamptz);
--   -- restore bb_can_see_person() as in 034, accept_share() as in 032, claim_pending_invites() as in 034,
--   -- admin_list_rate_limits(), admin_set_rate_limit() and admin_reset_rate_limit() as in 035
--   delete from public.rate_limits where key in ('invite_expiry', 'offer_expiry');
--   alter table public.invites drop constraint invites_status_chk;
--   alter table public.invites add constraint invites_status_chk check (status in ('pending', 'claimed'));
--   (the columns days and default_days on rate_limits can stay; they are empty for every other row)
-- ============================================================

-- ---------- the two settings ----------
alter table public.rate_limits add column if not exists days integer;
alter table public.rate_limits add column if not exists default_days integer;

alter table public.rate_limits drop constraint if exists rate_limits_windows_check;
alter table public.rate_limits add constraint rate_limits_windows_check
  check (windows in ('hour_day', 'day', 'day_newaccount', 'days'));
alter table public.rate_limits drop constraint if exists rate_limits_days_check;
alter table public.rate_limits add constraint rate_limits_days_check
  check (days is null or days between 7 and 3650);
alter table public.rate_limits drop constraint if exists rate_limits_days_shape_check;
alter table public.rate_limits add constraint rate_limits_days_shape_check
  check ((windows = 'days') = (days is not null)
         and (windows <> 'days' or (per_hour is null and per_day is null and new_account_per_day is null)));

insert into public.rate_limits
  (key, label, description, windows, mode, can_disable, days, default_days, sort_order)
values
  ('invite_expiry', 'Invitations expire after',
   'How long an invitation to join (the link, or the email or phone number someone was invited by) can still be opened. After that it stops working and the person has to be invited again. Switched off, invitations never expire. A change applies to invitations already waiting.',
   'days', 'refuse', true, 30, 30, 120),
  ('offer_expiry', 'Waiting shares expire after',
   'How long a shared entry that nobody has answered stays in the person''s bell. After that it is removed quietly (the sender is not told) and can be shared again. Entries someone accepted never expire. Switched off, they never expire. A change applies to shares already waiting.',
   'days', 'refuse', true, 60, 60, 130)
on conflict (key) do nothing;

do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.invites'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ~ 'pending' and pg_get_constraintdef(oid) ~ 'claimed' loop
    execute format('alter table public.invites drop constraint %I', c);
  end loop;
end
$$;
alter table public.invites add constraint invites_status_chk check (status in ('pending', 'claimed', 'expired'));

create index if not exists shares_pending_created_idx on public.shares (created_at) where status = 'pending';
create index if not exists invites_unclaimed_created_idx on public.invites (created_at) where claimed_by is null;

-- ---------- has this waiting item outlived its setting? ----------
-- true = still usable. A setting that is switched off, or missing, means "never expires".
create or replace function public.bb_waiting_alive(p_key text, p_created timestamptz) returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (select 1 from public.rate_limits l
                      where l.key = p_key and l.enabled and l.days is not null
                        and p_created < now() - make_interval(days => l.days))
$$;
revoke execute on function public.bb_waiting_alive(text, timestamptz) from public, anon, authenticated;

-- ---------- the moment a row was made is the database's to say ----------
create or replace function public.force_server_created_at() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.created_at := now();
  end if;
  return new;
end
$$;
revoke execute on function public.force_server_created_at() from public, anon, authenticated;

drop trigger if exists a_server_created_at on public.shares;
create trigger a_server_created_at before insert on public.shares
  for each row execute function public.force_server_created_at();
drop trigger if exists a_server_created_at on public.invites;
create trigger a_server_created_at before insert on public.invites
  for each row execute function public.force_server_created_at();
drop trigger if exists a_server_created_at on public.reports;
create trigger a_server_created_at before insert on public.reports
  for each row execute function public.force_server_created_at();

-- ---------- who may see whom: a waiting offer that has expired no longer reveals its sender ----------
create or replace function public.bb_can_see_person(p_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_id is not null
     and (select auth.uid()) is not null
     and not public.bb_is_blocked_by(p_id)
     and (
       p_id = (select auth.uid())
       -- an accepted share, either direction
       or exists (select 1 from public.shares s
                   where s.status = 'accepted'
                     and ((s.shared_by = p_id and s.shared_with = (select auth.uid()))
                       or (s.shared_by = (select auth.uid()) and s.shared_with = p_id)))
       -- someone who has offered me something and is waiting for my answer (and the offer has not expired)
       or exists (select 1 from public.shares s
                   where s.status = 'pending' and s.shared_by = p_id and s.shared_with = (select auth.uid())
                     and public.bb_waiting_alive('offer_expiry', s.created_at))
       -- people I blocked or muted (the list I can undo) and people I always accept
       or exists (select 1 from public.blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = p_id)
       or exists (select 1 from public.sender_trust t where t.recipient_id = (select auth.uid()) and t.sender_id = p_id)
     )
$$;
revoke all on function public.bb_can_see_person(uuid) from public, anon;
grant execute on function public.bb_can_see_person(uuid) to authenticated;

-- ---------- accepting: only a waiting share that has not expired ----------
create or replace function public.accept_share(p_entry uuid, p_always boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sender uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.shares set status = 'accepted'
   where entry_id = p_entry and shared_with = (select auth.uid()) and status = 'pending'
     and public.bb_waiting_alive('offer_expiry', created_at)
  returning shared_by into v_sender;
  if v_sender is null then
    raise exception 'no pending offer' using errcode = 'P0002';
  end if;
  if p_always then
    insert into public.sender_trust (recipient_id, sender_id) values ((select auth.uid()), v_sender) on conflict do nothing;
    update public.shares set status = 'accepted'
     where shared_with = (select auth.uid()) and shared_by = v_sender and status = 'pending'
       and public.bb_waiting_alive('offer_expiry', created_at);
  end if;
end
$$;
revoke execute on function public.accept_share(uuid, boolean) from public, anon;
grant execute on function public.accept_share(uuid, boolean) to authenticated;

-- ---------- claiming an invitation: not after it has expired ----------
create or replace function public.claim_pending_invites(p_invite_id uuid default null)
returns table(claimed_entry_id uuid, share_status text)
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me uuid := auth.uid();
  my_email text;
  rec record;
  v_status text;
begin
  if me is null then
    return;
  end if;

  -- The address on the account counts for the sweep only once it is confirmed.
  select lower(u.email) into my_email from auth.users u where u.id = me and u.email_confirmed_at is not null;

  -- A link followed after its invitation expired: say so, and create nothing.
  if p_invite_id is not null and exists (
       select 1 from public.invites i
        where i.id = p_invite_id and i.claimed_by is null
          and not public.bb_waiting_alive('invite_expiry', i.created_at)) then
    claimed_entry_id := null;
    share_status := 'expired';
    return next;
  end if;

  -- The invite this session followed a link for, then any other still-open invites addressed to the
  -- confirmed email of this account; an expired invitation is neither.
  for rec in
    select i.* from public.invites i
     where i.claimed_by is null
       and public.bb_waiting_alive('invite_expiry', i.created_at)
       and (i.id = p_invite_id
            or (my_email is not null and i.invited_email is not null and lower(i.invited_email) = my_email))
     order by (i.id = p_invite_id) desc nulls last, i.created_at
  loop
    update public.invites set status = 'claimed', claimed_by = me, claimed_at = now() where id = rec.id;
    v_status := null;
    if rec.entry_id is not null
       and rec.invited_by <> me
       and exists (select 1 from public.entries where id = rec.entry_id and owner_id = rec.invited_by)
       and not exists (select 1 from public.blocks b
                        where (b.blocker_id = me and b.blocked_id = rec.invited_by)
                           or (b.blocker_id = rec.invited_by and b.blocked_id = me)) then
      if not exists (select 1 from public.shares where entry_id = rec.entry_id and shared_with = me) then
        perform set_config('bb.offer', '1', true);
        insert into public.shares (entry_id, shared_by, shared_with) values (rec.entry_id, rec.invited_by, me);
        perform set_config('bb.offer', '0', true);
      end if;
      select s.status into v_status from public.shares s where s.entry_id = rec.entry_id and s.shared_with = me;
    end if;
    claimed_entry_id := rec.entry_id;
    share_status := v_status;
    return next;
  end loop;
end;
$$;
revoke execute on function public.claim_pending_invites(uuid) from public, anon;
grant execute on function public.claim_pending_invites(uuid) to authenticated;

-- ---------- the daily clean-up ----------
create or replace function public.expire_old_invitations_and_offers() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv_days integer;
  v_off_days integer;
  v_expired integer := 0;
  v_revived integer := 0;
  v_removed integer := 0;
begin
  select rl.days into v_inv_days from public.rate_limits rl where rl.key = 'invite_expiry' and rl.enabled and rl.days is not null;
  select rl.days into v_off_days from public.rate_limits rl where rl.key = 'offer_expiry' and rl.enabled and rl.days is not null;

  -- An invitation marked expired comes back if the setting was raised or switched off.
  with x as (
    update public.invites i set status = 'pending'
     where i.status = 'expired' and i.claimed_by is null and public.bb_waiting_alive('invite_expiry', i.created_at)
    returning 1)
  select count(*) into v_revived from x;

  if v_inv_days is not null then
    with x as (
      update public.invites i set status = 'expired'
       where i.status = 'pending' and i.claimed_by is null
         and i.created_at < now() - make_interval(days => v_inv_days)
      returning 1)
    select count(*) into v_expired from x;
  end if;

  -- Waiting shares past their time are removed (the delete also takes the card out of the person's bell).
  -- Accepted and declined shares are never touched.
  if v_off_days is not null then
    with old as (
      select s.id from public.shares s
       where s.status = 'pending' and s.created_at < now() - make_interval(days => v_off_days)
       order by s.created_at limit 5000),
    gone as (
      delete from public.shares s using old
       where s.id = old.id and s.status = 'pending'
      returning 1)
    select count(*) into v_removed from gone;
  end if;

  return jsonb_build_object('invitations_expired', v_expired, 'invitations_revived', v_revived, 'shares_removed', v_removed);
end
$$;
revoke execute on function public.expire_old_invitations_and_offers() from public, anon, authenticated;

-- Every day at 03:37 UTC. Scheduling by name replaces an existing job of the same name.
select cron.schedule('expire-invitations-and-offers', '37 3 * * *', $job$select public.expire_old_invitations_and_offers()$job$);

-- ---------- the admin's side ----------
-- The list gains the expiry settings and, for them, how many are waiting and how old the oldest is.
drop function if exists public.admin_list_rate_limits();
create function public.admin_list_rate_limits()
returns table (key text, label text, description text, windows text, mode text, can_disable boolean, enabled boolean,
               per_hour integer, per_day integer, new_account_per_day integer, days integer,
               default_per_hour integer, default_per_day integer, default_new_account_per_day integer, default_days integer,
               busiest_hour integer, busiest_day integer, waiting_count integer, oldest_days integer,
               updated_at timestamptz, updated_by_name text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  l record;
  v_hb text := 'h' || to_char(now() at time zone 'utc', 'YYYYMMDD"T"HH24');
  v_db text := 'd' || to_char(now() at time zone 'utc', 'YYYYMMDD');
begin
  if not public.bb_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  for l in select * from public.rate_limits rl order by rl.sort_order, rl.key loop
    key := l.key; label := l.label; description := l.description; windows := l.windows; mode := l.mode;
    can_disable := l.can_disable; enabled := l.enabled;
    per_hour := l.per_hour; per_day := l.per_day; new_account_per_day := l.new_account_per_day; days := l.days;
    default_per_hour := l.default_per_hour; default_per_day := l.default_per_day;
    default_new_account_per_day := l.default_new_account_per_day; default_days := l.default_days;
    updated_at := l.updated_at;
    updated_by_name := (select p.name from public.profiles p where p.id = l.updated_by);
    busiest_hour := null; busiest_day := null; waiting_count := null; oldest_days := null;
    if l.key in ('entries', 'reactions', 'offers_per_person', 'wishlist', 'trips', 'place_notes', 'events', 'invites_total', 'duplicate_reports') then
      busiest_hour := (select max(c.n) from public.rate_counters c where c.key = l.key and c.bucket = v_hb);
      busiest_day  := (select max(c.n) from public.rate_counters c where c.key = l.key and c.bucket = v_db);
    elsif l.key = 'new_people_shares' then
      busiest_day := (select max(x.n) from (select count(distinct s.shared_with)::integer as n from public.shares s
                       where s.created_at > now() - interval '24 hours' group by s.shared_by) x);
    elsif l.key = 'new_people_invites' then
      busiest_day := (select max(x.n) from (select count(distinct lower(coalesce(i.invited_email, i.invited_phone)))::integer as n
                       from public.invites i where i.created_at > now() - interval '24 hours' group by i.invited_by) x);
    elsif l.key = 'reports' then
      busiest_day := (select max(x.n) from (select count(*)::integer as n from public.reports r
                       where r.created_at > now() - interval '24 hours' group by r.reporter_id) x);
    elsif l.key = 'ai_per_day' then
      busiest_day := (select max(u.calls) from public.ai_usage u where u.day = (now() at time zone 'utc')::date);
    elsif l.key = 'invite_expiry' then
      waiting_count := (select count(*)::integer from public.invites i where i.claimed_by is null and i.status in ('pending', 'expired'));
      oldest_days := (select floor(extract(epoch from now() - min(i.created_at)) / 86400)::integer
                        from public.invites i where i.claimed_by is null and i.status in ('pending', 'expired'));
    elsif l.key = 'offer_expiry' then
      waiting_count := (select count(*)::integer from public.shares s where s.status = 'pending');
      oldest_days := (select floor(extract(epoch from now() - min(s.created_at)) / 86400)::integer
                        from public.shares s where s.status = 'pending');
    end if;
    return next;
  end loop;
end
$$;
revoke all on function public.admin_list_rate_limits() from public, anon;
grant execute on function public.admin_list_rate_limits() to authenticated;

create or replace function public.admin_set_expiry(p_key text, p_days integer, p_enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l     public.rate_limits;
  v_old jsonb;
  v_new jsonb;
begin
  if not public.bb_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into l from public.rate_limits rl where rl.key = p_key for update;
  if not found or l.windows <> 'days' then
    raise exception 'no such expiry setting' using errcode = 'P0002';
  end if;
  if p_days is null or p_days not between 7 and 3650 then
    raise exception 'days must be a whole number from 7 to 3650' using errcode = '22003';
  end if;
  v_old := jsonb_build_object('enabled', l.enabled, 'days', l.days);
  v_new := jsonb_build_object('enabled', coalesce(p_enabled, true), 'days', p_days);
  if v_old = v_new then
    return;
  end if;
  update public.rate_limits rl
     set days = p_days, enabled = coalesce(p_enabled, true), updated_by = (select auth.uid()), updated_at = now()
   where rl.key = p_key;
  insert into public.rate_limit_changes (key, changed_by, old_values, new_values)
  values (p_key, (select auth.uid()), v_old, v_new);
end
$$;
revoke all on function public.admin_set_expiry(text, integer, boolean) from public, anon;
grant execute on function public.admin_set_expiry(text, integer, boolean) to authenticated;

-- The speed-limit setter refuses the expiry settings (they have their own setter).
create or replace function public.admin_set_rate_limit(p_key text, p_per_hour integer, p_per_day integer,
                                                       p_new_account_per_day integer, p_enabled boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l     public.rate_limits;
  v_old jsonb;
  v_new jsonb;
begin
  if not public.bb_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into l from public.rate_limits rl where rl.key = p_key for update;
  if not found then
    raise exception 'no such limit' using errcode = 'P0002';
  end if;
  if l.windows = 'days' then
    raise exception 'this is an expiry setting: change it with admin_set_expiry' using errcode = '22023';
  end if;
  if not coalesce(p_enabled, true) and not l.can_disable then
    raise exception 'this limit cannot be switched off' using errcode = '22023';
  end if;
  if l.windows = 'hour_day' then
    if p_per_hour is null or p_per_day is null or p_new_account_per_day is not null then
      raise exception 'this limit needs an hourly and a daily number' using errcode = '22023';
    end if;
    if p_per_hour > p_per_day then
      raise exception 'the hourly number cannot be above the daily number' using errcode = '22023';
    end if;
  elsif l.windows = 'day' then
    if p_per_day is null or p_per_hour is not null or p_new_account_per_day is not null then
      raise exception 'this limit needs a daily number only' using errcode = '22023';
    end if;
  else
    if p_per_day is null or p_new_account_per_day is null or p_per_hour is not null then
      raise exception 'this limit needs a daily number and a number for new accounts' using errcode = '22023';
    end if;
    if p_new_account_per_day > p_per_day then
      raise exception 'the number for new accounts cannot be above the daily number' using errcode = '22023';
    end if;
  end if;
  if p_key = 'ai_per_day' and p_per_day > 1000 then
    raise exception 'at most 1000 AI requests a day' using errcode = '22023';
  end if;
  if coalesce(p_per_hour, 1) not between 1 and 100000 or coalesce(p_per_day, 1) not between 1 and 100000
     or coalesce(p_new_account_per_day, 1) not between 1 and 100000 then
    raise exception 'numbers must be between 1 and 100000' using errcode = '22003';
  end if;

  v_old := jsonb_build_object('enabled', l.enabled, 'per_hour', l.per_hour, 'per_day', l.per_day,
                              'new_account_per_day', l.new_account_per_day);
  v_new := jsonb_build_object('enabled', coalesce(p_enabled, true), 'per_hour', p_per_hour, 'per_day', p_per_day,
                              'new_account_per_day', p_new_account_per_day);
  if v_old = v_new then
    return;
  end if;
  update public.rate_limits rl
     set enabled = coalesce(p_enabled, true), per_hour = p_per_hour, per_day = p_per_day,
         new_account_per_day = p_new_account_per_day, updated_by = (select auth.uid()), updated_at = now()
   where rl.key = p_key;
  insert into public.rate_limit_changes (key, changed_by, old_values, new_values)
  values (p_key, (select auth.uid()), v_old, v_new);
end
$$;
revoke all on function public.admin_set_rate_limit(text, integer, integer, integer, boolean) from public, anon;
grant execute on function public.admin_set_rate_limit(text, integer, integer, integer, boolean) to authenticated;

-- Reset also restores the number of days of an expiry setting.
create or replace function public.admin_reset_rate_limit(p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l     public.rate_limits;
  v_old jsonb;
  v_new jsonb;
begin
  if not public.bb_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into l from public.rate_limits rl where rl.key = p_key for update;
  if not found then
    raise exception 'no such limit' using errcode = 'P0002';
  end if;
  v_old := jsonb_build_object('enabled', l.enabled, 'per_hour', l.per_hour, 'per_day', l.per_day,
                              'new_account_per_day', l.new_account_per_day)
           || case when l.windows = 'days' then jsonb_build_object('days', l.days) else '{}'::jsonb end;
  v_new := jsonb_build_object('enabled', true, 'per_hour', l.default_per_hour, 'per_day', l.default_per_day,
                              'new_account_per_day', l.default_new_account_per_day)
           || case when l.windows = 'days' then jsonb_build_object('days', l.default_days) else '{}'::jsonb end;
  if v_old = v_new then
    return;
  end if;
  update public.rate_limits rl
     set enabled = true, per_hour = l.default_per_hour, per_day = l.default_per_day,
         new_account_per_day = l.default_new_account_per_day, days = l.default_days,
         updated_by = (select auth.uid()), updated_at = now()
   where rl.key = p_key;
  insert into public.rate_limit_changes (key, changed_by, old_values, new_values)
  values (p_key, (select auth.uid()), v_old, v_new);
end
$$;
revoke all on function public.admin_reset_rate_limit(text) from public, anon;
grant execute on function public.admin_reset_rate_limit(text) to authenticated;
