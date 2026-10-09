-- ============================================================
-- Reactions: a one-tap "I loved this" on an entry someone shared with you,
-- and a notification to the person who made it ("Priya loved your Pasta").
-- Also an admin report on how often people actually use Share.
--
-- Run this ONCE in the Supabase dashboard: Project > SQL Editor >
-- New Query, paste this whole file, and click Run. Additive to everything
-- before it (it needs 003's notifications table, 018's account_paused
-- column and 006's bb_is_admin()).
--
-- Design notes:
--  - Who can SEE a reaction: the person who gave it, and the owner of the
--    entry — nobody else. Deliberately NOT the other people the entry was
--    shared with: seeing "Ayaan loved this" would tell you the entry also
--    went to Ayaan, and who else received something is the owner's to
--    reveal, not ours. Whether an owner's entry is visible to a would-be
--    reactor at all is decided by `entries`' own row-level security (the
--    insert check below asks `entries`), so a revoked share or a paused
--    account (migration 018) stops new reactions with no second copy of
--    the sharing rules here to drift out of date.
--  - Who can MAKE one: a signed-in, un-paused person, as themselves, on an
--    entry they can see and did not write. One reaction per person per
--    entry; tapping a different one changes it, tapping the same one again
--    takes it back. Only `kind` can be changed after the fact.
--  - The notification is written by a trigger, not by the browser, for the
--    same reason migration 003 writes notifications through functions: a
--    client must never be able to put words in someone else's inbox.
--    Changing your mind replaces the notification instead of stacking a
--    second one, and taking a reaction back removes a notification that
--    hasn't been looked at.
--  - Follows 017 (search_path pinned on every function) and 019 (nobody
--    signed-out gets anything; a trigger function is executable by no one).
-- ============================================================

-- ---------- the table ----------
create table public.reactions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('love', 'yum', 'want')),
  created_at timestamptz not null default now(),
  constraint reactions_one_per_person unique (entry_id, user_id)
);

create index reactions_entry_idx on public.reactions (entry_id);

alter table public.reactions enable row level security;

revoke all on public.reactions from anon, public;
revoke update on public.reactions from authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant update (kind) on public.reactions to authenticated;

create policy "reactions: yours, and everyone's on your own entries"
  on public.reactions for select
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.entries
      where entries.id = reactions.entry_id and entries.owner_id = auth.uid()
    )
  );

create policy "reactions: react to an entry you can see but did not write"
  on public.reactions for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.entries
      where entries.id = reactions.entry_id and entries.owner_id <> auth.uid()
    )
    and not exists (
      select 1 from public.profiles
      where profiles.id = auth.uid() and profiles.account_paused
    )
  );

create policy "reactions: change your own"
  on public.reactions for update
  using ( user_id = auth.uid() )
  with check ( user_id = auth.uid() );

create policy "reactions: take back your own"
  on public.reactions for delete
  using ( user_id = auth.uid() );

-- ---------- tell the person who made the entry ----------
create or replace function public.notify_entry_reaction()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_food text;
  v_name text;
  v_message text;
begin
  if tg_op = 'DELETE' then
    -- Taken back before it was seen: nothing to show any more.
    delete from public.notifications
    where type = 'reaction'
      and entry_id = old.entry_id
      and other_user_id = old.user_id
      and status = 'pending';
    return old;
  end if;

  select entries.owner_id,
         coalesce(nullif(btrim(entries.food), ''), 'meal')
    into v_owner, v_food
    from public.entries
   where entries.id = new.entry_id;

  if v_owner is null or v_owner = new.user_id then
    return new;
  end if;

  select coalesce(nullif(btrim(profiles.name), ''), 'Someone')
    into v_name
    from public.profiles
   where profiles.id = new.user_id;
  v_name := coalesce(v_name, 'Someone');

  if char_length(v_food) > 60 then
    v_food := left(v_food, 57) || '…';
  end if;

  v_message := case new.kind
    when 'love' then '❤️ ' || v_name || ' loved your ' || v_food
    when 'yum'  then '😋 ' || v_name || ' thinks your ' || v_food || ' looks delicious'
    else             '🤤 ' || v_name || ' wants to try your ' || v_food
  end;

  -- One notification per person per entry: switching ❤️ for 😋 replaces it.
  delete from public.notifications
  where type = 'reaction'
    and user_id = v_owner
    and entry_id = new.entry_id
    and other_user_id = new.user_id;

  insert into public.notifications (user_id, type, entry_id, other_user_id, message)
  values (v_owner, 'reaction', new.entry_id, new.user_id, v_message);

  return new;
end;
$$;

revoke execute on function public.notify_entry_reaction() from public, anon, authenticated;

create trigger reactions_notify
  after insert or update of kind or delete on public.reactions
  for each row execute function public.notify_entry_reaction();

-- ---------- does anyone actually use Share? (admin only) ----------
-- The last 30 days of Share taps, dismissals and sends, by what was shared,
-- plus the reactions given. This is the evidence for deciding whether a
-- direct Instagram connection would ever be worth building.
create or replace function public.admin_sharing()
returns table (
  what text,
  kind text,
  times bigint,
  people bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.name,
         case e.name
           when 'trip_shared' then 'trip'
           when 'year_shared' then 'year'
           else coalesce(e.props->>'kind', 'entry')
         end,
         count(*),
         count(distinct e.user_id)
  from public.events e
  where public.bb_is_admin()
    and e.name in ('share_tapped', 'share_dismissed', 'entry_shared', 'trip_shared', 'year_shared')
    and e.created_at > now() - interval '30 days'
  group by 1, 2
  union all
  select 'reaction_' || r.kind, 'entry', count(*), count(distinct r.user_id)
  from public.reactions r
  where public.bb_is_admin()
    and r.created_at > now() - interval '30 days'
  group by r.kind
  order by 1, 2;
$$;

revoke execute on function public.admin_sharing() from public, anon;
grant execute on function public.admin_sharing() to authenticated;
