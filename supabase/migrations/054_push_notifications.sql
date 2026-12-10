-- ============================================================
-- Push notifications to phones and browsers (audit row 18.75)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 053.
--
-- What was missing. Notifications lived only inside the app: nothing reached a lock screen, and the "it has been a week" nudges were
-- queued by the app itself when it opened, so they could never bring back anyone who had stopped opening it.
--
-- What this adds (the owner's decisions, 2026-11-10: app and web push only, no email; every kind of notification except sign-in,
-- profile and password ones; a nudge to add an entry; "on this day" memories; a nearby-place nudge that is worked out on the phone and
-- never reaches the server, so it is NOT in this file):
--  1. public.push_devices: one row per phone or browser a person turned notifications on for (a browser's push address and keys, or an
--     app's device token). A person can read and remove their own; they are added only through register_push_device(), which refuses a
--     browser address that is not one of the known push services (so the server can never be made to call an address of someone's
--     choosing), caps a person at 10 devices, and moves a device that is registered by a second account (a shared phone) to that
--     account, so the first account stops receiving. Erased with the account.
--  2. public.notification_prefs: what a person wants (activity, nudges, "on this day", nearby places), quiet hours (default 21:00 to
--     08:00) and their time zone. Read and changed only through get_notification_prefs() and set_notification_prefs().
--  3. public.push_outbox: the queue the sender works through. Nobody can read it (no policy); a trigger on public.notifications fills
--     it, so every kind of in-app notification can also arrive as a push if the person has a device and allows that kind. The text is
--     plain and never carries a dish name or a person's name: the details are in the app.
--  4. Two generators, run hourly by the scheduler: a gentle "add an entry" nudge (at most one every 6 days, early evening, only for a
--     person who has a device and allows nudges) and an "on this day" memory (09:00 their time, only if they have a meal from this date
--     in an earlier year). They write ordinary notifications, which the trigger turns into pushes. A nudge the APP creates while the
--     person is using it is not pushed (they are looking at the app).
--  5. The sender's calls (claim_push_batch, finish_push, drop_push_device), for the server function only, and a scheduler job that wakes
--     the function each minute when something is waiting. Nothing is sent until the function's own secrets exist (the project's push
--     keys): see supabase/PUSH_SETUP.md.
--  6. The list of notification kinds gains 'on_this_day'.
--
-- What this does not do: send anything by itself (the keys are the owner's), or watch anyone's location.
--
-- UNDO (in this order):
--   select cron.unschedule('push-send'); select cron.unschedule('push-nudges'); select cron.unschedule('push-memories');
--   drop trigger if exists notifications_queue_push on public.notifications;
--   drop function if exists public.queue_push_for_notification(), public.push_message(text, text, uuid), public.push_send_time(uuid),
--     public.generate_push_nudges(), public.generate_push_memories(), public.call_push_sender(), public.claim_push_batch(integer),
--     public.finish_push(bigint, text), public.drop_push_device(uuid), public.register_push_device(text, text, text, text, text),
--     public.remove_push_device(text), public.get_notification_prefs(), public.set_notification_prefs(boolean, boolean, boolean, boolean, integer, integer, text);
--   drop table if exists public.push_outbox, public.push_devices, public.notification_prefs;
--   alter table public.notifications drop constraint if exists notifications_type_chk;
--   alter table public.notifications add constraint notifications_type_chk check (type in ('nudge_new_user', 'nudge_week', 'nudge_month',
--     'missing_details', 'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred', 'share_request'));
-- ============================================================

-- ---------- 6. one more kind of notification ----------
alter table public.notifications drop constraint if exists notifications_type_chk;
alter table public.notifications add constraint notifications_type_chk check (type in ('nudge_new_user', 'nudge_week', 'nudge_month',
  'missing_details', 'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred', 'share_request',
  'on_this_day'));

-- ---------- 1. devices ----------
create table if not exists public.push_devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         text not null check (kind in ('web', 'android', 'ios')),
  token        text not null check (char_length(token) between 20 and 2048),
  p256dh       text check (p256dh is null or char_length(p256dh) <= 200),
  auth_secret  text check (auth_secret is null or char_length(auth_secret) <= 100),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, token)
);
create index if not exists push_devices_token on public.push_devices (token);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from anon, authenticated;
grant select on public.push_devices to authenticated;
drop policy if exists "push_devices: read own" on public.push_devices;
create policy "push_devices: read own" on public.push_devices for select to authenticated using (user_id = (select auth.uid()));
-- No insert, update or delete policy: devices come and go through the functions below.

-- ---------- 2. preferences ----------
create table if not exists public.notification_prefs (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  activity    boolean not null default true,
  nudges      boolean not null default true,
  memories    boolean not null default true,
  places      boolean not null default false,
  quiet_start smallint not null default 21 check (quiet_start between 0 and 23),
  quiet_end   smallint not null default 8 check (quiet_end between 0 and 23),
  tz          text not null default 'UTC',
  updated_at  timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
drop policy if exists "notification_prefs: read own" on public.notification_prefs;
create policy "notification_prefs: read own" on public.notification_prefs for select to authenticated using (user_id = (select auth.uid()));

-- ---------- 3. the queue ----------
create table if not exists public.push_outbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  category   text not null check (category in ('activity', 'nudges', 'memories')),
  title      text not null check (char_length(title) <= 120),
  body       text not null check (char_length(body) <= 300),
  url        text not null check (url ~ '^[a-z][a-z0-9-]*\.html(\?[A-Za-z0-9=&_-]*)?$'),
  created_at timestamptz not null default now(),
  send_after timestamptz not null default now(),
  sent_at    timestamptz,
  attempts   smallint not null default 0,
  last_error text
);
create index if not exists push_outbox_waiting on public.push_outbox (send_after) where sent_at is null;
create index if not exists push_outbox_user_category on public.push_outbox (user_id, category, created_at);
alter table public.push_outbox enable row level security;
revoke all on public.push_outbox from anon, authenticated;

-- ---------- devices and preferences: what a person can do ----------
create or replace function public.register_push_device(p_kind text, p_token text, p_p256dh text default null, p_auth text default null, p_tz text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
  v_tz text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if p_kind is null or p_kind not in ('web', 'android', 'ios') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if p_token is null or char_length(p_token) not between 20 and 2048 then raise exception 'bad_token' using errcode = '22023'; end if;
  if p_kind = 'web' then
    -- Only the browsers' own push services: the server will call this address, so it must never be one a person made up.
    if p_token !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/[^[:space:]]+$'
       or p_p256dh is null or p_auth is null then
      raise exception 'bad_web_subscription' using errcode = '22023';
    end if;
  else
    if p_token ~ '[[:space:]]' then raise exception 'bad_token' using errcode = '22023'; end if;
  end if;
  select count(*) into v_count from public.push_devices where user_id = v_uid and token <> p_token;
  if v_count >= 10 then raise exception 'too_many_devices' using errcode = '22023'; end if;
  -- a phone or browser belongs to one account: a second account signing in on it takes it over
  delete from public.push_devices where token = p_token and user_id <> v_uid;
  insert into public.push_devices (user_id, kind, token, p256dh, auth_secret)
  values (v_uid, p_kind, p_token, p_p256dh, p_auth)
  on conflict (user_id, token) do update set kind = excluded.kind, p256dh = excluded.p256dh, auth_secret = excluded.auth_secret, last_seen_at = now();
  v_tz := case when p_tz is not null and exists (select 1 from pg_catalog.pg_timezone_names n where n.name = p_tz) then p_tz else 'UTC' end;
  insert into public.notification_prefs (user_id, tz) values (v_uid, v_tz) on conflict (user_id) do nothing;
end
$$;
revoke all on function public.register_push_device(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_device(text, text, text, text, text) to authenticated;

create or replace function public.remove_push_device(p_token text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  delete from public.push_devices where user_id = auth.uid() and token = p_token;
end
$$;
revoke all on function public.remove_push_device(text) from public, anon;
grant execute on function public.remove_push_device(text) to authenticated;

create or replace function public.get_notification_prefs()
returns table (activity boolean, nudges boolean, memories boolean, places boolean, quiet_start integer, quiet_end integer, tz text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  return query
    select p.activity, p.nudges, p.memories, p.places, p.quiet_start::integer, p.quiet_end::integer, p.tz
      from public.notification_prefs p where p.user_id = auth.uid();
  if not found then
    return query select true, true, true, false, 21, 8, 'UTC'::text;
  end if;
end
$$;
revoke all on function public.get_notification_prefs() from public, anon;
grant execute on function public.get_notification_prefs() to authenticated;

create or replace function public.set_notification_prefs(p_activity boolean, p_nudges boolean, p_memories boolean, p_places boolean, p_quiet_start integer, p_quiet_end integer, p_tz text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if p_activity is null or p_nudges is null or p_memories is null or p_places is null then raise exception 'bad_prefs' using errcode = '22023'; end if;
  if p_quiet_start is null or p_quiet_end is null or p_quiet_start not between 0 and 23 or p_quiet_end not between 0 and 23 then raise exception 'bad_hours' using errcode = '22023'; end if;
  if p_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = p_tz) then raise exception 'bad_timezone' using errcode = '22023'; end if;
  insert into public.notification_prefs (user_id, activity, nudges, memories, places, quiet_start, quiet_end, tz, updated_at)
  values (auth.uid(), p_activity, p_nudges, p_memories, p_places, p_quiet_start, p_quiet_end, p_tz, now())
  on conflict (user_id) do update set activity = excluded.activity, nudges = excluded.nudges, memories = excluded.memories, places = excluded.places,
    quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, tz = excluded.tz, updated_at = now();
end
$$;
revoke all on function public.set_notification_prefs(boolean, boolean, boolean, boolean, integer, integer, text) from public, anon;
grant execute on function public.set_notification_prefs(boolean, boolean, boolean, boolean, integer, integer, text) to authenticated;

-- ---------- the words of a push: plain, never a dish or a person's name ----------
create or replace function public.push_message(p_type text, p_message text, p_entry uuid) returns jsonb
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'reaction'                    then jsonb_build_object('category', 'activity', 'title', 'Someone reacted to your entry', 'body', 'Open 8w/me to see who.', 'url', 'notifications.html')
    when 'shared_with_you'             then jsonb_build_object('category', 'activity', 'title', 'An entry was shared with you', 'body', 'Open 8w/me to take a look.', 'url', 'notifications.html')
    when 'share_request'               then jsonb_build_object('category', 'activity', 'title', 'Someone would like to share an entry with you', 'body', 'You choose whether to accept.', 'url', 'notifications.html')
    when 'entry_transferred'           then jsonb_build_object('category', 'activity', 'title', 'An entry was handed over to you', 'body', 'It is yours now. Open 8w/me to see it.', 'url', 'notifications.html')
    when 'possible_duplicate'          then jsonb_build_object('category', 'activity', 'title', 'A possible duplicate needs a look', 'body', 'Two entries look alike.', 'url', 'notifications.html')
    when 'possible_duplicate_unshared' then jsonb_build_object('category', 'activity', 'title', 'A possible duplicate needs a look', 'body', 'Two entries look alike.', 'url', 'notifications.html')
    when 'missing_details'             then jsonb_build_object('category', 'activity', 'title', 'An entry is missing a detail', 'body', 'A minute now makes it easier to find later.', 'url', 'notifications.html')
    when 'nudge_new_user'              then jsonb_build_object('category', 'nudges', 'title', 'Ready for your first entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'nudge_week'                  then jsonb_build_object('category', 'nudges', 'title', 'Time for a new entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'nudge_month'                 then jsonb_build_object('category', 'nudges', 'title', 'Time for a new entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'on_this_day'                 then jsonb_build_object('category', 'memories', 'title', 'On this day', 'body', left(coalesce(p_message, ''), 200), 'url', 'notifications.html')
    else null
  end
$$;

-- ---------- when a push may be sent: not in the person's quiet hours ----------
create or replace function public.push_send_time(p_user uuid) returns timestamptz
language plpgsql stable security definer set search_path = ''
as $$
declare
  p record;
  v_local timestamp;
  v_hour integer;
  v_in_quiet boolean;
begin
  select quiet_start, quiet_end, tz into p from public.notification_prefs where user_id = p_user;
  if not found or p.quiet_start = p.quiet_end then return now(); end if;
  v_local := now() at time zone p.tz;
  v_hour := extract(hour from v_local)::integer;
  v_in_quiet := case when p.quiet_start < p.quiet_end then v_hour >= p.quiet_start and v_hour < p.quiet_end
                     else v_hour >= p.quiet_start or v_hour < p.quiet_end end;
  if not v_in_quiet then return now(); end if;
  -- the next moment the quiet hours end, in the person's own time
  return (date_trunc('day', v_local) + make_interval(days => case when p.quiet_start > p.quiet_end and v_hour >= p.quiet_start then 1 else 0 end, hours => p.quiet_end::integer)) at time zone p.tz;
end
$$;
revoke all on function public.push_send_time(uuid) from public, anon, authenticated;

-- ---------- every notification can also be a push ----------
create or replace function public.queue_push_for_notification() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  m jsonb := public.push_message(new.type, new.message, new.entry_id);
  v_cat text;
  v_allowed boolean;
  v_url text;
begin
  if m is null then return new; end if;
  v_cat := m ->> 'category';
  -- a nudge the app writes while the person is using it is not pushed to them
  if v_cat = 'nudges' and auth.uid() is not null then return new; end if;
  if not exists (select 1 from public.push_devices d where d.user_id = new.user_id) then return new; end if;
  select case v_cat when 'activity' then coalesce(p.activity, true) when 'nudges' then coalesce(p.nudges, true) else coalesce(p.memories, true) end
    into v_allowed from (select 1) x left join public.notification_prefs p on p.user_id = new.user_id;
  if not coalesce(v_allowed, true) then return new; end if;
  v_url := case when new.type = 'on_this_day' and new.entry_id is not null then 'entry-view.html?id=' || new.entry_id::text else m ->> 'url' end;
  insert into public.push_outbox (user_id, category, title, body, url, send_after)
  values (new.user_id, v_cat, m ->> 'title', m ->> 'body', v_url, public.push_send_time(new.user_id));
  return new;
end
$$;
revoke all on function public.queue_push_for_notification() from public, anon, authenticated;
drop trigger if exists notifications_queue_push on public.notifications;
create trigger notifications_queue_push after insert on public.notifications
  for each row execute function public.queue_push_for_notification();

-- ---------- 4. the two generators ----------
create or replace function public.generate_push_nudges() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_latest record;
  v_idle interval;
  v_made integer := 0;
  v_rows integer;
begin
  for r in
    select p.user_id, p.tz from public.notification_prefs p
     where p.nudges
       and exists (select 1 from public.push_devices d where d.user_id = p.user_id)
       and extract(hour from (now() at time zone p.tz)) between 17 and 18
       and not exists (select 1 from public.push_outbox o where o.user_id = p.user_id and o.category = 'nudges' and o.created_at > now() - interval '6 days')
  loop
    select e.id, e.created_at into v_latest from public.entries e where e.owner_id = r.user_id and e.status = 'complete' order by e.created_at desc limit 1;
    if not found then
      insert into public.notifications (user_id, type, entry_id, message)
      select r.user_id, 'nudge_new_user', null,
             'Your 8w/me is still a blank page, and it''s already been a day. Somewhere in there was a bite worth remembering — write it down before the plate gets cleared.'
       where (select u.created_at from auth.users u where u.id = r.user_id) <= now() - interval '1 day'
         and not exists (select 1 from public.notifications n where n.user_id = r.user_id and n.type = 'nudge_new_user' and n.entry_id is null);
      get diagnostics v_rows = row_count;
      v_made := v_made + v_rows;
    else
      v_idle := now() - v_latest.created_at;
      if v_idle >= interval '30 days' then
        insert into public.notifications (user_id, type, entry_id, message)
        select r.user_id, 'nudge_month', v_latest.id,
               'It''s been a whole month since your last entry. Those meals are already starting to blur together in memory — whatever''s on your plate tonight is a good place to pick the thread back up.'
         where not exists (select 1 from public.notifications n where n.user_id = r.user_id and n.type = 'nudge_month' and n.entry_id = v_latest.id);
        get diagnostics v_rows = row_count;
        v_made := v_made + v_rows;
      elsif v_idle >= interval '7 days' then
        insert into public.notifications (user_id, type, entry_id, message)
        select r.user_id, 'nudge_week', v_latest.id,
               'Your last entry has been sitting alone for a week now. Plenty of meals have quietly come and gone since then — give the next one a page.'
         where not exists (select 1 from public.notifications n where n.user_id = r.user_id and n.type = 'nudge_week' and n.entry_id = v_latest.id);
        get diagnostics v_rows = row_count;
        v_made := v_made + v_rows;
      end if;
    end if;
  end loop;
  return v_made;
end
$$;
revoke all on function public.generate_push_nudges() from public, anon, authenticated;

create or replace function public.generate_push_memories() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_today date;
  v_e record;
  v_made integer := 0;
begin
  for r in
    select p.user_id, p.tz from public.notification_prefs p
     where p.memories
       and exists (select 1 from public.push_devices d where d.user_id = p.user_id)
       and extract(hour from (now() at time zone p.tz)) = 9
       and not exists (select 1 from public.notifications n where n.user_id = p.user_id and n.type = 'on_this_day' and n.created_at > now() - interval '20 hours')
  loop
    v_today := (now() at time zone r.tz)::date;
    select e.id, (extract(year from v_today) - extract(year from e.ate_on))::integer as years into v_e
      from public.entries e
     where e.owner_id = r.user_id and e.status = 'complete' and e.ate_on is not null and e.ate_on < v_today
       and extract(month from e.ate_on) = extract(month from v_today) and extract(day from e.ate_on) = extract(day from v_today)
     order by e.ate_on desc limit 1;
    if found then
      insert into public.notifications (user_id, type, entry_id, message)
      values (r.user_id, 'on_this_day', v_e.id,
              case when v_e.years = 1 then 'A year ago today you wrote a meal down. Open it to remember.' else v_e.years::text || ' years ago today you wrote a meal down. Open it to remember.' end);
      v_made := v_made + 1;
    end if;
  end loop;
  return v_made;
end
$$;
revoke all on function public.generate_push_memories() from public, anon, authenticated;

-- ---------- 5. the sender's calls (the server function only) ----------
create or replace function public.claim_push_batch(p_limit integer default 50) returns table (id bigint, user_id uuid, category text, title text, body text, url text, devices jsonb)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with picked as (
    select o.id from public.push_outbox o
     where o.sent_at is null and o.send_after <= now() and o.attempts < 4
     order by o.id limit greatest(1, least(coalesce(p_limit, 50), 200)) for update skip locked
  ), marked as (
    update public.push_outbox o set attempts = o.attempts + 1, send_after = now() + interval '10 minutes'
     from picked where o.id = picked.id
    returning o.id, o.user_id, o.category, o.title, o.body, o.url
  )
  select m.id, m.user_id, m.category, m.title, m.body, m.url,
         coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'token', d.token, 'p256dh', d.p256dh, 'auth', d.auth_secret)) from public.push_devices d where d.user_id = m.user_id), '[]'::jsonb)
    from marked m;
end
$$;
revoke all on function public.claim_push_batch(integer) from public, anon, authenticated;
grant execute on function public.claim_push_batch(integer) to service_role;

create or replace function public.finish_push(p_id bigint, p_error text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is null then
    update public.push_outbox set sent_at = now(), last_error = null where id = p_id;
  else
    update public.push_outbox set last_error = left(p_error, 300) where id = p_id;
  end if;
end
$$;
revoke all on function public.finish_push(bigint, text) from public, anon, authenticated;
grant execute on function public.finish_push(bigint, text) to service_role;

create or replace function public.drop_push_device(p_id uuid) returns void
language sql security definer set search_path = ''
as $$ delete from public.push_devices where id = p_id $$;
revoke all on function public.drop_push_device(uuid) from public, anon, authenticated;
grant execute on function public.drop_push_device(uuid) to service_role;

-- What the minute job runs: wake the server function when something is waiting. Reads the same Vault entries as the deletion sweep
-- (cron_secret, sweep_anon_key) and one of its own (push_url, set once per environment). Anything missing means "push is not switched on
-- here": it does nothing, and says nothing, so an environment without push keys is not filled with failed runs.
create or replace function public.call_push_sender() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_key text;
  v_secret text;
begin
  if not exists (select 1 from public.push_outbox where sent_at is null and send_after <= now() and attempts < 4) then return; end if;
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'push_url';
  select decrypted_secret into v_key    from vault.decrypted_secrets where name = 'sweep_anon_key';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_key is null or v_secret is null then return; end if;
  perform net.http_post(url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'x-cron-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
end
$$;
revoke all on function public.call_push_sender() from public, anon, authenticated;

select cron.schedule('push-send',     '* * * * *',  $job$select public.call_push_sender()$job$);
select cron.schedule('push-nudges',   '7 * * * *',  $job$select public.generate_push_nudges()$job$);
select cron.schedule('push-memories', '12 * * * *', $job$select public.generate_push_memories()$job$);
