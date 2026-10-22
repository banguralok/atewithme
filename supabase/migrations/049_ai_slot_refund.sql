-- ============================================================
-- An AI request that Google could not answer is not counted against the person's daily allowance (audit item 5.7, the clear part)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 048.
--
-- What was wrong. The daily allowance (5 requests a person, migration 024) is taken BEFORE Gemini is asked, and was never given back, so
-- a request that failed because Google was down, over its own quota or no longer had the model still used up one of the person's five.
--
-- What this does.
--  1. public.ai_take_slot(): unchanged in what it counts and refuses; when it grants a request its answer now also carries the person's id
--     and the day it counted against (for the refund below). It is the same function, the same rights, an answer with two more fields.
--  2. public.ai_give_back_slot(user, day): takes one request back off that person's count for that day (never below zero). Only the
--     server function can call it (not a signed-in person, who could otherwise refund themselves and have no limit at all). The proxy
--     calls it only when GOOGLE failed: a server error (5xx), "too many requests" (429) or "model not found" (404). Not for a timeout
--     or a network error (the request may have been billed), and not for a request Google refused as a bad request.
--
-- Not done here: splitting the allowance by feature, or changing its size. That is a product decision (audit 5.7), not a fix.
--
-- UNDO: drop function if exists public.ai_give_back_slot(uuid, date);
--       and put the body of public.ai_take_slot() from migration 035 or 024 back (the same without the two extra fields).
-- ============================================================

create or replace function public.ai_take_slot(p_limit integer)
returns jsonb
language plpgsql security definer set search_path = ''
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
    select u.calls into v_calls from public.ai_usage u where u.user_id = v_uid and u.day = v_day;
    return jsonb_build_object('ok', false, 'used', coalesce(v_calls, 0), 'limit', v_limit);
  end if;

  return jsonb_build_object('ok', true, 'used', v_calls, 'limit', v_limit, 'user', v_uid, 'day', v_day);
end;
$$;

create or replace function public.ai_give_back_slot(p_user uuid, p_day date) returns void
language sql security definer set search_path = ''
as $$
  update public.ai_usage set calls = calls - 1
   where user_id = p_user and day = coalesce(p_day, (now() at time zone 'utc')::date) and calls > 0
$$;
revoke all on function public.ai_give_back_slot(uuid, date) from public, anon, authenticated;
grant execute on function public.ai_give_back_slot(uuid, date) to service_role;
