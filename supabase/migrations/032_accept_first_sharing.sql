-- ============================================================
-- Accept-first sharing: a first share from someone you have not said yes to is an offer you
-- accept or decline, not something that simply appears.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 031.
--
-- What was wrong. Even with hide, mute, block and report (031), an unwanted share still arrived: the
-- entry was readable at once and the person had to deal with it after the fact. And a share, by
-- itself, exposed more than the shared entry: the duplicate-detection view entry_signatures
-- showed the PLACES, DATES AND COORDINATES OF ALL of a person's entries to anyone who had shared
-- anything with them (and, the other way round, to a sender about their recipient), with no
-- acceptance needed. A stranger could share one meal and learn where and when someone eats.
--
-- What this adds (decided 2026-10-17, "Option A on top of B"):
--  1. shares.status: 'pending' (an offer), 'accepted', or 'declined'. Only an accepted share lets
--     anyone read anything. A pending offer gives the recipient no access to the entry, its photos,
--     or any signature of the sender's entries until they say yes.
--  2. sender_trust: the senders a person has chosen to "always accept". A share from a trusted
--     sender arrives accepted; from anyone else it arrives pending. Everyone who already shares
--     with someone today is trusted by that someone (so nothing changes for existing relationships);
--     every existing share stays accepted.
--  3. accept_share(entry, always): accept this one, or accept and always accept this sender (which
--     also accepts any other offers waiting from them). decline_share(entry, block): decline an
--     offer (silently; the sender can never push it back), optionally blocking the sender. The same
--     decline is what "Hide this" now does to a share that was already accepted.
--  4. The offer notification names the sender and nothing else (a dish title can be the unwelcome
--     part), type 'share_request'. Accepting or declining clears it.
--  5. A block or a mute now also stops trusting that sender (unmuting returns to "ask each time"), and
--     unmuting brings any offers that arrived while muted to the person's notice.
--  6. entry_signatures (duplicate detection) and the photo-storage read rule only count ACCEPTED
--     shares, and never across a block or a mute in either direction.
--
-- Nobody can accept their own offer by writing to the table: the shares table has no update rule for
-- the app, so accepting goes through accept_share(), which only touches the caller's own pending offers.
--
-- UNDO: restore the entries, storage and view rules to their 031 / 018 / earlier text; then
--   drop trigger if exists shares_set_status on public.shares; drop function if exists public.shares_set_status();
--   drop trigger if exists blocks_after_delete on public.blocks; drop function if exists public.blocks_after_delete();
--   drop function if exists public.accept_share(uuid, boolean), public.decline_share(uuid, boolean);
--   drop table if exists public.sender_trust;  alter table public.shares drop column status;
--   (and re-create notify_entry_shared() and block_user() as in 031, and drop 'share_request' from notifications_type_chk)
-- ============================================================

-- ---------- the status of a share ----------
alter table public.shares
  add column if not exists status text not null default 'accepted'
  check (status in ('pending', 'accepted', 'declined'));

-- ---------- senders a person always accepts ----------
create table if not exists public.sender_trust (
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  sender_id    uuid not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (recipient_id, sender_id),
  check (recipient_id <> sender_id)
);
alter table public.sender_trust enable row level security;
revoke all on public.sender_trust from anon, authenticated;
grant select, delete on public.sender_trust to authenticated;
drop policy if exists "sender_trust: you see your own list" on public.sender_trust;
create policy "sender_trust: you see your own list" on public.sender_trust for select using (recipient_id = (select auth.uid()));
drop policy if exists "sender_trust: you can stop trusting someone" on public.sender_trust;
create policy "sender_trust: you can stop trusting someone" on public.sender_trust for delete using (recipient_id = (select auth.uid()));
-- No insert policy: trust is only ever given by accept_share(entry, true).

-- Everyone who already receives shares from someone keeps receiving them without a prompt.
insert into public.sender_trust (recipient_id, sender_id)
select distinct s.shared_with, s.shared_by from public.shares s where s.shared_with <> s.shared_by
on conflict do nothing;

-- ---------- a new share arrives pending unless the recipient trusts the sender ----------
create or replace function public.shares_set_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not distinct from new.shared_by and new.shared_with <> new.shared_by then
    -- The sender is acting for themselves: an offer, unless this recipient said "always".
    new.status := case when exists (select 1 from public.sender_trust t
                                     where t.recipient_id = new.shared_with and t.sender_id = new.shared_by)
                       then 'accepted' else 'pending' end;
  else
    -- Made on the recipient's behalf (accepting an invite, resolving a duplicate), or by the database
    -- owner (seed data, the account-deletion transfer): the recipient asked for it, so it stands.
    new.status := 'accepted';
  end if;
  return new;
end
$$;
revoke execute on function public.shares_set_status() from public, anon, authenticated;
drop trigger if exists shares_set_status on public.shares;
create trigger shares_set_status before insert on public.shares
  for each row execute function public.shares_set_status();

-- ---------- everything that read a share as permission now needs an ACCEPTED one ----------
drop policy if exists "entries: readable if shared with you" on public.entries;
create policy "entries: readable if shared with you" on public.entries for select
  using (
    id = any (array(select s.entry_id from public.shares s
                     where s.shared_with = (select auth.uid()) and s.status = 'accepted'))
    and not exists (select 1 from public.profiles p where p.id = entries.owner_id and p.account_paused)
    and not exists (select 1 from public.blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = entries.owner_id)
  );

drop policy if exists "photos: readable if the entry is shared with you" on storage.objects;
create policy "photos: readable if the entry is shared with you" on storage.objects for select
  using (
    bucket_id = 'photos'
    and exists (select 1 from public.shares s
                 where s.entry_id = ((storage.foldername(objects.name))[2])::uuid
                   and s.shared_with = auth.uid()
                   and s.status = 'accepted')
    and not exists (select 1 from public.blocks b
                     where b.blocker_id = auth.uid()
                       and b.blocked_id::text = (storage.foldername(objects.name))[1])
  );

-- Duplicate detection sees a person's places, dates and coordinates only across an ACCEPTED share, and not
-- across a block or a mute in either direction.
create or replace view public.entry_signatures as
  select e.id, e.owner_id, e.place_name, e.ate_on, e.coords, e.created_at
    from public.entries e
   where e.status = 'complete'
     and (e.owner_id = auth.uid()
          or (not exists (select 1 from public.profiles p where p.id = e.owner_id and p.account_paused)
              and exists (select 1 from public.shares s
                           where s.status = 'accepted'
                             and ((s.shared_by = e.owner_id and s.shared_with = auth.uid())
                               or (s.shared_by = auth.uid() and s.shared_with = e.owner_id)))
              and not exists (select 1 from public.blocks b
                               where (b.blocker_id = e.owner_id and b.blocked_id = auth.uid())
                                  or (b.blocker_id = auth.uid() and b.blocked_id = e.owner_id))));

-- ---------- notifications ----------
alter table public.notifications drop constraint if exists notifications_type_chk;
alter table public.notifications
  add constraint notifications_type_chk check (type in ('nudge_new_user', 'nudge_week', 'nudge_month', 'missing_details',
    'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred', 'share_request'));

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
    -- Accepting or declining settles the offer: it leaves the bell. Declining also clears an unread
    -- "shared with you". (Nothing new is announced after an accept: the recipient has just acted.)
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

  -- Sharing with yourself, or a share the recipient themselves caused.
  if new.shared_with = new.shared_by
     or auth.uid() is not distinct from new.shared_with then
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
drop trigger if exists shares_notify on public.shares;
create trigger shares_notify
  after insert or delete or update of status on public.shares
  for each row execute function public.notify_entry_shared();

-- ---------- accept and decline ----------
create or replace function public.accept_share(p_entry uuid, p_always boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sender uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.shares set status = 'accepted'
   where entry_id = p_entry and shared_with = (select auth.uid()) and status = 'pending'
  returning shared_by into v_sender;
  if v_sender is null then
    raise exception 'no pending offer' using errcode = 'P0002';
  end if;
  if p_always then
    insert into public.sender_trust (recipient_id, sender_id)
    values ((select auth.uid()), v_sender)
    on conflict do nothing;
    -- Everything else this person has offered and is still waiting comes in with it.
    update public.shares set status = 'accepted'
     where shared_with = (select auth.uid()) and shared_by = v_sender and status = 'pending';
  end if;
end
$$;
revoke all on function public.accept_share(uuid, boolean) from public, anon;
grant execute on function public.accept_share(uuid, boolean) to authenticated;

-- Decline an offer, or hide a share you had accepted. Silent: the sender sees nothing change, and a declined
-- share cannot be pushed back (it stays on record, so sharing the same entry again does nothing).
create or replace function public.decline_share(p_entry uuid, p_block boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sender uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select shared_by into v_sender from public.shares
   where entry_id = p_entry and shared_with = (select auth.uid());
  if v_sender is null then
    raise exception 'no such share' using errcode = 'P0002';
  end if;
  if p_block then
    perform public.block_user(v_sender, 'block');
  else
    update public.shares set status = 'declined'
     where entry_id = p_entry and shared_with = (select auth.uid());
  end if;
end
$$;
revoke all on function public.decline_share(uuid, boolean) from public, anon;
grant execute on function public.decline_share(uuid, boolean) to authenticated;

-- ---------- a block or a mute also ends "always accept" ----------
create or replace function public.block_user(p_user uuid, p_kind text default 'block') returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_user is null or p_user = (select auth.uid()) then
    raise exception 'cannot block or mute yourself' using errcode = '22023';
  end if;
  if p_kind not in ('block', 'mute') then
    raise exception 'unknown kind' using errcode = '22023';
  end if;
  insert into public.blocks (blocker_id, blocked_id, kind)
  values ((select auth.uid()), p_user, p_kind)
  on conflict (blocker_id, blocked_id) do update set kind = excluded.kind, created_at = now();
  delete from public.sender_trust where recipient_id = (select auth.uid()) and sender_id = p_user;
  if p_kind = 'block' then
    -- No more shares either way, offers included. (Deleting a share also removes its notification.)
    delete from public.shares
     where (shared_by = p_user and shared_with = (select auth.uid()))
        or (shared_by = (select auth.uid()) and shared_with = p_user);
    -- And no more reactions either way.
    delete from public.reactions r
     where (r.user_id = p_user and r.entry_id in (select e.id from public.entries e where e.owner_id = (select auth.uid())))
        or (r.user_id = (select auth.uid()) and r.entry_id in (select e.id from public.entries e where e.owner_id = p_user));
  end if;
end
$$;
revoke all on function public.block_user(uuid, text) from public, anon;
grant execute on function public.block_user(uuid, text) to authenticated;

-- Unmuting (or unblocking) brings offers that arrived while that person was muted to the recipient's notice.
create or replace function public.blocks_after_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.notifications (user_id, type, entry_id, other_user_id, message)
  select s.shared_with, 'share_request', s.entry_id, s.shared_by,
         '👥 ' || coalesce(nullif(btrim(p.name), ''), 'Someone') || ' wants to share a meal with you'
    from public.shares s
    join public.profiles p on p.id = s.shared_by
   where s.shared_by = old.blocked_id and s.shared_with = old.blocker_id
     and s.status = 'pending' and s.entry_id is not null
     and not exists (select 1 from public.notifications n
                      where n.type = 'share_request' and n.user_id = s.shared_with
                        and n.entry_id = s.entry_id and n.other_user_id = s.shared_by);
  return old;
end
$$;
revoke execute on function public.blocks_after_delete() from public, anon, authenticated;
drop trigger if exists blocks_after_delete on public.blocks;
create trigger blocks_after_delete after delete on public.blocks
  for each row execute function public.blocks_after_delete();
