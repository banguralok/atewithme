-- ============================================================
-- Duplicate detection sees only entries that LOOK LIKE one of yours.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 032.
--
-- What was still wrong after 032. The view behind cross-user duplicate detection, entry_signatures, lists
-- the place name, date and coordinates of an entry. 032 limited it to people you share with and have
-- ACCEPTED, but it still listed ALL of that person's completed entries. So sharing one dinner with someone
-- let them read where and when you ate every other time, shared or not: a map of your routine, your work
-- and your home. Duplicate detection only needs the opposite: "does this person have an entry that looks
-- like mine?"
--
-- What this does. Another person's row now appears only if it looks like one of YOUR OWN completed entries
-- by the same two rules the app already uses to flag a duplicate: the date is the same or one day apart,
-- and the place name is alike (same words after lower-casing, dropping punctuation and filler words such as
-- "the", "cafe" and "restaurant", or one name contained in the other). Anything else about their eating
-- habits stays invisible. You still see all of your own rows. The app's own matching (js/duplicates.js)
-- runs on the rows that remain, exactly as before, so every duplicate it used to find it still finds. (The
-- map-distance rule is left to the app: it can only remove a match, never add one.)
--
-- The two helpers copy the app's normalizePlaceName() and placesLikelySame() (js/labels.js, js/duplicates.js)
-- character for character; if either side changes, change both (a test in the matrix and in tests/ checks
-- the pair).
--
-- Trade-off, chosen deliberately: if you edit an entry so it no longer looks like the other person's, the
-- old duplicate card for that pair can no longer fetch the other entry's details and quietly disappears.
--
-- UNDO: restore the entry_signatures view text from migration 032, then
--   drop function if exists public.bb_places_alike(text, text); drop function if exists public.bb_norm_place(text);
-- ============================================================

-- The app's normalizePlaceName(): lower-case, everything but letters, digits and spaces becomes a space,
-- runs of spaces collapse, and the filler words are dropped. (The accented "café" never survives the
-- character step in the app either, so it can never match; kept the same here on purpose.)
create or replace function public.bb_norm_place(p text) returns text
language sql immutable parallel safe set search_path = '' cost 50
as $$
  select coalesce(string_agg(t.w, ' ' order by t.ord), '')
    from regexp_split_to_table(
           btrim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g')),
           ' ') with ordinality as t(w, ord)
   where t.w <> ''
     and t.w <> all (array['restaurant', 'cafe', 'café', 'diner', 'grill', 'kitchen', 'eatery', 'bar', 'bistro', 'the'])
$$;

-- The app's placesLikelySame(), on names already normalised.
create or replace function public.bb_places_alike(a text, b text) returns boolean
language sql immutable parallel safe set search_path = '' cost 20
as $$
  select coalesce(a, '') <> '' and coalesce(b, '') <> ''
     and (a = b
          or (length(a) >= 4 and position(a in b) > 0)
          or (length(b) >= 4 and position(b in a) > 0))
$$;
-- Signed-in people need EXECUTE: a view checks table rights as its owner, but function rights as whoever asks.
-- (Pure text helpers; they read no table.)
revoke all on function public.bb_norm_place(text) from public, anon;
revoke all on function public.bb_places_alike(text, text) from public, anon;
grant execute on function public.bb_norm_place(text) to authenticated;
grant execute on function public.bb_places_alike(text, text) to authenticated;

create or replace view public.entry_signatures as
  with me as materialized (
    select m.ate_on, public.bb_norm_place(m.place_name) as place
      from public.entries m
     where m.owner_id = auth.uid()
       and m.status = 'complete'
       and m.ate_on is not null
       and m.place_name is not null
  )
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
                                  or (b.blocker_id = auth.uid() and b.blocked_id = e.owner_id))
              and e.ate_on is not null
              and exists (select 1 from me
                           where abs(me.ate_on - e.ate_on) <= 1
                             and public.bb_places_alike(me.place, public.bb_norm_place(e.place_name)))));
