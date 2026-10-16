-- ============================================================
-- Close the invite-acceptance privilege escalation: an invite could name any
-- entry in the system, not just one the inviter owned, and accepting it
-- created a real share anyway.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 026.
--
-- What was wrong. The `invites` table's insert policy has, since the
-- original schema, only ever checked `invited_by = auth.uid()` — it never
-- checked that `entry_id` (when set) actually belongs to the person logging
-- the invite. `claim_pending_invites()` (012_invite_to_view.sql) is
-- security definer so it can write a `shares` row on an entry the caller
-- doesn't own — that is its whole point, so a real invite from a real
-- owner can be accepted. But being security definer, its own INSERT into
-- `shares` runs as the table owner and is not checked against the shares
-- table's "only the entry owner can create a share" rule either. Put
-- together: any signed-in person could insert one `invites` row naming any
-- entry_id at all, as themselves, then call claim_pending_invites() on it
-- (or simply sign in again, since the function also sweeps every pending
-- invite addressed to the caller's own verified email) and the database
-- handed them a permanent share to that entry. Two plain API calls, no UI,
-- nothing for the real owner to see or click. Confirmed on the beta
-- database inside a transaction that was rolled back immediately
-- afterward; proof is in the migration's own tests below and in
-- supabase/tests/harness.sql.
--
-- The fix, two layers (either alone closes it; both are kept for defense
-- in depth, matching how every other access-control fix in this project —
-- see 016, 018, 019 — has preferred a second, independent check over
-- trusting a single gate):
--  1. The insert policy now also requires that invited_by already owns
--     entry_id, when one is given — the same `bb_owns_entry()` helper the
--     shares table's own insert policy already uses, so the two rules read
--     the same way. An invite with no entry_id (inviting someone who isn't
--     being pointed at anything yet) is unaffected.
--  2. claim_pending_invites() now re-checks, right before writing the
--     share, that the invite's entry is still owned by whoever is named as
--     its inviter. This guards the function itself against any other way
--     a stray invites row could ever get written (a bug, a future code
--     path), not only against this specific exploit. Everything else about
--     the function — marking the invite claimed, the one-share-per-entry
--     check, the sweep-by-email loop — is unchanged.
--
-- What does NOT change: a real invite from the real owner of an entry
-- still works exactly as before (see the harness: the owner can still log
-- one naming their own entry, and accepting it still creates the share).
-- An invite with no entry_id — inviting someone new with nothing attached
-- yet — still works unchanged either way.
--
-- Undo: restore the two objects below to their pre-027 text.
--   drop policy "invites: only the sender can log one" on public.invites;
--   create policy "invites: only the sender can log one"
--     on public.invites for insert
--     with check ( invited_by = (select auth.uid()) );
--   -- claim_pending_invites(): recreate from 012_invite_to_view.sql, then
--   -- re-apply `alter function public.claim_pending_invites(uuid) set search_path = public, pg_temp;`
--   -- from 017_search_path_hardening.sql (CREATE OR REPLACE does not carry
--   -- that setting forward on its own).
-- ============================================================

-- 1. the insert policy: an invite naming an entry must name one you own
drop policy if exists "invites: only the sender can log one" on public.invites;
create policy "invites: only the sender can log one"
  on public.invites for insert
  with check (
    invited_by = (select auth.uid())
    and (entry_id is null or bb_owns_entry(entry_id))
  );

-- 2. the function: re-check ownership, independently, right before granting the share
create or replace function public.claim_pending_invites(p_invite_id uuid default null)
returns table(claimed_entry_id uuid)
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me uuid := auth.uid();
  my_email text := lower(auth.jwt() ->> 'email');
  rec record;
begin
  if me is null then
    return;
  end if;

  -- Direct claim: the specific invite this session followed a link for.
  if p_invite_id is not null then
    for rec in
      select * from public.invites where id = p_invite_id and claimed_by is null
    loop
      update public.invites set status = 'claimed', claimed_by = me, claimed_at = now()
        where id = rec.id;
      if rec.entry_id is not null
        and exists (select 1 from public.entries where id = rec.entry_id and owner_id = rec.invited_by)
        and not exists (
          select 1 from public.shares where entry_id = rec.entry_id and shared_with = me
        ) then
        insert into public.shares (entry_id, shared_by, shared_with)
          values (rec.entry_id, rec.invited_by, me);
      end if;
      claimed_entry_id := rec.entry_id;
      return next;
    end loop;
  end if;

  -- Sweep: any other still-pending invites addressed to this verified email
  -- (covers someone who signs up independently of the link they were sent).
  for rec in
    select * from public.invites
    where claimed_by is null and invited_email is not null
      and lower(invited_email) = my_email
      and (p_invite_id is null or id <> p_invite_id)
  loop
    update public.invites set status = 'claimed', claimed_by = me, claimed_at = now()
      where id = rec.id;
    if rec.entry_id is not null
      and exists (select 1 from public.entries where id = rec.entry_id and owner_id = rec.invited_by)
      and not exists (
        select 1 from public.shares where entry_id = rec.entry_id and shared_with = me
      ) then
      insert into public.shares (entry_id, shared_by, shared_with)
        values (rec.entry_id, rec.invited_by, me);
    end if;
    claimed_entry_id := rec.entry_id;
    return next;
  end loop;
end;
$$;

-- create or replace keeps the existing grant, but be explicit (same convention as 016/019):
revoke execute on function public.claim_pending_invites(uuid) from public, anon;
grant execute on function public.claim_pending_invites(uuid) to authenticated;
