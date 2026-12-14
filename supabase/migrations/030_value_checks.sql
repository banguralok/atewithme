-- ============================================================
-- Give the data real shape: allowed values, length caps, sane dates.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 029.
--
-- What was wrong (audit item 2.x, "almost no data validation"). Apart from
-- one check on entries.food_source, nothing stopped a script that calls the
-- API directly from storing any text or number in any column. Concretely:
--   * a rating of 6 or 9999 makes the star display repeat a character a
--     NEGATIVE number of times, which throws -- that crashes My Entries,
--     Ranking and the stats page, for the owner and for everyone an entry
--     is shared with -- and skews every average;
--   * a meal type, status or time of day nobody recognises shows blank or
--     hides the entry;
--   * a multi-megabyte value in any text column is downloaded with every
--     page that lists entries, and a shared entry lands in every recipient's
--     pages, so one account could slow or freeze other people's pages and
--     fill the free database;
--   * a date in the year 9999 breaks the timelines, sorting and age maths;
--   * an entry holding thousands of photo paths makes every viewer's page
--     ask for thousands of signed links at once.
--
-- The rules (all CHECK constraints, so a script cannot get round them):
--  1. Fixed-choice fields accept only the app's own values (rating 1-5,
--     status, meal type, time of day, time mode, would-eat-again, frequency,
--     rank, place source; plus notification type/status, invite
--     status/channel). NULL stays allowed wherever it was.
--  2. Fields people may fill with their own words ("Something else":
--     cuisine, place type, who made it) stay OPEN -- production holds
--     "Nepalese", "Pooja" and "Christmas market" -- with only a 250-character
--     cap, and at most 12 companion/liked entries of 250 characters.
--  3. Text caps, generous (5-10x the longest real value): see below. The
--     dish name allows 500 because the main entry box doubles as a "type a
--     story" box that autosaves as a draft before it is split into a short
--     name and a reflection.
--  4. Dates: meal date 1900-01-01 to two days ahead (covers every time zone);
--     occasion, trip and profile dates 1900-2100 (birthday and anniversary
--     no further than a year ahead, for an expected baby or a wedding).
--  5. Shapes: exact time HH:MM; coordinates numbers in range (lat, lon);
--     at most 5 photos and 4 video links per entry, small size caps on the
--     other JSON fields.
-- Every writer in the app already produces only these values, and the app's
-- one save path (js/storage.js) now also normalises anything odd (a value
-- from AI-fill or an old backup) to a valid one or empty rather than letting
-- a save fail. Production and the beta stage were checked: no existing row
-- breaks any rule below, and adding a constraint re-checks every row, so if
-- one ever did, this whole migration would stop with nothing half-applied.
--
-- UNDO: drop the constraints named below, e.g.
--   alter table public.entries drop constraint entries_rating_chk;   (and so on)
-- or all at once:
--   do $$ declare r record; begin
--     for r in select conrelid::regclass as t, conname from pg_constraint
--              where connamespace = 'public'::regnamespace and conname ~ '_chk$' and conname !~ 'events_props'
--     loop execute format('alter table %s drop constraint %I', r.t, r.conname); end loop; end $$;
--   drop function if exists public.bb_text_array_ok(text[], int, int), public.bb_coords_ok(jsonb), public.bb_json_array_ok(jsonb, int, int);
-- ============================================================

-- ---------- helpers (pure, so usable inside CHECK constraints) ----------
create or replace function public.bb_text_array_ok(a text[], max_items int, max_len int) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select a is null or (cardinality(a) <= max_items
                       and not exists (select 1 from unnest(a) t where t is null or char_length(t) > max_len))
$$;

create or replace function public.bb_coords_ok(c jsonb) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select c is null or (case when jsonb_typeof(c) = 'object'
                             and jsonb_typeof(c->'lat') = 'number' and jsonb_typeof(c->'lon') = 'number'
                             and octet_length(c::text) <= 200
                            then (c->>'lat')::numeric between -90 and 90 and (c->>'lon')::numeric between -180 and 180
                            else false end)
$$;

create or replace function public.bb_json_array_ok(j jsonb, max_items int, max_bytes int) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select j is null or (case when jsonb_typeof(j) = 'array'
                            then jsonb_array_length(j) <= max_items and octet_length(j::text) <= max_bytes
                            else false end)
$$;

-- ---------- entries ----------
alter table public.entries
  add constraint entries_rating_chk              check (rating is null or rating between 1 and 5),
  add constraint entries_status_chk              check (status in ('draft', 'complete')),
  add constraint entries_meal_type_chk           check (meal_type is null or meal_type in ('breakfast', 'lunch', 'high-tea', 'dinner', 'supper', 'snack', 'light-munching')),
  add constraint entries_time_of_day_chk         check (time_of_day is null or time_of_day in ('early-morning', 'morning', 'midday', 'afternoon', 'evening', 'night', 'late-night')),
  add constraint entries_time_mode_chk           check (time_mode is null or time_mode in ('fuzzy', 'exact')),
  add constraint entries_would_eat_again_chk     check (would_eat_again is null or would_eat_again in ('yes', 'maybe', 'no')),
  add constraint entries_eat_again_frequency_chk check (eat_again_frequency is null or eat_again_frequency in ('all-the-time', 'every-week', 'every-month', 'special-occasions')),
  add constraint entries_personal_rank_chk       check (personal_rank is null or personal_rank in ('top', 'favorite', 'good', 'fine', 'not-for-me')),
  add constraint entries_place_source_chk        check (place_source is null or place_source in ('manual', 'ai', 'geolocation')),
  add constraint entries_exact_time_chk          check (exact_time is null or exact_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add constraint entries_ate_on_chk              check (ate_on is null or (ate_on >= date '1900-01-01' and ate_on <= current_date + 2)),
  add constraint entries_occasion_date_chk       check (occasion_date is null or (occasion_date >= date '1900-01-01' and occasion_date <= date '2100-12-31')),
  add constraint entries_coords_chk              check (public.bb_coords_ok(coords)),
  add constraint entries_photos_chk              check (public.bb_json_array_ok(photos, 5, 20000)),
  add constraint entries_videos_chk              check (public.bb_json_array_ok(videos, 4, 20000)),
  add constraint entries_ingredients_file_chk    check (ingredients_file is null or (jsonb_typeof(ingredients_file) = 'object' and octet_length(ingredients_file::text) <= 2000)),
  add constraint entries_companion_types_chk     check (public.bb_text_array_ok(companion_types, 12, 250)),
  add constraint entries_liked_qualities_chk     check (public.bb_text_array_ok(liked_qualities, 12, 250)),
  add constraint entries_companion_family_chk    check (public.bb_text_array_ok(companion_family_ids, 30, 64)),
  add constraint entries_open_text_chk           check (char_length(cuisine) <= 250 and char_length(place_type) <= 250 and char_length(made_by) <= 250
                                                        and char_length(made_by_name) <= 250 and char_length(liked_other) <= 250),
  add constraint entries_names_chk               check (char_length(food) <= 500 and char_length(place_name) <= 200 and char_length(place_address) <= 300
                                                        and char_length(companion_names) <= 500 and char_length(companion_detail) <= 1000
                                                        and char_length(drinks) <= 300 and char_length(reason) <= 500
                                                        and char_length(city) <= 100 and char_length(country) <= 100),
  add constraint entries_long_text_chk           check (char_length(reflection) <= 5000 and char_length(ingredients_text) <= 10000
                                                        and char_length(ingredients_link) <= 2000 and char_length(menu_url) <= 2000
                                                        and char_length(menu_dish_description) <= 2000);

-- ---------- profiles ----------
alter table public.profiles
  add constraint profiles_text_chk        check (char_length(name) <= 100 and char_length(avatar) <= 16 and char_length(home_address) <= 300),
  add constraint profiles_home_coords_chk check (public.bb_coords_ok(home_coords)),
  add constraint profiles_family_chk      check (public.bb_json_array_ok(family_members, 30, 16000)),
  add constraint profiles_ranking_chk     check (public.bb_json_array_ok(ranking_order, 10000, 500000)),
  add constraint profiles_birthday_chk    check (birthday is null or (birthday >= date '1900-01-01' and birthday <= current_date + 366)),
  add constraint profiles_anniversary_chk check (anniversary is null or (anniversary >= date '1900-01-01' and anniversary <= current_date + 366));

-- ---------- trips, wishlist, place notes ----------
alter table public.trips
  add constraint trips_text_chk  check (char_length(name) <= 200 and char_length(city) <= 100),
  add constraint trips_dates_chk check ((starts_on is null or starts_on between date '1900-01-01' and date '2100-12-31')
                                        and (ends_on is null or ends_on between date '1900-01-01' and date '2100-12-31')
                                        and (starts_on is null or ends_on is null or ends_on >= starts_on));

alter table public.wishlist
  add constraint wishlist_text_chk check (char_length(title) <= 200 and char_length(place_name) <= 200 and char_length(recommended_by) <= 200
                                          and char_length(note) <= 2000 and char_length(city) <= 100);

alter table public.place_notes
  add constraint place_notes_text_chk check (char_length(place_name) <= 200 and char_length(note) <= 5000);

-- ---------- notifications, invites, events ----------
alter table public.notifications
  add constraint notifications_type_chk    check (type in ('nudge_new_user', 'nudge_week', 'nudge_month', 'missing_details', 'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred')),
  add constraint notifications_status_chk  check (status in ('pending', 'actioned', 'dismissed')),
  add constraint notifications_message_chk check (char_length(message) <= 2000);

alter table public.invites
  add constraint invites_status_chk  check (status in ('pending', 'claimed')),
  add constraint invites_channel_chk check (channel in ('email', 'sms')),
  add constraint invites_text_chk    check (char_length(invited_email) <= 254 and char_length(invited_phone) <= 32);

alter table public.events
  add constraint events_name_chk check (char_length(name) <= 64);
