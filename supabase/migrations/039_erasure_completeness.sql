-- ============================================================
-- Erasing an account leaves nothing of the person behind (audit items 2.3, 4.2 follow-up, 4.5, 3.9 part)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 038.
--
-- What was found when account erasure was rehearsed table by table on the beta stage (2026-10-21):
--  1. The invitations a person sent kept the invited phone number or email address after the sender left, and an
--     invitation someone claimed kept THEIR email address after they left. Those are other people's details held
--     for no purpose. The privacy page admitted the first ("kept without a link to you"); the second was never said.
--  2. Notifications other people had received FROM the departing person ("Sam loved your pasta", "Sam wants to
--     share a meal with you") kept the person's name in their text after the person was gone.
--  3. Deleting an entry has never deleted its photo files, so after an account was erased the files of every
--     entry deleted earlier stayed in storage for ever, with the former person's id in their path.
--
-- What this does:
--  1. Both invitation links to a person (invited_by, claimed_by) now cascade: the invitation record goes when
--     either side's account goes. Nothing else points at an invitation.
--  2. A trigger on the person's profile removes the notifications that were about them, from everyone else's
--     inbox. One kind stays on purpose: "this entry is now fully yours" (entry_transferred), which carries no
--     name and is the only record the new owner has of why an entry changed hands.
--  3. public.orphan_photo_paths(): the stored files no entry points to (the entry was deleted, or its owner was
--     erased) that have been unclaimed for at least the given time. Only the daily deletion sweep (service role)
--     can call it; it asks Storage to remove them, which also removes the bytes. Refuses (and says so) when the
--     list looks wrong rather than real: more than 100 files and more than a quarter of all photo files, or no
--     entries at all while files exist. That is a circuit breaker against a broken or restored database
--     turning a clean-up into a mass deletion.
--
-- Not changed: shared entries still survive their owner (they are handed to the first person who accepted);
-- reports keep their text, no longer linked to anyone (the privacy page says so).
--
-- UNDO (any part on its own):
--   drop function if exists public.orphan_photo_paths(interval, integer, boolean);
--   drop trigger if exists a_forget_departing_person on public.profiles;
--   drop function if exists public.forget_departing_person();
--   alter table public.invites drop constraint invites_invited_by_fkey,
--     add constraint invites_invited_by_fkey foreign key (invited_by) references public.profiles (id) on delete set null;
--   alter table public.invites drop constraint invites_claimed_by_fkey,
--     add constraint invites_claimed_by_fkey foreign key (claimed_by) references public.profiles (id) on delete set null;
-- ============================================================

-- ---------- 1. an invitation goes with either person ----------
alter table public.invites drop constraint if exists invites_invited_by_fkey;
alter table public.invites add constraint invites_invited_by_fkey
  foreign key (invited_by) references public.profiles (id) on delete cascade;

alter table public.invites drop constraint if exists invites_claimed_by_fkey;
alter table public.invites add constraint invites_claimed_by_fkey
  foreign key (claimed_by) references public.profiles (id) on delete cascade;

-- ---------- 2. a departing person's name leaves other people's inboxes ----------
create or replace function public.forget_departing_person() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.notifications
   where other_user_id = old.id
     and type <> 'entry_transferred';
  return old;
end
$$;
revoke all on function public.forget_departing_person() from public, anon, authenticated;

drop trigger if exists a_forget_departing_person on public.profiles;
create trigger a_forget_departing_person before delete on public.profiles
  for each row execute function public.forget_departing_person();

-- ---------- 3. stored files that no entry points to ----------
-- A photo path is <person id>/<entry id>/<file>. A file is unclaimed when the entry id in its path no longer
-- exists. Paths of any other shape are never listed (not ours to judge).
create or replace function public.orphan_photo_paths(p_older_than interval default interval '3 days',
                                                     p_limit integer default 200,
                                                     p_force boolean default false)
returns table (path text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_total   bigint;
  v_orphans bigint;
  v_entries bigint;
  v_age     interval := greatest(coalesce(p_older_than, interval '3 days'), interval '1 hour');
  v_limit   integer  := greatest(1, least(coalesce(p_limit, 200), 1000));
begin
  select count(*) into v_total from storage.objects where bucket_id = 'photos';

  select count(*) into v_orphans
    from storage.objects o
   where o.bucket_id = 'photos'
     and o.created_at < now() - v_age
     and (storage.foldername(o.name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and not exists (select 1 from public.entries e
                      where e.id = case when (storage.foldername(o.name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                        then ((storage.foldername(o.name))[2])::uuid end);

  if not coalesce(p_force, false) and v_orphans > 0 then
    select count(*) into v_entries from public.entries;
    if v_entries = 0 then
      raise exception 'too_many_unclaimed_files: there are no entries at all but % photo files exist; nothing was listed', v_total
        using errcode = 'P0001';
    end if;
    if v_orphans > greatest(100, v_total / 4) then
      raise exception 'too_many_unclaimed_files: % of % photo files look unclaimed; nothing was listed. Look at them before forcing.', v_orphans, v_total
        using errcode = 'P0001';
    end if;
  end if;

  return query
    select o.name::text
      from storage.objects o
     where o.bucket_id = 'photos'
       and o.created_at < now() - v_age
       and (storage.foldername(o.name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and not exists (select 1 from public.entries e
                        where e.id = case when (storage.foldername(o.name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                          then ((storage.foldername(o.name))[2])::uuid end)
     order by o.created_at, o.name
     limit v_limit;
end
$$;
revoke all on function public.orphan_photo_paths(interval, integer, boolean) from public, anon, authenticated;
grant execute on function public.orphan_photo_paths(interval, integer, boolean) to service_role;
