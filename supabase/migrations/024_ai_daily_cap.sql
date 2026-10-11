-- ============================================================
-- A daily allowance for AI calls, counted per person, plus a size guard on analytics events.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 023.
-- It adds a table and a function; it changes no existing rule and no existing data.
--
-- Why: the Gemini key is shared by everyone, and today any signed-in person can call the
-- proxy as often as they like. The proxy (supabase/functions/gemini-proxy) now asks
-- ai_take_slot() before every Gemini call; over the limit it answers "daily cap" instead.
--
-- What this does:
--  1. public.ai_usage(user_id, day, calls): one row per person per UTC day. Nobody can write
--     it directly; a person can read only their own row (so a "12 of 30 used" label is
--     possible later). Deleted with the account (on delete cascade).
--  2. public.ai_take_slot(p_limit): counts one call for the signed-in person and says
--     {ok, used, limit}. The check and the count are one statement (INSERT ... ON CONFLICT
--     DO UPDATE ... WHERE calls < limit), so two calls at the same instant cannot both
--     take the last slot. Signed-out callers are refused. The limit is passed by the proxy
--     (secret AI_DAILY_LIMIT, default 30); a person calling this directly can only use up
--     their own allowance, it gives them no extra AI.
--  3. A size guard on events.props (2,000 bytes). The largest row on production today is 65
--     bytes. NOT VALID: existing rows are not re-checked, new rows are.
--
-- Undo:
--   alter table public.events drop constraint if exists events_props_size_chk;
--   drop function if exists public.ai_take_slot(integer);
--   drop table if exists public.ai_usage;
-- ============================================================

create table if not exists public.ai_usage (
  user_id uuid    not null references auth.users(id) on delete cascade,
  day     date    not null,
  calls   integer not null default 0 check (calls >= 0),
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;

drop policy if exists "ai_usage: you can read your own" on public.ai_usage;
create policy "ai_usage: you can read your own"
  on public.ai_usage for select
  using ( user_id = (select auth.uid()) );

-- No insert/update/delete policy exists, so RLS refuses them; the grants below make that
-- true even if a policy is added by mistake later.
revoke all on public.ai_usage from anon;
revoke insert, update, delete, truncate, references, trigger on public.ai_usage from authenticated;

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
  v_calls integer;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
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

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_props_size_chk' and conrelid = 'public.events'::regclass) then
    alter table public.events
      add constraint events_props_size_chk check (octet_length(props::text) <= 2000) not valid;
  end if;
end
$$;
