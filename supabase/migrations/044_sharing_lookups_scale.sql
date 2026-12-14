-- ============================================================
-- Finding your connections, and finding look-alike meals, no longer cost more as the whole app grows (audit item 8.4)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 043.
--
-- What the scale test found (2026-10-22, supabase/tests/scale_test.sql on the beta stage):
--  * "Who can I find" (the connections-only directory) cost about 0.17 ms per person in the whole app, for every person
--    asking: 284 ms at 1,500 people, 511 ms at 3,000, so about 0.9 s at 5,000 and 17 s at 100,000. The rule behind it asked
--    "is this one a connection?" separately for every row of the directory. It is the picker you use to share an entry.
--  * "Look-alike meals" (duplicate detection) cost 449 ms with 25,000 entries and 869 ms with 48,000: it looked at every entry in
--    the app and asked, for each, whether its owner was a connection.
-- Both did the right thing in the slow way; neither is wrong.
--
-- What this changes, and nothing else: the same two rules, written so the database first finds YOUR connections (a short
-- list, from the shares you are part of) and then looks only at them. The answer is identical by construction and by test:
-- supabase/tests/harness.sql builds a web of people (accepted and waiting shares, an expired offer, blocks, mutes, always-accept,
-- paused accounts, near-identical place names, dates a day apart) and checks, for every person in it, that the new rules return
-- exactly what the old ones return. Who can see whom is unchanged.
--
--  1. The policy on public.profile_directory, now "is this person in the list public.bb_visible_people() returns for me?": you,
--     and the people you share with (either direction, accepted), people waiting on you (an offer you have not answered and
--     that has not expired), people you blocked or muted, and people you always accept; never anyone who has blocked you.
--     (Same list as public.bb_can_see_person, which stays for the other rules that use it; the new function is protected for the
--     same reason: signed-in people may not read the blocks table, so the lookup has to run with the database's own rights.)
--  2. The view public.entry_signatures (where and when, nothing else): your own complete entries, and complete entries of connected
--     people (accepted share either direction, not paused, no block either way) within a day of one of yours at a similar place.
--
-- UNDO: put the previous definitions back (policy using public.bb_can_see_person(id); the view as in migration 033), then
--   drop function if exists public.bb_visible_people();
-- ============================================================

-- ---------- 1. the connections-only directory ----------
-- The people the signed-in person may see, found ONCE per request: a short list, read from the shares, blocks and
-- always-accept records. It is a protected function (like bb_can_see_person) because signed-in people may not read the blocks
-- table directly: that is how "who blocked me" stays hidden. It answers only with the people already visible in the directory.
create or replace function public.bb_visible_people() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with me as (select (select auth.uid()) as id),
  blocked_me as (
    select b.blocker_id as id from public.blocks b, me where b.blocked_id = me.id and b.kind = 'block'
  ),
  cand as (
    select me.id from me
    union select s.shared_by   from public.shares s, me where s.status = 'accepted' and s.shared_with = me.id
    union select s.shared_with from public.shares s, me where s.status = 'accepted' and s.shared_by = me.id
    union select s.shared_by   from public.shares s, me
           where s.status = 'pending' and s.shared_with = me.id and public.bb_waiting_alive('offer_expiry', s.created_at)
    union select b.blocked_id  from public.blocks b, me where b.blocker_id = me.id
    union select t.sender_id   from public.sender_trust t, me where t.recipient_id = me.id
  )
  select c.id from cand c, me
   where me.id is not null and c.id is not null
     and (c.id = me.id or c.id not in (select id from blocked_me))
$$;
revoke all on function public.bb_visible_people() from public, anon;
grant execute on function public.bb_visible_people() to authenticated;

drop policy if exists "profile_directory: you and your connections" on public.profile_directory;
create policy "profile_directory: you and your connections" on public.profile_directory
  for select
  using (
    (select auth.role()) = 'authenticated'
    and id in (select public.bb_visible_people())
  );

-- ---------- 2. look-alike meals among connections ----------
create or replace view public.entry_signatures as
  with me as materialized (
    select m.ate_on, public.bb_norm_place(m.place_name) as place
      from public.entries m
     where m.owner_id = auth.uid() and m.status = 'complete' and m.ate_on is not null and m.place_name is not null
  ), conn as materialized (
    select s.shared_by as owner_id from public.shares s where s.status = 'accepted' and s.shared_with = auth.uid()
    union
    select s.shared_with from public.shares s where s.status = 'accepted' and s.shared_by = auth.uid()
  ), ok as materialized (
    select c.owner_id from conn c
     where c.owner_id <> auth.uid()
       and not exists (select 1 from public.profiles p where p.id = c.owner_id and p.account_paused)
       and not exists (select 1 from public.blocks b
                        where (b.blocker_id = c.owner_id and b.blocked_id = auth.uid())
                           or (b.blocker_id = auth.uid() and b.blocked_id = c.owner_id))
  )
  select e.id, e.owner_id, e.place_name, e.ate_on, e.coords, e.created_at
    from public.entries e
   where e.status = 'complete' and e.owner_id = auth.uid()
  union all
  select e.id, e.owner_id, e.place_name, e.ate_on, e.coords, e.created_at
    from public.entries e
    join ok on ok.owner_id = e.owner_id
   where e.status = 'complete' and e.ate_on is not null
     and exists (select 1 from me where abs(me.ate_on - e.ate_on) <= 1
                                      and public.bb_places_alike(me.place, public.bb_norm_place(e.place_name)));
