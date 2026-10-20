-- ============================================================
-- Close the forged-notification route (found 2026-10-20 while testing the speed limits of 035).
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 035.
--
-- What was wrong. Three things combined:
--  1. A signed-in person could write ANY kind of notification for themselves (the insert rule only checked
--     that it was their own row), and could change the kind, the entry ids or the text of their own
--     notifications afterwards (they could update every column).
--  2. resolve_duplicate_by_removing_mine(my_entry, other_entry, true) hands the caller a share of
--     other_entry when the caller's own bell holds a matching "possible duplicate" notice. The notice was
--     the only proof asked for, and it could be forged.
--  3. report_possible_duplicate() let any signed-in person put a notice, of any kind and any text up to 2,000
--     characters, into the bell of anyone whose entry id they knew, with no relationship needed.
--  Proven on the beta stage before this fix: a person with no relationship to a victim, who knew only the id
--  of one of the victim's private entries, forged a notice for themselves, called the function, and could then
--  read the entry. Entry ids are random, so this needed an id to have leaked (a pasted link, a screenshot), but
--  nothing else. It is also a spam and phishing channel: the forged text appeared in another person's bell.
--
-- What this does:
--  1. A person can write only their own reminders (nudge_new_user, nudge_week, nudge_month) and can afterwards
--     change only the status (read / done); the kind, the entry ids and the text are fixed. Reminders are also
--     unique per person, kind and entry, so they cannot be piled up. Every other kind of notice is created
--     only by the database's own functions.
--  2. report_possible_duplicate() now refuses: a kind other than the three the app uses, a message over 500
--     characters (the app's are under 300), the caller as "the other person", and any entry the caller could
--     not already see as a look-alike of one of their own (the same rule as the duplicate view of 033: an
--     accepted share, no block, same place and day). It also counts against the "duplicate_reports" limit of 035.
--  Nothing else changes: the duplicate helper works for the same people as before.
--
-- UNDO:
--   drop index if exists public.notifications_one_nudge;
--   revoke update on public.notifications from authenticated;  grant update on public.notifications to authenticated;
--   drop policy if exists "notifications: user can insert their own" on public.notifications;
--   create policy "notifications: user can insert their own" on public.notifications for insert
--     with check (user_id = (select auth.uid()));
--   -- restore report_possible_duplicate() as in 026
-- ============================================================

drop policy if exists "notifications: user can insert their own" on public.notifications;
create policy "notifications: user can insert their own"
  on public.notifications for insert
  with check (user_id = (select auth.uid()) and type in ('nudge_new_user', 'nudge_week', 'nudge_month'));

revoke update on public.notifications from authenticated;
grant update (status) on public.notifications to authenticated;

create unique index if not exists notifications_one_nudge on public.notifications
  (user_id, type, coalesce(entry_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where type in ('nudge_new_user', 'nudge_week', 'nudge_month');

create or replace function public.report_possible_duplicate(
  p_my_entry_id uuid,
  p_other_owner_id uuid,
  p_other_entry_id uuid,
  p_type text,
  p_message text
) returns void
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $$
begin
  if not exists (
    select 1 from public.entries
    where id = p_my_entry_id and owner_id = auth.uid()
  ) then
    raise exception 'not your entry';
  end if;

  if not exists (
    select 1 from public.entries
    where id = p_other_entry_id and owner_id = p_other_owner_id
  ) then
    raise exception 'other entry/owner mismatch';
  end if;

  if p_type is null or p_type not in ('possible_duplicate', 'possible_duplicate_unshared', 'missing_details') then
    raise exception 'unknown kind of report' using errcode = '22023';
  end if;
  if p_message is null or char_length(p_message) > 500 then
    raise exception 'the message is missing or too long' using errcode = '22001';
  end if;
  if p_other_owner_id = auth.uid() then
    raise exception 'that is your own entry' using errcode = '22023';
  end if;
  -- Only an entry the caller already sees as a look-alike of one of their own (accepted share, no block,
  -- same place and day): the same rule that shows it to them in the first place.
  if not exists (
    select 1 from public.entry_signatures s
    where s.id = p_other_entry_id and s.owner_id = p_other_owner_id
  ) then
    raise exception 'not an entry you can compare' using errcode = '42501';
  end if;
  if not public.bb_rate_take(auth.uid(), 'duplicate_reports', '') then
    raise exception 'rate_limit_reached' using errcode = '54000', detail = 'duplicate_reports',
      hint = 'You are going a little fast. Wait a few minutes and try again.';
  end if;

  -- "on conflict do nothing": a pending notification for this pair already exists (an earlier call,
  -- possibly one whose reply never reached the app), so there is nothing more to say.
  insert into public.notifications (user_id, type, entry_id, other_user_id, other_entry_id, message)
  values (auth.uid(), p_type, p_my_entry_id, p_other_owner_id, p_other_entry_id, p_message)
  on conflict do nothing;

  insert into public.notifications (user_id, type, entry_id, other_user_id, other_entry_id, message)
  values (p_other_owner_id, p_type, p_other_entry_id, auth.uid(), p_my_entry_id, p_message)
  on conflict do nothing;
end;
$$;
