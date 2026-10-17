-- ============================================================
-- Receivers get a say: hide, mute, block and report; senders get a daily limit.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 030.
--
-- What was wrong (audit item 6.3, priority 10). Anyone signed in could share any entry they own
-- with anyone in the people directory. The entry was readable by the recipient at once, a
-- notification arrived, and the recipient had no way to say no: only the sharer could undo a
-- share, and nothing let a person decline, hide, block or report. That invites harassment and
-- spam, and app stores require a way to block abusive people and to report content.
--
-- What this adds (decided 2026-10-17, "Option B": keep sharing instant, give the receiver real
-- controls):
--  1. HIDE: a recipient can remove a share from their own view (they may now delete the shares
--     row that points at them; before, only the sharer could).
--  2. MUTE: a muted person's shared entries disappear from the muter's view and stop notifying
--     them, silently (the sharer is told nothing and can still see "shared with X"). Enforced by
--     the entries read rule, so every page honours it with no per-page code.
--  3. BLOCK: everything a mute does, plus the shares and reactions between the two people are deleted, the
--     blocked person cannot share with the blocker again, and the blocker no longer appears in
--     the blocked person's directory search. The blocked person is never told: they cannot read
--     the block list, and a refused share looks like any other refusal.
--  4. REPORT: a person files a reason (spam, harassment, inappropriate, other) and an optional
--     note about someone, optionally naming an entry they can see. Reports sit in a queue that
--     only an admin can read; an admin can dismiss one or pause the reported account's sharing
--     (the existing sharing_paused switch). Filing is limited to 20 a day.
--  5. A DAILY LIMIT on new people: one account can start sharing with at most 20 different
--     people in 24 hours (5 while the account is under a day old). Sharing more entries with
--     someone already shared with today does not count. It is a trigger, not a policy, so a single
--     request that inserts many rows at once cannot slip past it. Shares created on someone's
--     behalf (accepting an invite) are not limited.
--
-- Not changed: who can read the directory (any signed-in person can still look people up by
-- name; that wider privacy question is item C in the scaling plan), and pausing sharing, which
-- stays the blunt "nobody can share with me" switch.
--
-- UNDO (any part on its own; the order matters only for the first two):
--   drop trigger if exists shares_throttle on public.shares;  drop function if exists public.shares_throttle();
--   -- restore the three rules to their pre-031 text: see 018, 022 (notify_entry_shared), schema.sql
--   drop trigger if exists reports_throttle on public.reports; drop function if exists public.reports_throttle();
--   drop function if exists public.admin_resolve_report(uuid, text, text), public.admin_list_reports(), public.block_user(uuid, text), public.bb_is_blocked_by(uuid);
--   drop table if exists public.reports; drop table if exists public.blocks;
-- ============================================================

-- ---------- the block / mute list ----------
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'block' check (kind in ('block', 'mute')),
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;
grant select, delete on public.blocks to authenticated;
drop policy if exists "blocks: you see your own list" on public.blocks;
create policy "blocks: you see your own list" on public.blocks for select using (blocker_id = (select auth.uid()));
drop policy if exists "blocks: you can undo your own" on public.blocks;
create policy "blocks: you can undo your own" on public.blocks for delete using (blocker_id = (select auth.uid()));
-- No insert policy on purpose: adding to the list goes through block_user(), which also tidies up shares.

-- Has this person (the blocker) blocked ME? Only a real block counts, not a mute. Used by the rules
-- below; it answers only about the caller, never about two other people.
create or replace function public.bb_is_blocked_by(p_blocker uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.blocks b
                  where b.blocker_id = p_blocker and b.blocked_id = (select auth.uid()) and b.kind = 'block')
$$;
revoke all on function public.bb_is_blocked_by(uuid) from public, anon;
grant execute on function public.bb_is_blocked_by(uuid) to authenticated;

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
  if p_kind = 'block' then
    -- No more shares either way. (Deleting a share also removes its unread notification.)
    delete from public.shares
     where (shared_by = p_user and shared_with = (select auth.uid()))
        or (shared_by = (select auth.uid()) and shared_with = p_user);
    -- And no more reactions either way: the blocked person's old "loved it" on your entries, and
    -- yours on theirs, would otherwise stay visible to the other side.
    delete from public.reactions r
     where (r.user_id = p_user and r.entry_id in (select e.id from public.entries e where e.owner_id = (select auth.uid())))
        or (r.user_id = (select auth.uid()) and r.entry_id in (select e.id from public.entries e where e.owner_id = p_user));
  end if;
end
$$;
revoke all on function public.block_user(uuid, text) from public, anon;
grant execute on function public.block_user(uuid, text) to authenticated;

-- ---------- the rules ----------
-- Entries: a muted or blocked person's entries are not readable by the person who muted or blocked them.
drop policy if exists "entries: readable if shared with you" on public.entries;
create policy "entries: readable if shared with you" on public.entries for select
  using (
    id = any (array(select s.entry_id from public.shares s where s.shared_with = (select auth.uid())))
    and not exists (select 1 from public.profiles p where p.id = entries.owner_id and p.account_paused)
    and not exists (select 1 from public.blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = entries.owner_id)
  );

-- Shares: a blocked person cannot create one to the blocker (everything else as before, see 018).
drop policy if exists "shares: only the entry owner can create a share" on public.shares;
create policy "shares: only the entry owner can create a share" on public.shares for insert
  with check (
    shared_by = (select auth.uid())
    and public.bb_owns_entry(entry_id)
    and not exists (select 1 from public.profiles where id = (select auth.uid()) and (account_paused or sharing_paused))
    and not exists (select 1 from public.profiles where id = shares.shared_with and (account_paused or sharing_paused))
    and not public.bb_is_blocked_by(shared_with)
  );

-- Shares: the sharer can still revoke, and now the recipient can remove it from their own view.
drop policy if exists "shares: only the sharer can revoke it" on public.shares;
drop policy if exists "shares: the sharer can revoke, the recipient can remove it from their view" on public.shares;
create policy "shares: the sharer can revoke, the recipient can remove it from their view" on public.shares for delete
  using (shared_by = (select auth.uid()) or shared_with = (select auth.uid()));

-- Directory: the person who blocked you does not show up for you.
drop policy if exists "profile_directory: any signed-in user can read" on public.profile_directory;
create policy "profile_directory: any signed-in user can read" on public.profile_directory for select
  using ((select auth.role()) = 'authenticated' and not public.bb_is_blocked_by(id));

-- A muted sender's new shares do not notify the muter (blocked ones cannot be created at all).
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

  -- The recipient muted (or blocked) the sharer: stay silent.
  if exists (select 1 from public.blocks b where b.blocker_id = new.shared_with and b.blocked_id = new.shared_by) then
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

-- ---------- the daily limit on new people ----------
create or replace function public.shares_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_new_account boolean;
  v_limit int;
  v_recent int;
begin
  -- Only when the sharer is acting for themselves (not an invite being accepted on their behalf).
  if auth.uid() is distinct from new.shared_by then
    return new;
  end if;
  -- More entries for someone already shared with today do not count as a new person.
  if exists (select 1 from public.shares s
              where s.shared_by = new.shared_by and s.shared_with = new.shared_with
                and s.created_at > now() - interval '24 hours') then
    return new;
  end if;
  select (p.created_at > now() - interval '24 hours') into v_new_account
    from public.profiles p where p.id = new.shared_by;
  v_limit := case when coalesce(v_new_account, false) then 5 else 20 end;
  select count(distinct s.shared_with) into v_recent
    from public.shares s
   where s.shared_by = new.shared_by and s.created_at > now() - interval '24 hours';
  if v_recent >= v_limit then
    raise exception 'share_limit_reached' using errcode = '54000',
      hint = 'At most 20 new people a day (5 for a brand-new account).';
  end if;
  return new;
end
$$;
revoke execute on function public.shares_throttle() from public, anon, authenticated;
drop trigger if exists shares_throttle on public.shares;
create trigger shares_throttle before insert on public.shares
  for each row execute function public.shares_throttle();

-- ---------- reports ----------
create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  reported_id uuid references public.profiles (id) on delete set null,
  entry_id    uuid references public.entries (id) on delete set null,
  reason      text not null check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  note        text check (char_length(note) <= 500),
  status      text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  uuid references public.profiles (id) on delete set null,
  admin_note  text check (char_length(admin_note) <= 500),
  check (reporter_id is distinct from reported_id)
);
create index if not exists reports_status_created_idx on public.reports (status, created_at desc);
create index if not exists reports_reporter_idx on public.reports (reporter_id, created_at desc);
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
grant select, insert on public.reports to authenticated;
drop policy if exists "reports: you can file your own" on public.reports;
create policy "reports: you can file your own" on public.reports for insert
  with check (
    reporter_id = (select auth.uid())
    and reported_id is not null
    and (entry_id is null or exists (select 1 from public.entries e where e.id = reports.entry_id))
  );
drop policy if exists "reports: you can read your own" on public.reports;
create policy "reports: you can read your own" on public.reports for select using (reporter_id = (select auth.uid()));

create or replace function public.reports_throttle() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.reports r
       where r.reporter_id = new.reporter_id and r.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'report_limit_reached' using errcode = '54000';
  end if;
  return new;
end
$$;
revoke execute on function public.reports_throttle() from public, anon, authenticated;
drop trigger if exists reports_throttle on public.reports;
create trigger reports_throttle before insert on public.reports
  for each row execute function public.reports_throttle();

-- The admin's side. Both functions refuse anyone who is not an admin.
create or replace function public.admin_list_reports()
returns table (id uuid, created_at timestamptz, status text, reason text, note text,
               reporter_id uuid, reporter_name text, reported_id uuid, reported_name text,
               entry_id uuid, handled_at timestamptz, admin_note text)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.created_at, r.status, r.reason, r.note,
         r.reporter_id, coalesce(rp.name, 'Someone'), r.reported_id, coalesce(dp.name, 'A removed account'),
         r.entry_id, r.handled_at, r.admin_note
    from public.reports r
    left join public.profiles rp on rp.id = r.reporter_id
    left join public.profiles dp on dp.id = r.reported_id
   where public.bb_is_admin()
   order by (r.status = 'open') desc, r.created_at desc
   limit 200
$$;
revoke all on function public.admin_list_reports() from public, anon;
grant execute on function public.admin_list_reports() to authenticated;

create or replace function public.admin_resolve_report(p_id uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_reported uuid;
begin
  if not public.bb_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_action not in ('dismiss', 'pause_sharing') then
    raise exception 'unknown action' using errcode = '22023';
  end if;
  select reported_id into v_reported from public.reports where id = p_id;
  if not found then
    raise exception 'no such report' using errcode = 'P0002';
  end if;
  if p_action = 'pause_sharing' and v_reported is not null then
    update public.profiles set sharing_paused = true where id = v_reported;
  end if;
  update public.reports
     set status = case when p_action = 'dismiss' then 'dismissed' else 'actioned' end,
         handled_at = now(), handled_by = (select auth.uid()), admin_note = left(p_note, 500)
   where id = p_id;
end
$$;
revoke all on function public.admin_resolve_report(uuid, text, text) from public, anon;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;
