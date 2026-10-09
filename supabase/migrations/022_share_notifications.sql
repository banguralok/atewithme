-- ============================================================
-- Tell someone when an entry is shared with them.
--
-- Sharing inside the app leaves no trace for the person on the other end:
-- nothing arrives unless they happen to open 8w/me. A text or WhatsApp
-- message can say the same thing, but those get overlooked — so the bell
-- says it too ("👥 Priya shared Tsukemen with you").
--
-- Run this ONCE in the Supabase dashboard (after 021_reactions.sql — they
-- can be pasted into the SQL editor together, in that order). It needs
-- 003's notifications table and nothing else new.
--
-- Design notes:
--  - Written by a trigger on `shares`, not by the browser, for the same
--    reason as reactions (021) and duplicate reports (003): a client must
--    never be able to put words in someone else's inbox.
--  - A share the recipient caused THEMSELVES is not announced to them. Two
--    existing functions create a share row on behalf of the person who
--    ends up holding it — claim_pending_invites() (012, accepting an
--    invite link) and resolve_duplicate_by_removing_mine() (003/016) — and
--    telling someone "X shared this with you" about the page they just
--    asked for would only be noise. Both run as the recipient, so
--    auth.uid() equals shared_with; a normal share is made by the owner.
--  - Taking a share back (unsharing, or the entry being deleted) removes a
--    notification that hasn't been looked at, so the bell never points at
--    something the person can no longer open. Sharing again replaces the
--    old notification instead of stacking a second.
--  - Only entry shares are announced. A `shares` row can also name a trip,
--    but trips aren't shareable yet (the column is reserved).
--  - Follows 017 (search_path pinned) and 019 (a trigger function is
--    executable by no one).
-- ============================================================

create or replace function public.notify_entry_shared()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_food text;
  v_name text;
begin
  if tg_op = 'DELETE' then
    if old.entry_id is not null then
      delete from public.notifications
      where type = 'shared_with_you'
        and user_id = old.shared_with
        and entry_id = old.entry_id
        and other_user_id = old.shared_by
        and status = 'pending';
    end if;
    return old;
  end if;

  if new.entry_id is null then
    return new;
  end if;

  -- Sharing with yourself, or a share the recipient themselves caused.
  if new.shared_with = new.shared_by
     or auth.uid() is not distinct from new.shared_with then
    return new;
  end if;

  select coalesce(nullif(btrim(entries.food), ''), 'a meal')
    into v_food
    from public.entries
   where entries.id = new.entry_id;

  select coalesce(nullif(btrim(profiles.name), ''), 'Someone')
    into v_name
    from public.profiles
   where profiles.id = new.shared_by;

  v_food := coalesce(v_food, 'a meal');
  v_name := coalesce(v_name, 'Someone');

  if char_length(v_food) > 60 then
    v_food := left(v_food, 57) || '…';
  end if;

  delete from public.notifications
  where type = 'shared_with_you'
    and user_id = new.shared_with
    and entry_id = new.entry_id
    and other_user_id = new.shared_by;

  insert into public.notifications (user_id, type, entry_id, other_user_id, message)
  values (
    new.shared_with, 'shared_with_you', new.entry_id, new.shared_by,
    '👥 ' || v_name || ' shared ' || v_food || ' with you'
  );

  return new;
end;
$$;

revoke execute on function public.notify_entry_shared() from public, anon, authenticated;

drop trigger if exists shares_notify on public.shares;
create trigger shares_notify
  after insert or delete on public.shares
  for each row execute function public.notify_entry_shared();
