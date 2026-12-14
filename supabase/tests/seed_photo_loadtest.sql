-- BETA STAGE ONLY. Gives the LOADTEST entries a heavy logger's media, so a page's cost
-- (photo links signed, people fetched) can be measured against the real API.
--
--   - 40% of the LOADTEST entries get 1-4 photos, 8% a video file, 5% an attached file.
--     Those files do not exist in storage: asking to sign them costs the same, but they
--     draw nothing. (Pictures cannot be uploaded from SQL.)
--   - three trips ("LOADTEST trip 1..3") with about 20 photo entries each.
--   - the entries a person sees first get the ONE real photo in beta storage as their
--     cover, so those pictures really draw: the first 12 photo entries in list order, the
--     first 4 photo entries of each trip, and the first 6 of the newest year.
--   - every photo of those entries, and of every entry in a trip, uses the real file too, so
--     opening one from a trip page shows pictures, not broken boxes. (A shared path is signed
--     once, so this lowers the distinct-link count by a few percent: about 1,529 files for
--     a list page on the live code, about 531 covers on the new code.)
--   - examples of "no photos", to see the trip page's "Add a photo" tiles and encouragement note:
--     in "LOADTEST trip 1", four meals (ranks 2, 5, 8, 11 by edit time) have no photo and one
--     (rank 3) has exactly one photo, so its entry page has no "More photos" section; and
--     "LOADTEST trip 4 (no photos)" holds three meals with no photo at all.
--
-- Refuses to run unless the database is the beta stage (test_harness.assert_beta()).
-- Safe to run twice.
--
-- Undo:
--   update public.entries set photos = '[]', videos = '[]', ingredients_file = null, trip_id = null
--    where food like 'LOADTEST%';
--   delete from public.trips where name like 'LOADTEST trip %';

select test_harness.assert_beta();

insert into public.trips (owner_id, name, city, starts_on, ends_on)
select o.owner_id, 'LOADTEST trip ' || n, 'Testville', date '2026-01-01', date '2026-01-10'
  from (select distinct owner_id from public.entries where food like 'LOADTEST%') o,
       generate_series(1, 3) n
 where not exists (select 1 from public.trips t where t.owner_id = o.owner_id and t.name = 'LOADTEST trip ' || n);

with lt as (
  select id, owner_id, row_number() over (order by id) as rn
    from public.entries where food like 'LOADTEST%'
)
update public.entries e set
  photos = case when lt.rn % 5 in (0, 1) then
      (select jsonb_agg(jsonb_build_object('path', lt.owner_id || '/' || lt.id || '/' || k || '-loadtest.jpg',
                                           'width', 1600, 'height', 1200, 'size', 270000, 'caption', null) order by k)
         from generate_series(1, 1 + (lt.rn % 4)) k)
    else '[]'::jsonb end,
  videos = case when lt.rn % 12 = 3 then
      jsonb_build_array(jsonb_build_object('kind', 'file', 'path', lt.owner_id || '/' || lt.id || '/clip-loadtest.mp4',
                                           'name', 'clip.mp4', 'type', 'video/mp4', 'size', 4000000))
    else '[]'::jsonb end,
  ingredients_file = case when lt.rn % 20 = 7 then
      jsonb_build_object('path', lt.owner_id || '/' || lt.id || '/menu-loadtest.pdf',
                         'name', 'menu.pdf', 'type', 'application/pdf', 'size', 90000)
    else null end,
  trip_id = null
 from lt where e.id = lt.id;

with lt as (
  select id, owner_id, row_number() over (order by id) as rn
    from public.entries where food like 'LOADTEST%'
), pick as (
  select id, rn from lt where rn % 50 in (0, 1)
), tr as (
  select t.id, row_number() over (order by t.name) as tn
    from public.trips t
   where t.name like 'LOADTEST trip %'
     and t.owner_id = (select owner_id from lt limit 1)
)
update public.entries e set trip_id = tr.id
  from pick join tr on tr.tn = ((pick.rn / 50) % 3) + 1
 where e.id = pick.id;

with mine as (
  select id, trip_id, ate_on, updated_at from public.entries
   where food like 'LOADTEST%' and jsonb_array_length(photos) > 0
), ordered as (
  select id, trip_id, ate_on,
         row_number() over (order by updated_at desc, id desc) as pos,
         row_number() over (partition by trip_id order by updated_at desc, id desc) as pos_in_trip,
         row_number() over (partition by extract(year from ate_on) order by updated_at desc, id desc) as pos_in_year
    from mine
), chosen as (
  select id from ordered
   where pos <= 12
      or (trip_id is not null and pos_in_trip <= 4)
      or (extract(year from ate_on) = 2026 and pos_in_year <= 6)
)
update public.entries e
   set photos = jsonb_set(e.photos, '{0,path}', to_jsonb((select name from storage.objects where bucket_id = 'photos' order by created_at limit 1)))
  from chosen where e.id = chosen.id;

with real as (select name from storage.objects where bucket_id = 'photos' order by created_at limit 1)
update public.entries e
   set photos = (select jsonb_agg(jsonb_set(p, '{path}', to_jsonb((select name from real))) order by ord)
                   from jsonb_array_elements(e.photos) with ordinality as t(p, ord))
 where e.food like 'LOADTEST%'
   and jsonb_array_length(e.photos) > 0
   and (e.trip_id is not null or e.photos->0->>'path' = (select name from real));

with ranked as (
  select e.id, row_number() over (order by e.updated_at desc, e.id desc) as rk
    from public.entries e
   where e.trip_id = (select id from public.trips where name = 'LOADTEST trip 1' limit 1)
)
update public.entries e
   set photos = case when r.rk = 3 then jsonb_build_array(e.photos->0) else '[]'::jsonb end
  from ranked r
 where e.id = r.id and r.rk in (2, 3, 5, 8, 11);

insert into public.trips (owner_id, name, city, starts_on, ends_on)
select o.owner_id, 'LOADTEST trip 4 (no photos)', 'Testville', date '2026-03-01', date '2026-03-04'
  from (select distinct owner_id from public.entries where food like 'LOADTEST%') o
 where not exists (select 1 from public.trips t where t.owner_id = o.owner_id and t.name = 'LOADTEST trip 4 (no photos)');

update public.entries e
   set trip_id = (select id from public.trips where name = 'LOADTEST trip 4 (no photos)' limit 1)
 where e.id in (
   select id from public.entries
    where food like 'LOADTEST%' and jsonb_array_length(photos) = 0 and videos = '[]'::jsonb
      and ingredients_file is null and trip_id is null
    order by id limit 3);
