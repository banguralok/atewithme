-- ============================================================
-- Reporting a possible duplicate twice no longer creates the notifications twice.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 025.
--
-- report_possible_duplicate() inserts two notifications (one for the person reporting, one for the
-- other owner). Calling it again for the same pair inserted two more. That matters now that the app
-- repeats a write whose reply was lost: the first call may already have gone through.
--
-- What changes: while a notification for the same (person, kind, entry, other entry) is still
-- pending, a second one is not created. The database enforces it (a unique partial index), so two
-- calls at the same instant cannot both insert, and the function simply skips the duplicate.
--
-- What stays the same: the same checks (the caller must own their entry; the other entry must
-- belong to the stated owner), the same kinds of notification, the same two rows for a first report.
-- Once a notification is dismissed or actioned it is no longer pending, so a later report of the
-- same pair can create a fresh one, exactly as before.
--
-- Not touched: resolve_duplicate_by_removing_mine() deletes the caller's entry, so it cannot be
-- repeated safely and stays unrepeated in the app.
--
-- The migration does NOT delete anything: if pending duplicates already exist it stops with a
-- message and changes nothing. On 2026-10-11 production and the beta stage both had none.
--
-- Undo:
--   drop index if exists public.notifications_pending_pair_uniq;
--   -- and restore the function from migration 016 (the same body without "on conflict do nothing").
-- ============================================================

do $$
declare
  v_dupes integer;
begin
  select count(*) into v_dupes from (
    select 1 from public.notifications
     where status = 'pending'
       and type in ('possible_duplicate', 'possible_duplicate_unshared', 'missing_details')
       and entry_id is not null and other_entry_id is not null
     group by user_id, type, entry_id, other_entry_id
    having count(*) > 1
  ) d;
  if v_dupes > 0 then
    raise exception 'notifications already holds % pending duplicate group(s); resolve them by hand first', v_dupes;
  end if;
end
$$;

create unique index if not exists notifications_pending_pair_uniq
  on public.notifications (user_id, type, entry_id, other_entry_id)
  where status = 'pending'
    and type in ('possible_duplicate', 'possible_duplicate_unshared', 'missing_details')
    and entry_id is not null and other_entry_id is not null;

create or replace function public.report_possible_duplicate(
  p_my_entry_id uuid,
  p_other_owner_id uuid,
  p_other_entry_id uuid,
  p_type text,
  p_message text
) returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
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
