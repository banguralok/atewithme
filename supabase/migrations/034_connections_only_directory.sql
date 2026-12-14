-- ============================================================
-- Connections only: nobody can list the people of 8w/me, and a new person is reached by a request.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 033.
--
-- What was wrong. Every signed-in account could read the name, avatar and id of EVERY other account
-- (the people directory). With open sign-up that is a free list of the app's users for anyone who
-- creates an account, usable for spam, harassment and phishing. The share picker only showed 20
-- matches at a time, but that limit was in the app, not in the database: a direct request returned
-- everyone.
--
-- What this does (decided 2026-10-17, "connections only"):
--  1. The directory shows a person only to themselves and to their CONNECTIONS: people they have an
--     accepted share with (either direction), the sender of an offer waiting for them, people they have
--     blocked or muted (so they can undo it), and people they always accept. Anyone else is simply
--     absent, and never counts as "not found": there is nothing to search. A person who blocked you
--     stays hidden from you, as before. The rule is one function, bb_can_see_person().
--  2. A new person is reached by an invitation, not by a search. The invite (phone or email, picked from
--     the phone's contacts or typed) is the request to connect. When the invited person follows the
--     link, or later signs in with that email, claim_pending_invites() no longer grants access: it
--     creates an OFFER (a pending share) that arrives in their bell with Accept, Always accept,
--     Decline and Decline-and-block, exactly like any other share. Someone who already trusts the sender
--     gets it accepted. A blocked or muted pair gets nothing. The function now also says whether the
--     share is accepted or waiting, so the app sends the person to the right page.
--  3. A person's sign-in email counts for the "addressed to your email" sweep only once it has been
--     confirmed (auth.users.email_confirmed_at), so an unconfirmed look-alike account cannot collect
--     invitations meant for someone else.
--  4. A limit on invitations like the one on shares: at most 20 different people a day (5 in an
--     account's first day), counted row by row so one bulk insert cannot slip past it.
--
-- Not changed: place_reputation / bb_recommend_places (anonymous totals for a place with 3 or more
-- households, no people), and who can read entries, photos and signatures (032, 033).
--
-- UNDO: restore the profile_directory rule to
--   using ((select auth.role()) = 'authenticated' and not public.bb_is_blocked_by(id)),
-- then   drop trigger if exists invites_throttle on public.invites; drop function if exists public.invites_throttle();
-- recreate claim_pending_invites(), shares_set_status() and notify_entry_shared() as in 027 / 032,
-- and   drop function if exists public.bb_can_see_person(uuid);
-- ============================================================

-- ---------- who may see whom ----------
create or replace function public.bb_can_see_person(p_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_id is not null
     and (select auth.uid()) is not null
     and not public.bb_is_blocked_by(p_id)
     and (
       p_id = (select auth.uid())
       -- an accepted share, either direction
       or exists (select 1 from public.shares s
                   where s.status = 'accepted'
                     and ((s.shared_by = p_id and s.shared_with = (select auth.uid()))
                       or (s.shared_by = (select auth.uid()) and s.shared_with = p_id)))
       -- someone who has offered me something and is waiting for my answer
       or exists (select 1 from public.shares s
                   where s.status = 'pending' and s.shared_by = p_id and s.shared_with = (select auth.uid()))
       -- people I blocked or muted (the list I can undo) and people I always accept
       or exists (select 1 from public.blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = p_id)
       or exists (select 1 from public.sender_trust t where t.recipient_id = (select auth.uid()) and t.sender_id = p_id)
     )
$$;
revoke all on function public.bb_can_see_person(uuid) from public, anon;
grant execute on function public.bb_can_see_person(uuid) to authenticated;

drop policy if exists "profile_directory: any signed-in user can read" on public.profile_directory;
drop policy if exists "profile_directory: you and your connections" on public.profile_directory;
create policy "profile_directory: you and your connections" on public.profile_directory for select
  using ((select auth.role()) = 'authenticated' and public.bb_can_see_person(id));

-- ---------- an invitation is an offer ----------
-- A share written while claiming an invitation is flagged for this transaction only (bb.offer), so the
-- status rule can tell it from a share the recipient asked for themselves.
create or replace function public.shares_set_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('bb.offer', true) = '1' then
    -- Following an invitation is not yet saying yes: it is an offer, unless this recipient already trusts the sender.
    new.status := case when exists (select 1 from public.sender_trust t
                                     where t.recipient_id = new.shared_with and t.sender_id = new.shared_by)
                       then 'accepted' else 'pending' end;
  elsif auth.uid() is not distinct from new.shared_by and new.shared_with <> new.shared_by then
    -- The sender is acting for themselves: an offer, unless this recipient said "always".
    new.status := case when exists (select 1 from public.sender_trust t
                                     where t.recipient_id = new.shared_with and t.sender_id = new.shared_by)
                       then 'accepted' else 'pending' end;
  else
    -- Made on the recipient's behalf (resolving a duplicate), or by the database owner (seed data, the
    -- account-deletion transfer): the recipient asked for it, so it stands.
    new.status := 'accepted';
  end if;
  return new;
end
$$;
revoke execute on function public.shares_set_status() from public, anon, authenticated;

-- An offer is always announced, even when the recipient's own action created it (following an
-- invitation): the card in the bell is how they accept or decline.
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
      where type in ('shared_with_you', 'share_request')
        and user_id = old.shared_with
        and entry_id = old.entry_id
        and other_user_id = old.shared_by
        and (status = 'pending' or type = 'share_request');
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if old.status is distinct from new.status and new.entry_id is not null then
      delete from public.notifications
      where user_id = new.shared_with
        and entry_id = new.entry_id
        and other_user_id = new.shared_by
        and (type = 'share_request' or (type = 'shared_with_you' and new.status = 'declined' and status = 'pending'));
    end if;
    return new;
  end if;

  if new.entry_id is null then
    return new;
  end if;

  -- Sharing with yourself, or an accepted share the recipient themselves caused.
  if new.shared_with = new.shared_by
     or (auth.uid() is not distinct from new.shared_with and new.status <> 'pending') then
    return new;
  end if;

  -- The recipient muted (or blocked) the sharer: stay silent.
  if exists (select 1 from public.blocks b where b.blocker_id = new.shared_with and b.blocked_id = new.shared_by) then
    return new;
  end if;

  select coalesce(nullif(btrim(profiles.name), ''), 'Someone')
    into v_name
    from public.profiles
   where profiles.id = new.shared_by;
  v_name := coalesce(v_name, 'Someone');

  delete from public.notifications
  where type in ('shared_with_you', 'share_request')
    and user_id = new.shared_with
    and entry_id = new.entry_id
    and other_user_id = new.shared_by;

  if new.status = 'pending' then
    -- An offer names the sender and nothing about the entry: its title could be the unwelcome part.
    insert into public.notifications (user_id, type, entry_id, other_user_id, message)
    values (new.shared_with, 'share_request', new.entry_id, new.shared_by,
            '👥 ' || v_name || ' wants to share a meal with you');
  else
    select coalesce(nullif(btrim(entries.food), ''), 'a meal')
      into v_food
      from public.entries
     where entries.id = new.entry_id;
    v_food := coalesce(v_food, 'a meal');
    if char_length(v_food) > 60 then
      v_food := left(v_food, 57) || '…';
    end if;
    insert into public.notifications (user_id, type, entry_id, other_user_id, message)
    values (new.shared_with, 'shared_with_you', new.entry_id, new.shared_by,
            '👥 ' || v_name || ' shared ' || v_food || ' with you');
  end if;

  return new;
end;
$$;
revoke execute on function public.notify_entry_shared() from public, anon, authenticated;

-- ---------- claiming an invitation ----------
-- The return type gains the status of the share, so this has to be dropped and recreated.
drop function if exists public.claim_pending_invites(uuid);
create function public.claim_pending_invites(p_invite_id uuid default null)
returns table(claimed_entry_id uuid, share_status text)
language plpgsql security definer
set search_path = public, pg_temp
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

  -- The address on the account counts for the sweep only once it is confirmed.
  select lower(u.email) into my_email from auth.users u where u.id = me and u.email_confirmed_at is not null;

  -- The invite this session followed a link for, then any other still-open invites addressed to the
  -- confirmed email of this account.
  for rec in
    select i.* from public.invites i
     where i.claimed_by is null
       and (i.id = p_invite_id
            or (my_email is not null and i.invited_email is not null and lower(i.invited_email) = my_email))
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
revoke execute on function public.claim_pending_invites(uuid) from public, anon;
grant execute on function public.claim_pending_invites(uuid) to authenticated;

-- ---------- a daily limit on invitations ----------
create or replace function public.invites_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_target text;
  v_limit int;
  v_recent int;
begin
  -- Only when the inviter is acting for themselves.
  if auth.uid() is distinct from new.invited_by then
    return new;
  end if;
  v_target := lower(coalesce(new.invited_email, new.invited_phone));
  -- Another entry for someone already invited today does not count as a new person.
  if exists (select 1 from public.invites i
              where i.invited_by = new.invited_by
                and lower(coalesce(i.invited_email, i.invited_phone)) = v_target
                and i.created_at > now() - interval '24 hours') then
    return new;
  end if;
  v_limit := case when coalesce((select p.created_at > now() - interval '24 hours'
                                   from public.profiles p where p.id = new.invited_by), false) then 5 else 20 end;
  select count(distinct lower(coalesce(i.invited_email, i.invited_phone))) into v_recent
    from public.invites i
   where i.invited_by = new.invited_by and i.created_at > now() - interval '24 hours';
  if v_recent >= v_limit then
    raise exception 'invite_limit_reached' using errcode = '54000',
      hint = 'At most 20 new people a day (5 for a brand-new account).';
  end if;
  return new;
end
$$;
revoke execute on function public.invites_throttle() from public, anon, authenticated;
drop trigger if exists invites_throttle on public.invites;
create trigger invites_throttle before insert on public.invites
  for each row execute function public.invites_throttle();
