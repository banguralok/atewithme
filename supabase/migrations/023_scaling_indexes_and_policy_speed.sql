-- ============================================================
-- Make "who can see what" cheap as the number of entries grows.
--
-- Run this ONCE in the Supabase dashboard (or via the Supabase connection),
-- after 022. It changes NO behaviour: every kind of person (owner, recipient,
-- stranger, owner whose account is paused, signed-out visitor, admin) must see
-- and be able to do exactly what they could before. supabase/tests/
-- 023_access_matrix.sql proves that; run it before and after.
--
-- The problem (found by reading the advisors and the policies, 2026-10-09):
--  - `select * from entries` is checked row by row against two rules OR'd
--    together: "you own it" and "it was shared with you". The second one looked
--    each row up in `shares`, which had NO index except its primary key — so
--    the cost of one person loading their journal grew with the entries of
--    EVERYONE, not with their own.
--  - 15 foreign keys had no index (the advisor's `unindexed_foreign_keys`),
--    which also makes deleting an entry or an account scan whole tables.
--  - 23 policies called auth.uid() bare, so Postgres re-ran it for every row
--    (the advisor's `auth_rls_initplan`).
--
-- What this does:
--  1. Adds the missing indexes (plain CREATE INDEX: the tables are small today;
--     once there is traffic, add new ones with CREATE INDEX CONCURRENTLY).
--  2. Rewrites every public policy so auth.uid() / auth.role() are evaluated
--     once per query: `(select auth.uid())`. Done mechanically from pg_policies,
--     not by hand, so no typo can change a rule. Safe to run twice.
--  3. Rewrites "entries: readable if shared with you" so the list of entries
--     shared with the caller is built once and used as an index lookup,
--     instead of a lookup in `shares` per row. Same meaning, including hiding
--     an entry whose owner has paused their account.
--  3b. Adds bb_owns_entry() and uses it in the "create a share" rule, to
--     break a latent loop between the shares and entries rules that step 2
--     would otherwise turn into "infinite recursion detected in policy".
--  4. Splits the single "ALL" admin rule on user_roles per action, which
--     removes the duplicate-SELECT-rule warning. Same meaning.
--  5. Checks itself: if any public policy still has a bare auth.uid() or
--     auth.role(), the whole migration is rolled back.
--
-- Deliberately NOT touched here (smaller blast radius):
--  - storage.objects policies and the entry_signatures view (not flagged; they
--    gain from the new `shares` indexes anyway);
--  - the AI daily-cap table and the `events` size guard (those are 024).
--
-- Undo (this file is additive; to put things back):
--   drop index if exists public.shares_shared_with_entry_idx, public.shares_entry_idx,
--     public.shares_shared_by_idx, public.entries_owner_updated_idx,
--     public.entries_trip_idx, public.notifications_user_created_idx,
--     public.notifications_entry_idx, public.notifications_other_entry_idx,
--     public.notifications_other_user_idx, public.reactions_user_idx,
--     public.invites_invited_by_idx, public.invites_claimed_by_idx,
--     public.invites_entry_idx, public.trips_owner_idx,
--     public.user_roles_granted_by_idx, public.wishlist_entry_idx;
--   -- the shared-with-you rule as it was:
--   alter policy "entries: readable if shared with you" on public.entries using (
--     exists (select 1 from shares where shares.entry_id = entries.id and shares.shared_with = auth.uid())
--     and not exists (select 1 from profiles where profiles.id = entries.owner_id and profiles.account_paused));
--   -- user_roles: drop the three split policies and recreate
--   --   "user_roles: only an admin may set one" for all using (bb_is_admin()) with check (bb_is_admin());
--   -- the "create a share" rule as it was (do this BEFORE dropping the function):
--   alter policy "shares: only the entry owner can create a share" on public.shares with check (
--     shared_by = auth.uid()
--     and exists (select 1 from entries where entries.id = entry_id and entries.owner_id = auth.uid())
--     and not exists (select 1 from profiles where id = auth.uid() and (account_paused or sharing_paused))
--     and not exists (select 1 from profiles where id = shared_with and (account_paused or sharing_paused)));
--   drop function if exists public.bb_owns_entry(uuid);
--   -- every other policy: replace "( SELECT auth.uid() AS uid)" with "auth.uid()" (same for auth.role()).
--   -- Rehearsed on the beta stage on 2026-10-09: this restores production's exact policy fingerprint.
-- ============================================================

-- 1. Indexes ----------------------------------------------------------

create index if not exists shares_shared_with_entry_idx    on public.shares (shared_with, entry_id);
create index if not exists shares_entry_idx                on public.shares (entry_id);
create index if not exists shares_shared_by_idx            on public.shares (shared_by);

create index if not exists entries_owner_updated_idx       on public.entries (owner_id, updated_at desc);
create index if not exists entries_trip_idx                on public.entries (trip_id);

create index if not exists notifications_user_created_idx  on public.notifications (user_id, created_at desc);
create index if not exists notifications_entry_idx         on public.notifications (entry_id);
create index if not exists notifications_other_entry_idx   on public.notifications (other_entry_id);
create index if not exists notifications_other_user_idx    on public.notifications (other_user_id);

create index if not exists reactions_user_idx              on public.reactions (user_id);

create index if not exists invites_invited_by_idx          on public.invites (invited_by);
create index if not exists invites_claimed_by_idx          on public.invites (claimed_by);
create index if not exists invites_entry_idx               on public.invites (entry_id);

create index if not exists trips_owner_idx                 on public.trips (owner_id);
create index if not exists user_roles_granted_by_idx       on public.user_roles (granted_by);
create index if not exists wishlist_entry_idx              on public.wishlist (entry_id);

-- 2. auth.uid() / auth.role() once per query, in every public policy ---

do $wrap$
declare
  r record;
  v_using text;
  v_check text;
  v_sql   text;
  v_n     int := 0;
  -- how Postgres prints an already-wrapped call: ( SELECT auth.uid() AS uid)
  c_wrapped constant text := '\(\s*SELECT\s+auth\.(uid|role)\(\)\s+AS\s+\w+\s*\)';
  c_bare    constant text := 'auth\.(uid|role)\(\)';
begin
  for r in
    select tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
  loop
    -- skip policies with nothing left to wrap
    continue when not (
      regexp_replace(coalesce(r.qual, '') || ' ' || coalesce(r.with_check, ''), c_wrapped, '', 'gi') ~ c_bare
    );

    v_using := regexp_replace(regexp_replace(r.qual,       c_wrapped, 'auth.\1()', 'gi'), c_bare, '(select auth.\1())', 'g');
    v_check := regexp_replace(regexp_replace(r.with_check, c_wrapped, 'auth.\1()', 'gi'), c_bare, '(select auth.\1())', 'g');

    v_sql := format('alter policy %I on public.%I', r.policyname, r.tablename);
    if v_using is not null then v_sql := v_sql || ' using (' || v_using || ')'; end if;
    if v_check is not null then v_sql := v_sql || ' with check (' || v_check || ')'; end if;
    execute v_sql;
    v_n := v_n + 1;
  end loop;
  raise notice 'rewrote % policies', v_n;
end
$wrap$;

-- 3. "Shared with you": build the list once, then look entries up by id -----
-- id = any(array(subquery)) is evaluated as a single lookup list that the
-- planner can turn into an index scan on entries' primary key.

alter policy "entries: readable if shared with you" on public.entries
using (
  id = any (array(
    select s.entry_id
      from public.shares s
     where s.shared_with = (select auth.uid())
  ))
  and not exists (
    select 1 from public.profiles p
     where p.id = entries.owner_id and p.account_paused
  )
);

-- 3b. Break a loop between the shares and entries rules ------------------
-- Creating a share checks that you own the entry (a lookup in `entries`), and
-- reading an entry checks `shares`. That loop has always been there, but
-- Postgres only reports it ("infinite recursion detected in policy") when a
-- rule contains a subquery. Wrapping auth.uid() in `(select ...)` in step 2
-- adds exactly such a subquery to the shares rules, so without this step
-- nobody could create or revoke a share. (Found by supabase/tests/harness.sql
-- on the beta stage, 2026-10-09, before it reached production.)
--
-- Fix: ask "do I own this entry?" through a small definer function that does
-- not go through the entries rules, so there is no loop to detect. It answers
-- only about the caller's own entries, so it tells nobody anything new.

create or replace function public.bb_owns_entry(p_entry uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.entries e
     where e.id = p_entry and e.owner_id = (select auth.uid())
  );
$$;

revoke execute on function public.bb_owns_entry(uuid) from public, anon;
grant execute on function public.bb_owns_entry(uuid) to authenticated;

alter policy "shares: only the entry owner can create a share" on public.shares
with check (
  shared_by = (select auth.uid())
  and public.bb_owns_entry(entry_id)
  and not exists (
    select 1 from public.profiles
     where id = (select auth.uid()) and (account_paused or sharing_paused)
  )
  and not exists (
    select 1 from public.profiles
     where id = shared_with and (account_paused or sharing_paused)
  )
);

-- 4. user_roles: one rule per action instead of an ALL rule that also covered SELECT

drop policy if exists "user_roles: only an admin may set one" on public.user_roles;
drop policy if exists "user_roles: only an admin may add one" on public.user_roles;
drop policy if exists "user_roles: only an admin may change one" on public.user_roles;
drop policy if exists "user_roles: only an admin may remove one" on public.user_roles;

create policy "user_roles: only an admin may add one"
  on public.user_roles for insert
  with check (bb_is_admin());

create policy "user_roles: only an admin may change one"
  on public.user_roles for update
  using (bb_is_admin())
  with check (bb_is_admin());

create policy "user_roles: only an admin may remove one"
  on public.user_roles for delete
  using (bb_is_admin());

-- 5. Let the planner see the new indexes ---------------------------------

analyze public.shares;
analyze public.entries;
analyze public.notifications;
analyze public.reactions;

-- 6. Self-check: nothing public may still call auth.uid()/auth.role() bare ---

do $check$
declare
  v_bad text;
begin
  select string_agg(tablename || ': ' || policyname, '; ')
    into v_bad
    from pg_policies
   where schemaname = 'public'
     and regexp_replace(
           coalesce(qual, '') || ' ' || coalesce(with_check, ''),
           '\(\s*SELECT\s+auth\.(uid|role)\(\)\s+AS\s+\w+\s*\)', '', 'gi'
         ) ~ 'auth\.(uid|role)\(\)';
  if v_bad is not null then
    raise exception 'migration 023: policies still call auth.uid()/auth.role() bare: %', v_bad;
  end if;
end
$check$;
