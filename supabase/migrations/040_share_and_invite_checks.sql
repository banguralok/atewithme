-- ============================================================
-- Two sharing checks the database did not make for itself (audit items 17.1 and 7.8)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 039.
--
-- 1. A new share to a paused account (17.1). Migration 018 meant to refuse a NEW share to someone who has paused
--    their account or stopped receiving shares. The check lived in the policy on public.shares, which can only see
--    the recipient's profile if row security lets the sender read it, and it does not; so it never refused anyone.
--    The share picker hides paused people, which covered the ordinary case, but a share attempted by id went through
--    as an offer. The check now sits in the recipient guard that already runs before every share a person makes for
--    themselves (a function with the rights to see the profile). It refuses with error 42501, "recipient_unavailable".
--    It checks only a person sharing their OWN entry: the invitation claim (which creates its own offer for the
--    person who followed the link) and the system's own steps are not affected.
--    Not changed, by decision: shares that already exist survive a pause or deletion (CLAUDE.md, 2026-10-10).
--
-- 2. An invitation link works for the invited email address only (7.8). An invitation sent to an email address was
--    claimable, through its link, by whoever opened it first while signed in, so a forwarded link handed the offer
--    to a stranger. Now, when the invitation names an email address, the link works only for an account whose
--    CONFIRMED email is that address (compared without regard to case or stray spaces); anyone else is told
--    'other_email' and nothing is created, and the invitation stays open for the right person. An invitation sent to
--    a phone number has no address to check, so its link still works for whoever follows it (a text message is how
--    it travels). The right person is unaffected: a link followed by them, or the sweep that runs when they open the
--    app, claims it exactly as before.
--    The new answer reaches the app through the existing rows the function returns; the sign-in page turns it into
--    a short notice ("That invitation was sent to a different email address ...").
--
-- UNDO:
--   re-run the bodies of public.shares_recipient_guard() and public.claim_pending_invites(uuid) from
--   migrations 034/035 and 037 (the previous definitions).
-- ============================================================

-- ---------- 1. refuse a new share to a paused recipient ----------
create or replace function public.shares_recipient_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is distinct from new.shared_by or new.shared_with = new.shared_by then
    return new;
  end if;

  if exists (select 1 from public.profiles p
              where p.id = new.shared_with and (p.account_paused or p.sharing_paused)) then
    raise exception 'recipient_unavailable' using errcode = '42501',
      hint = 'That person is not taking new shares right now.';
  end if;

  begin
    if public.bb_rate_take(new.shared_by, 'offers_per_person', new.shared_with::text) then
      return new;
    end if;
    raise exception 'rate_limit_reached' using errcode = '54000', detail = 'offers_per_person',
      hint = 'You are sending a lot to one person. Wait a little and try again.';
  exception when sqlstate '54000' then raise;
            when others then return new;
  end;
end
$$;

-- ---------- 2. an email invitation's link works for that email only ----------
create or replace function public.claim_pending_invites(p_invite_id uuid default null)
returns table (claimed_entry_id uuid, share_status text)
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
declare
  me uuid := auth.uid();
  my_email text;
  rec record;
  v_status text;
begin
  if me is null then
    return;
  end if;

  -- The address on the account counts only once it is confirmed.
  select lower(btrim(u.email)) into my_email from auth.users u where u.id = me and u.email_confirmed_at is not null;

  -- A link followed after its invitation expired: say so, and create nothing.
  if p_invite_id is not null and exists (
       select 1 from public.invites i
        where i.id = p_invite_id and i.claimed_by is null
          and not public.bb_waiting_alive('invite_expiry', i.created_at)) then
    claimed_entry_id := null;
    share_status := 'expired';
    return next;
  end if;

  -- A link for an invitation sent to an email address, followed by anyone else: say so, and create nothing.
  if p_invite_id is not null and exists (
       select 1 from public.invites i
        where i.id = p_invite_id and i.claimed_by is null
          and public.bb_waiting_alive('invite_expiry', i.created_at)
          and i.invited_email is not null
          and (my_email is null or lower(btrim(i.invited_email)) <> my_email)) then
    claimed_entry_id := null;
    share_status := 'other_email';
    return next;
  end if;

  -- The invite this session followed a link for (an email invitation only for its own address), then any other
  -- still-open invites addressed to the confirmed email of this account; an expired invitation is neither.
  for rec in
    select i.* from public.invites i
     where i.claimed_by is null
       and public.bb_waiting_alive('invite_expiry', i.created_at)
       and ((i.id = p_invite_id
             and (i.invited_email is null or (my_email is not null and lower(btrim(i.invited_email)) = my_email)))
            or (my_email is not null and i.invited_email is not null and lower(btrim(i.invited_email)) = my_email))
     order by (i.id = p_invite_id) desc nulls last, i.created_at
  loop
    update public.invites set status = 'claimed', claimed_by = me, claimed_at = now() where id = rec.id;
    v_status := null;
    if rec.entry_id is not null
       and rec.invited_by <> me
       and exists (select 1 from public.entries where id = rec.entry_id and owner_id = rec.invited_by)
       and not exists (select 1 from public.blocks b
                        where (b.blocker_id = me and b.blocked_id = rec.invited_by)
                           or (b.blocker_id = rec.invited_by and b.blocked_id = me)) then
      if not exists (select 1 from public.shares where entry_id = rec.entry_id and shared_with = me) then
        perform set_config('bb.offer', '1', true);
        insert into public.shares (entry_id, shared_by, shared_with) values (rec.entry_id, rec.invited_by, me);
        perform set_config('bb.offer', '0', true);
      end if;
      select s.status into v_status from public.shares s where s.entry_id = rec.entry_id and s.shared_with = me;
    end if;
    claimed_entry_id := rec.entry_id;
    share_status := v_status;
    return next;
  end loop;
end;
$$;
