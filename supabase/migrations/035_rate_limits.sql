-- ============================================================
-- Per-person speed limits, set from the admin's Rate limits page (audit items 8.1 and 9.3).
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 034.
--
-- What was wrong. Supabase does not cap what one account does. A script, or one person with a grudge, could
-- insert hundreds of entries, reactions (each one notifies the owner) or shares (each one lands in a victim's
-- bell) an hour. Only three things were limited, each by a number written into the code: new people shared
-- with, invitations and reports.
--
-- What this does:
--  1. public.rate_limits: one row per kind of write, with the numbers (per hour, per day, and a lower daily
--     number for a brand-new account where that applies), an on/off switch, and the original values so the
--     admin can reset. Only an admin can read or change it, and only through the admin_* functions below.
--  2. public.rate_counters: how many of each kind a person has done in the current hour and day. One row per
--     person, kind and window, updated in the same statement that checks it (INSERT ... ON CONFLICT DO UPDATE
--     ... WHERE n < limit), so two requests at the same instant cannot both take the last slot. This counts
--     work the database itself saw, not a timestamp the app sent, so backdating a row dodges nothing.
--  3. A guard on every insert into entries, reactions, wishlist, trips, place_notes, invites and events, and a second
--     guard on shares for "the same person again and again". The guard runs row by row, so one request that
--     inserts 500 rows is stopped at the limit and the whole request is refused. It applies only when a person
--     acts for themselves (not the database owner, a transfer, an invitation accepted on someone's behalf),
--     and saving a row that already exists (autosave, an edit sent as an upsert) never counts.
--     Over the limit: the request fails with "rate_limit_reached" (error 54000). Usage events are the one
--     exception: they are dropped silently, so analytics can never show an error.
--  4. The three existing limits (new people shared with, new people invited, reports) and the daily AI
--     allowance now read their numbers from the same table, with the same values they had.
--  5. admin_list_rate_limits(), admin_set_rate_limit(), admin_reset_rate_limit() and
--     admin_rate_limit_changes(): the admin page's side. Each refuses anyone who is not an admin. Every change
--     is logged with who made it and the old and new numbers.
--  6. A daily clean-up of counters older than three days.
--
-- Starting values (all far above what a person does by hand; the admin can change them any time):
--   entries 1,000/hour 3,000/day (a journal import creates many) - reactions 60/300 - shares to one person 30/60
--   new people shared with 20/day (5 in an account's first day) - new people invited the same - reports 20/day
--   want-to-try 100/500 - trips 30/100 - place notes 100/500 - invitation records 100/500 - duplicate reports 200/1,000
--   (raised automatically by the app) - usage events 300/2,000 (dropped, not refused)
--   AI requests 5/day (the proxy still passes 5; this table now decides).
--
-- Not changed: who can read or write what (every rule from 001 to 034 is untouched).
--
-- UNDO (in this order):
--   select cron.unschedule('purge-rate-counters');
--   drop trigger if exists rate_limit_entries on public.entries;       drop trigger if exists rate_limit_reactions on public.reactions;
--   drop trigger if exists rate_limit_wishlist on public.wishlist;     drop trigger if exists rate_limit_trips on public.trips;
--   drop trigger if exists rate_limit_invites_total on public.invites;
--   drop trigger if exists rate_limit_place_notes on public.place_notes; drop trigger if exists rate_limit_events on public.events;
--   drop trigger if exists shares_recipient_guard on public.shares;
--   drop function if exists public.rate_limit_guard(), public.shares_recipient_guard(), public.bb_rate_take(uuid, text, text),
--     public.admin_list_rate_limits(), public.admin_set_rate_limit(text, integer, integer, integer, boolean),
--     public.admin_reset_rate_limit(text), public.admin_rate_limit_changes();
--   -- restore shares_throttle(), reports_throttle() as in 031, invites_throttle() as in 034 and ai_take_slot() as in 024
--   drop table if exists public.rate_limit_changes, public.rate_counters, public.rate_limits;
-- ============================================================

-- ---------- the numbers ----------
create table if not exists public.rate_limits (
  key                         text primary key,
  label                       text not null,
  description                 text not null,
  windows                     text not null check (windows in ('hour_day', 'day', 'day_newaccount')),
  mode                        text not null default 'refuse' check (mode in ('refuse', 'drop')),
  can_disable                 boolean not null default true,
  enabled                     boolean not null default true,
  per_hour                    integer check (per_hour between 1 and 100000),
  per_day                     integer check (per_day between 1 and 100000),
  new_account_per_day         integer check (new_account_per_day between 1 and 100000),
  default_per_hour            integer,
  default_per_day             integer,
  default_new_account_per_day integer,
  sort_order                  integer not null default 0,
  updated_by                  uuid references public.profiles (id) on delete set null,
  updated_at                  timestamptz not null default now()
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
-- No policy on purpose: nobody reads this table directly. The admin page goes through admin_list_rate_limits().

insert into public.rate_limits
  (key, label, description, windows, mode, can_disable, per_hour, per_day, new_account_per_day,
   default_per_hour, default_per_day, default_new_account_per_day, sort_order)
values
  ('entries', 'Meals logged',
   'New entries one person can create. Saving changes to an entry that already exists never counts, so editing and autosave are unaffected. Importing a journal creates many entries at once; if an import is stopped by this limit, importing the same file again later skips what is already in.',
   'hour_day', 'refuse', true, 1000, 3000, null, 1000, 3000, null, 10),
  ('reactions', 'Reactions',
   'Reactions one person can leave on other people''s entries. Each one sends the owner a notification.',
   'hour_day', 'refuse', true, 60, 300, null, 60, 300, null, 20),
  ('offers_per_person', 'Shares to the same person',
   'Entries and trips one person can share with one other person. Stops a pile of requests landing on a single recipient.',
   'hour_day', 'refuse', true, 30, 60, null, 30, 60, null, 30),
  ('new_people_shares', 'New people shared with',
   'Different people one person can start sharing with in a day. A brand-new account (under a day old) gets the lower number. More entries for someone already shared with today do not count.',
   'day_newaccount', 'refuse', true, null, 20, 5, null, 20, 5, 40),
  ('new_people_invites', 'New people invited',
   'Different phone numbers or emails one person can invite in a day. A brand-new account gets the lower number.',
   'day_newaccount', 'refuse', true, null, 20, 5, null, 20, 5, 50),
  ('reports', 'Reports',
   'Reports one person can file about other people in a day.',
   'day', 'refuse', true, null, 20, null, null, 20, null, 60),
  ('wishlist', 'Want-to-try items',
   'Items one person can add to their Want to Try list.',
   'hour_day', 'refuse', true, 100, 500, null, 100, 500, null, 70),
  ('trips', 'Trips',
   'Trips one person can create.',
   'hour_day', 'refuse', true, 30, 100, null, 30, 100, null, 80),
  ('place_notes', 'Place notes',
   'Notes one person can start on places. Editing a note that exists never counts.',
   'hour_day', 'refuse', true, 100, 500, null, 100, 500, null, 90),
  ('invites_total', 'Invitations created',
   'Invitation records one person can create (one for each time they invite someone to see an entry). The number of different new people is limited separately above.',
   'hour_day', 'refuse', true, 100, 500, null, 100, 500, null, 95),
  ('duplicate_reports', 'Duplicate reports',
   'Possible-duplicate notices one person''s app can raise about entries shared with them. Raised automatically when a page opens, so keep this generous.',
   'hour_day', 'refuse', true, 200, 1000, null, 200, 1000, null, 96),
  ('events', 'Usage events',
   'The anonymous usage counts the app sends about itself. Over the limit they are dropped silently, so the app never shows an error.',
   'hour_day', 'drop', true, 300, 2000, null, 300, 2000, null, 100),
  ('ai_per_day', 'AI requests',
   'AI requests one person can make in a day (the day resets at 00:00 UTC). This cannot be switched off: the AI key is shared and paid for.',
   'day', 'refuse', false, null, 5, null, null, 5, null, 110)
on conflict (key) do nothing;

-- ---------- what each person has done in the current hour and day ----------
create table if not exists public.rate_counters (
  user_id    uuid    not null references auth.users (id) on delete cascade,
  key        text    not null,
  subject    text    not null default '',
  bucket     text    not null,
  n          integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, key, subject, bucket)
);
alter table public.rate_counters enable row level security;
revoke all on public.rate_counters from anon, authenticated;

create table if not exists public.rate_limit_changes (
  id         uuid primary key default gen_random_uuid(),
  key        text not null,
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now(),
  old_values jsonb,
  new_values jsonb
);
alter table public.rate_limit_changes enable row level security;
revoke all on public.rate_limit_changes from anon, authenticated;

-- ---------- count one, or say no ----------
-- true: allowed, and counted. false: over a limit, nothing counted. A kind that is switched off, or missing from
-- the table, is always allowed.
create or replace function public.bb_rate_take(p_user uuid, p_key text, p_subject text default '')
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  l       record;
  v_hour  integer;
  v_day   integer;
  v_hb    text := 'h' || to_char(now() at time zone 'utc', 'YYYYMMDD"T"HH24');
  v_db    text := 'd' || to_char(now() at time zone 'utc', 'YYYYMMDD');
begin
  select * into l from public.rate_limits rl where rl.key = p_key;
  if not found or not l.enabled then
    return true;
  end if;

  if l.per_hour is not null then
    insert into public.rate_counters as c (user_id, key, subject, bucket, n)
    values (p_user, p_key, p_subject, v_hb, 1)
    on conflict (user_id, key, subject, bucket) do update set n = c.n + 1, updated_at = now()
      where c.n < l.per_hour
    returning c.n into v_hour;
    if v_hour is null then
      return false;
    end if;
  end if;

  if l.per_day is not null then
    insert into public.rate_counters as c (user_id, key, subject, bucket, n)
    values (p_user, p_key, p_subject, v_db, 1)
    on conflict (user_id, key, subject, bucket) do update set n = c.n + 1, updated_at = now()
      where c.n < l.per_day
    returning c.n into v_day;
    if v_day is null then
      if v_hour is not null then
        update public.rate_counters c set n = c.n - 1
         where c.user_id = p_user and c.key = p_key and c.subject = p_subject and c.bucket = v_hb;
      end if;
      return false;
    end if;
  end if;
  return true;
end
$$;
revoke execute on function public.bb_rate_take(uuid, text, text) from public, anon, authenticated;

-- ---------- the guard on a person's own rows ----------
-- Arguments: the kind, the column holding the owner, and (optionally) the columns that identify a row, default id.
create or replace function public.rate_limit_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_key    text := tg_argv[0];
  v_cols   text[] := string_to_array(coalesce(tg_argv[2], 'id'), ',');
  v_owner  uuid;
  v_exists boolean;
  v_mode   text;
begin
  -- A bug or an outage in the counting must never stop everyone's writes: anything that goes wrong inside
  -- (except the deliberate refusal) lets the row through. The limit is a brake, not a gate.
  begin
    execute format('select ($1).%I', tg_argv[1]) using new into v_owner;
    -- Only when the person acts for themselves: not the database owner, a transfer, a seed.
    if v_owner is null or auth.uid() is distinct from v_owner then
      return new;
    end if;
    -- Saving a row that already exists (autosave, an edit sent as an upsert) is not a new one.
    execute format('select exists (select 1 from %I.%I t where %s)', tg_table_schema, tg_table_name,
                   (select string_agg(format('t.%1$I = ($1).%1$I', u.col), ' and ') from unnest(v_cols) as u(col)))
      using new into v_exists;
    if v_exists then
      return new;
    end if;
    if public.bb_rate_take(v_owner, v_key, '') then
      return new;
    end if;
    select rl.mode into v_mode from public.rate_limits rl where rl.key = v_key;
    if v_mode = 'drop' then
      return null;
    end if;
    raise exception 'rate_limit_reached' using errcode = '54000', detail = v_key,
      hint = 'You are going a little fast. Wait a few minutes and try again.';
  exception
    when sqlstate '54000' then
      raise;
    when others then
      return new;
  end;
end
$$;
revoke execute on function public.rate_limit_guard() from public, anon, authenticated;

drop trigger if exists rate_limit_entries on public.entries;
create trigger rate_limit_entries before insert on public.entries
  for each row execute function public.rate_limit_guard('entries', 'owner_id', 'id');
drop trigger if exists rate_limit_reactions on public.reactions;
create trigger rate_limit_reactions before insert on public.reactions
  for each row execute function public.rate_limit_guard('reactions', 'user_id', 'id');
drop trigger if exists rate_limit_wishlist on public.wishlist;
create trigger rate_limit_wishlist before insert on public.wishlist
  for each row execute function public.rate_limit_guard('wishlist', 'owner_id', 'id');
drop trigger if exists rate_limit_trips on public.trips;
create trigger rate_limit_trips before insert on public.trips
  for each row execute function public.rate_limit_guard('trips', 'owner_id', 'id');
drop trigger if exists rate_limit_place_notes on public.place_notes;
create trigger rate_limit_place_notes before insert on public.place_notes
  for each row execute function public.rate_limit_guard('place_notes', 'owner_id', 'owner_id,place_name');
drop trigger if exists rate_limit_invites_total on public.invites;
create trigger rate_limit_invites_total before insert on public.invites
  for each row execute function public.rate_limit_guard('invites_total', 'invited_by', 'id');
drop trigger if exists rate_limit_events on public.events;
create trigger rate_limit_events before insert on public.events
  for each row execute function public.rate_limit_guard('events', 'user_id', 'id');

-- ---------- the same person again and again ----------
-- shares_throttle() counts DIFFERENT people; this counts how often one sender reaches the SAME recipient.
create or replace function public.shares_recipient_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is distinct from new.shared_by or new.shared_with = new.shared_by then
    return new;
  end if;
  -- Fails open like rate_limit_guard(): only the deliberate refusal stops a share.
  begin
    if public.bb_rate_take(new.shared_by, 'offers_per_person', new.shared_with::text) then
      return new;
    end if;
    raise exception 'rate_limit_reached' using errcode = '54000', detail = 'offers_per_person',
      hint = 'You are sending a lot to one person. Wait a little and try again.';
  exception
    when sqlstate '54000' then
      raise;
    when others then
      return new;
  end;
end
$$;
revoke execute on function public.shares_recipient_guard() from public, anon, authenticated;
drop trigger if exists shares_recipient_guard on public.shares;
create trigger shares_recipient_guard before insert on public.shares
  for each row execute function public.shares_recipient_guard();

-- ---------- the three existing limits now read the table ----------
create or replace function public.shares_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new_account boolean;
  v_cfg   record;
  v_limit int;
  v_recent int;
begin
  -- Only when the sharer is acting for themselves (not an invite being accepted on their behalf).
  if auth.uid() is distinct from new.shared_by then
    return new;
  end if;
  select rl.enabled, rl.per_day, rl.new_account_per_day into v_cfg from public.rate_limits rl where rl.key = 'new_people_shares';
  if found and not v_cfg.enabled then
    return new;
  end if;
  -- More entries for someone already shared with today do not count as a new person.
  if exists (select 1 from public.shares s
              where s.shared_by = new.shared_by and s.shared_with = new.shared_with
                and s.created_at > now() - interval '24 hours') then
    return new;
  end if;
  select (p.created_at > now() - interval '24 hours') into v_new_account
    from public.profiles p where p.id = new.shared_by;
  v_limit := case when coalesce(v_new_account, false) then coalesce(v_cfg.new_account_per_day, 5)
                  else coalesce(v_cfg.per_day, 20) end;
  select count(distinct s.shared_with) into v_recent
    from public.shares s
   where s.shared_by = new.shared_by and s.created_at > now() - interval '24 hours';
  if v_recent >= v_limit then
    raise exception 'share_limit_reached' using errcode = '54000',
      hint = 'You have reached today''s limit for new people.';
  end if;
  return new;
end
$$;
revoke execute on function public.shares_throttle() from public, anon, authenticated;

create or replace function public.invites_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_target text;
  v_cfg    record;
  v_limit  int;
  v_recent int;
begin
  -- Only when the inviter is acting for themselves.
  if auth.uid() is distinct from new.invited_by then
    return new;
  end if;
  select rl.enabled, rl.per_day, rl.new_account_per_day into v_cfg from public.rate_limits rl where rl.key = 'new_people_invites';
  if found and not v_cfg.enabled then
    return new;
  end if;
  v_target := lower(coalesce(new.invited_email, new.invited_phone));
  -- Another entry for someone already invited today does not count as a new person.
  if exists (select 1 from public.invites i
              where i.invited_by = new.invited_by
                and lower(coalesce(i.invited_email, i.invited_phone)) = v_target
                and i.created_at > now() - interval '24 hours') then
    return new;
  end if;
  v_limit := case when coalesce((select p.created_at > now() - interval '24 hours'
                                   from public.profiles p where p.id = new.invited_by), false)
                  then coalesce(v_cfg.new_account_per_day, 5) else coalesce(v_cfg.per_day, 20) end;
  select count(distinct lower(coalesce(i.invited_email, i.invited_phone))) into v_recent
    from public.invites i
   where i.invited_by = new.invited_by and i.created_at > now() - interval '24 hours';
  if v_recent >= v_limit then
    raise exception 'invite_limit_reached' using errcode = '54000',
      hint = 'You have reached today''s limit for new people.';
  end if;
  return new;
end
$$;
revoke execute on function public.invites_throttle() from public, anon, authenticated;

create or replace function public.reports_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_cfg record;
begin
  select rl.enabled, rl.per_day into v_cfg from public.rate_limits rl where rl.key = 'reports';
  if found and not v_cfg.enabled then
    return new;
  end if;
  if (select count(*) from public.reports r
       where r.reporter_id = new.reporter_id and r.created_at > now() - interval '24 hours') >= coalesce(v_cfg.per_day, 20) then
    raise exception 'report_limit_reached' using errcode = '54000';
  end if;
  return new;
end
$$;
revoke execute on function public.reports_throttle() from public, anon, authenticated;

-- ---------- the daily AI allowance: the proxy still passes 5, this table now decides ----------
create or replace function public.ai_take_slot(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid    := (select auth.uid());
  v_day   date    := (now() at time zone 'utc')::date;
  v_limit integer := least(coalesce(p_limit, 0), 1000);
  v_cfg   integer;
  v_calls integer;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;

  select rl.per_day into v_cfg from public.rate_limits rl where rl.key = 'ai_per_day';
  if v_cfg is not null then
    v_limit := least(v_cfg, 1000);
  end if;

  if v_limit < 1 then
    return jsonb_build_object('ok', false, 'used', 0, 'limit', 0);
  end if;

  insert into public.ai_usage as u (user_id, day, calls)
  values (v_uid, v_day, 1)
  on conflict (user_id, day) do update set calls = u.calls + 1
    where u.calls < v_limit
  returning u.calls into v_calls;

  if v_calls is null then
    -- the row exists and is already at the limit: nothing was counted
    select u.calls into v_calls from public.ai_usage u where u.user_id = v_uid and u.day = v_day;
    return jsonb_build_object('ok', false, 'used', coalesce(v_calls, 0), 'limit', v_limit);
  end if;

  return jsonb_build_object('ok', true, 'used', v_calls, 'limit', v_limit);
end;
$$;
revoke execute on function public.ai_take_slot(integer) from public, anon;
grant  execute on function public.ai_take_slot(integer) to authenticated;

-- ---------- the admin's side ----------
create or replace function public.admin_list_rate_limits()
returns table (key text, label text, description text, windows text, mode text, can_disable boolean, enabled boolean,
               per_hour integer, per_day integer, new_account_per_day integer,
               default_per_hour integer, default_per_day integer, default_new_account_per_day integer,
               busiest_hour integer, busiest_day integer, updated_at timestamptz, updated_by_name text)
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
    per_hour := l.per_hour; per_day := l.per_day; new_account_per_day := l.new_account_per_day;
    default_per_hour := l.default_per_hour; default_per_day := l.default_per_day;
    default_new_account_per_day := l.default_new_account_per_day;
    updated_at := l.updated_at;
    updated_by_name := (select p.name from public.profiles p where p.id = l.updated_by);
    busiest_hour := null; busiest_day := null;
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
    end if;
    return next;
  end loop;
end
$$;
revoke all on function public.admin_list_rate_limits() from public, anon;
grant execute on function public.admin_list_rate_limits() to authenticated;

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
                              'new_account_per_day', l.new_account_per_day);
  v_new := jsonb_build_object('enabled', true, 'per_hour', l.default_per_hour, 'per_day', l.default_per_day,
                              'new_account_per_day', l.default_new_account_per_day);
  if v_old = v_new then
    return;
  end if;
  update public.rate_limits rl
     set enabled = true, per_hour = l.default_per_hour, per_day = l.default_per_day,
         new_account_per_day = l.default_new_account_per_day, updated_by = (select auth.uid()), updated_at = now()
   where rl.key = p_key;
  insert into public.rate_limit_changes (key, changed_by, old_values, new_values)
  values (p_key, (select auth.uid()), v_old, v_new);
end
$$;
revoke all on function public.admin_reset_rate_limit(text) from public, anon;
grant execute on function public.admin_reset_rate_limit(text) to authenticated;

create or replace function public.admin_rate_limit_changes()
returns table (changed_at timestamptz, key text, label text, changed_by_name text, old_values jsonb, new_values jsonb)
language sql stable security definer set search_path = ''
as $$
  select c.changed_at, c.key, coalesce(rl.label, c.key), coalesce(p.name, 'Someone'), c.old_values, c.new_values
    from public.rate_limit_changes c
    left join public.rate_limits rl on rl.key = c.key
    left join public.profiles p on p.id = c.changed_by
   where public.bb_is_admin()
   order by c.changed_at desc
   limit 40
$$;
revoke all on function public.admin_rate_limit_changes() from public, anon;
grant execute on function public.admin_rate_limit_changes() to authenticated;

-- ---------- tidy up ----------
-- Every day at 03:17 UTC. Scheduling by name replaces an existing job of the same name.
select cron.schedule('purge-rate-counters', '17 3 * * *',
  $job$delete from public.rate_counters where updated_at < now() - interval '3 days'$job$);
