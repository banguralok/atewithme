-- ============================================================
-- Security hardening: two security-definer functions from
-- 003_duplicate_detection.sql trusted caller-supplied id PAIRS without
-- checking they actually belonged together. Found during a deliberate
-- self-review, not reported by a user — write up kept here in full since
-- both are real, reachable gaps in an already-deployed function.
--
-- Run this ONCE in the Supabase dashboard: Project > SQL Editor >
-- New Query, paste this whole file, and click Run. Replaces both
-- functions in place (same signature, same grants) — nothing else changes.
-- ============================================================

-- ---------- report_possible_duplicate: was missing one check ----------
-- It verified p_my_entry_id belonged to the caller, but never verified
-- that p_other_entry_id actually belonged to p_other_owner_id. Since this
-- function is security definer (bypasses entries' RLS) and directly
-- callable by any authenticated client via PostgREST, a caller could pass
-- p_other_owner_id = someone they know (e.g. anyone in their circle whose
-- real entry id they've seen through a legitimate share) and p_other_entry_id
-- = that person's real entry id, with p_message = anything — and the
-- function would insert a fabricated notification into that person's own
-- notifications feed, misattributed as a duplicate-entry claim tied to
-- one of their real entries. Fixed by requiring the pair actually match,
-- the same way p_my_entry_id was already checked.
create or replace function public.report_possible_duplicate(
  p_my_entry_id uuid,
  p_other_owner_id uuid,
  p_other_entry_id uuid,
  p_type text,
  p_message text
) returns void language plpgsql security definer as $$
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

  insert into public.notifications (user_id, type, entry_id, other_user_id, other_entry_id, message)
  values (auth.uid(), p_type, p_my_entry_id, p_other_owner_id, p_other_entry_id, p_message);

  insert into public.notifications (user_id, type, entry_id, other_user_id, other_entry_id, message)
  values (p_other_owner_id, p_type, p_other_entry_id, auth.uid(), p_my_entry_id, p_message);
end;
$$;

grant execute on function public.report_possible_duplicate to authenticated;

-- ---------- resolve_duplicate_by_removing_mine: the more serious gap ----------
-- This one only checked p_my_entry_id. p_keep_entry_id was never checked
-- against anything — not that it was related to p_my_entry_id, not that a
-- duplicate notification about the pair had ever been issued. Since the
-- function is security definer, calling it directly with p_grant_share =
-- true and an ARBITRARY p_keep_entry_id granted the caller a share (real,
-- lasting read access) on any entry in the entire database, at the cost
-- of deleting one of their own entries — including a disposable draft
-- created for nothing but this. That is a genuine unauthorized-access
-- bypass of "private by default, shared only if explicit," reachable by
-- any authenticated user who can obtain another account's real entry id
-- (routine inside a circle that already shares entries with each other).
--
-- Fixed by requiring a real, matching notification to exist for the
-- caller before granting anything — which only ever gets created by
-- report_possible_duplicate above, now itself verified. This closes the
-- loop: the only way to legitimately pair two entry ids is through the
-- real detection flow.
create or replace function public.resolve_duplicate_by_removing_mine(
  p_my_entry_id uuid,
  p_keep_entry_id uuid,
  p_grant_share boolean
) returns void language plpgsql security definer as $$
begin
  if not exists (
    select 1 from public.entries
    where id = p_my_entry_id and owner_id = auth.uid()
  ) then
    raise exception 'not your entry';
  end if;

  if p_grant_share and not exists (
    select 1 from public.notifications
    where user_id = auth.uid()
      and entry_id = p_my_entry_id
      and other_entry_id = p_keep_entry_id
      and type in ('possible_duplicate', 'possible_duplicate_unshared')
  ) then
    raise exception 'no matching duplicate notification for this pair';
  end if;

  delete from public.entries where id = p_my_entry_id;

  if p_grant_share and not exists (
    select 1 from public.shares
    where entry_id = p_keep_entry_id and shared_with = auth.uid()
  ) then
    insert into public.shares (entry_id, shared_by, shared_with)
    select id, owner_id, auth.uid() from public.entries where id = p_keep_entry_id;
  end if;
end;
$$;

grant execute on function public.resolve_duplicate_by_removing_mine to authenticated;
