-- ============================================================
-- One entry (or trip) can be shared with a given person only once.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 024's slot in the sequence
-- (024 is the AI allowance and is independent of this one).
--
-- What stays the same: an owner can share the same entry with MANY different people, and a
-- recipient stays read-only. Un-sharing and sharing again works (the delete removes the row,
-- so the new share is a fresh, valid row).
--
-- What changes: nothing stopped two identical rows for the same entry and the same person (a
-- double tap, or a repeated request after a lost reply). A second identical share is now
-- refused with "duplicate key" (SQLSTATE 23505); the app treats that as "already shared".
--
-- Why a plain unique index and not a clean-up: the migration does NOT delete anything. If
-- duplicates already exist it stops with a clear message and changes nothing, because deleting
-- a share row also removes that person's "shared with you" notification (trigger
-- shares_notify). On 2026-10-11 production had 7 shares and 0 duplicate pairs; the beta stage
-- had the same.
--
-- Functions that insert shares (claim_pending_invites, resolve_duplicate_by_removing_mine) were
-- read: each checks "not already shared with me" first, so none can hit this rule.
--
-- Undo:
--   drop index if exists public.shares_entry_recipient_uniq, public.shares_trip_recipient_uniq;
-- ============================================================

do $$
declare
  v_dupes integer;
begin
  select count(*) into v_dupes from (
    select 1 from public.shares where entry_id is not null group by entry_id, shared_with having count(*) > 1
    union all
    select 1 from public.shares where trip_id  is not null group by trip_id,  shared_with having count(*) > 1
  ) d;
  if v_dupes > 0 then
    raise exception 'shares already holds % duplicate (entry or trip, person) pair(s); resolve them by hand first (deleting a share also removes its notification)', v_dupes;
  end if;
end
$$;

-- Partial indexes: a share row is for an entry or for a trip, and the other column is null.
create unique index if not exists shares_entry_recipient_uniq
  on public.shares (entry_id, shared_with) where entry_id is not null;

create unique index if not exists shares_trip_recipient_uniq
  on public.shares (trip_id, shared_with) where trip_id is not null;
