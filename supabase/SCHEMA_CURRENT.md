# The database as it is now

*Generated 2026-10-22 from the beta stage, which was then production plus migrations 038 to 049 (applied to production on 2026-10-22; the
difference is listed by `scripts/compare_structure.py`). Regenerate it after every migration (see "How this file is made" at the
bottom). Audit item 4.9: there was no single current description of the data model.*

Everything an app user's data lives in is in the `public` schema, plus the sign-in records in Supabase's own `auth` schema (email,
password hash, sign-in times: managed by Supabase, not by us) and the photo files in the `photos` storage bucket.
**Row security is on for every table**, so a signed-in person can only reach rows the rules below allow; the checks live in the
database, not in the app. A "protected function" runs with the database's own rights and does its own check of who is asking.

## How the pieces fit

* A person is an `auth.users` row; `profiles` holds their name, avatar, the month and day of a birthday and an anniversary (stored
  with the placeholder year 2000; the database forces it, migration 051), settings and
  whether they are paused or have asked to be deleted (a 30-day countdown). `profile_directory` is the name-and-avatar copy others may
  see (only connections can).
* Their journal is `entries` (one row per meal; photos and videos are lists of file paths inside the row, the files are in storage),
  grouped by `trips`; `wishlist` and `place_notes` are their own lists. Nothing is visible to anyone else until it is shared.
* Sharing: `shares` (an offer from a person to a person for one entry or trip; `status` is waiting, accepted or declined),
  `sender_trust` ("always accept this person"), `blocks` (block or mute), `reports`, `invites` (an invitation to someone not yet on
  the app, by phone or email), `notifications`, `reactions`.
* Rules and records for running the service: `rate_limits` and `rate_counters` (speed limits), `ai_usage` (the daily AI allowance),
  `events` (page views and a few actions, per person), `job_runs` (the daily deletion sweep and the upload check), `upload_checks` (what the upload check found in each stored file), `legal_acceptances` (who agreed to
  which version of the Terms and Privacy Policy, and that they are 18 or older), `blocked_email_domains` (throw-away mail services
  refused at sign-up), `admin_audit_log` (what admins did; nobody can edit it), `admins`, `user_roles`.
* The food knowledge graph (migrations 058 to 062; on the beta stage, **not yet on production**; 061 adds Wikidata and USDA FoodData Central as licensed sources and the optional columns `canonical_dishes.wikidata_qid`, `canonical_ingredients.wikidata_qid` and `canonical_ingredients.usda_fdc_id`; 062 adds the cuisine list `kg_cuisines` (a dish's `cuisine_family` now points at it, and `kg_cuisine_family()` reads it), `canonical_ingredients.diet_markers` and more `dish_aliases.script` values): reference tables nobody can write from
  the app (`kg_sources`, `canonical_ingredients`, `canonical_dishes`, `dish_ingredients`, `dish_components`, `dish_aliases`, the view
  `kg_dish_terms`), venues (`venues`, public ones written only by us, private ones by their owner; `venue_menu_items`), and the social
  layer: `entry_resolutions` (a private link from each meal to a dish and a venue, written by a trigger on `entries`),
  `meal_companions` (connections only, ids not names), the view `kg_meal_facts`, and the community numbers
  (`community_dish_consensus`, closed to everyone; the only door is `bb_community_dishes()`, which shows a slice only when three
  different households logged it). `entries.spice_level` is the one new column on an existing table. Behaviour is proved by
  `test_harness.kg_checks()` (147 checks, part of `run_matrix`).
* What is deleted, handed over or kept when an account is erased is in `supabase/functions/run-scheduled-deletions/core.mjs` and
  on the public page `delete-account.html`.

## Tables

### `admin_audit_log` (row security on)

| column | type | | default |
|---|---|---|---|
| id | bigint | required |  |
| at | timestamp with time zone | required | now() |
| actor | uuid |  |  |
| action | text | required |  |
| subject | text |  |  |
| detail | jsonb | required | '{}'::jsonb |

Rules the database enforces:
- admin_audit_log_action_check: CHECK ((char_length(action) <= 64))
- admin_audit_log_detail_check: CHECK ((pg_column_size(detail) < 4000))
- admin_audit_log_pkey: PRIMARY KEY (id)
- admin_audit_log_subject_check: CHECK ((char_length(subject) <= 200))

Indexes:
- admin_audit_log_at_idx on (at DESC)
- admin_audit_log_pkey on (id)

Triggers:
- a_append_only (BEFORE DELETE OR UPDATE → audit_log_append_only())

### `admins` (row security on)

| column | type | | default |
|---|---|---|---|
| user_id | uuid | required |  |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- admins_pkey: PRIMARY KEY (user_id)
- admins_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE

Indexes:
- admins_pkey on (user_id)

Who can read or change rows (row security policies):
- admins: you can see whether you are one (SELECT for {public}): (user_id = ( SELECT auth.uid() AS uid))

Triggers:
- audit_admins (AFTER INSERT OR DELETE → audit_admin_change())

### `ai_usage` (row security on)

| column | type | | default |
|---|---|---|---|
| user_id | uuid | required |  |
| day | date | required |  |
| calls | integer | required | 0 |

Rules the database enforces:
- ai_usage_calls_check: CHECK ((calls >= 0))
- ai_usage_pkey: PRIMARY KEY (user_id, day)
- ai_usage_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE

Indexes:
- ai_usage_pkey on (user_id, day)

Who can read or change rows (row security policies):
- ai_usage: you can read your own (SELECT for {public}): (user_id = ( SELECT auth.uid() AS uid))

### `app_settings` (row security on, no policy: closed to the app)

Switches only the owner or an admin function may change (migration 047). One row so far: `admin_requires_second_factor` ('off' or 'on'): with it on,
`bb_is_admin()` is true only for a sign-in that has passed the authenticator-app step (the token's `aal` is `aal2`). Changes are written to `admin_audit_log`.

| column | type | | default |
|---|---|---|---|
| key | text | required |  |
| value | text | required |  |
| updated_at | timestamp with time zone | required | now() |

Triggers:
- audit_app_settings (AFTER UPDATE → audit_admin_change)

### `blocked_email_domains` (row security on)

| column | type | | default |
|---|---|---|---|
| domain | text | required |  |
| note | text |  |  |
| added_at | timestamp with time zone | required | now() |

Rules the database enforces:
- blocked_email_domains_domain_check: CHECK ((domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'::text))
- blocked_email_domains_note_check: CHECK ((char_length(note) <= 200))
- blocked_email_domains_pkey: PRIMARY KEY (domain)

Indexes:
- blocked_email_domains_pkey on (domain)

Triggers:
- audit_blocked_domains (AFTER INSERT OR DELETE → audit_admin_change())

### `blocks` (row security on)

| column | type | | default |
|---|---|---|---|
| blocker_id | uuid | required |  |
| blocked_id | uuid | required |  |
| kind | text | required | 'block'::text |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- blocks_blocked_id_fkey: FOREIGN KEY (blocked_id) REFERENCES profiles(id) ON DELETE CASCADE
- blocks_blocker_id_fkey: FOREIGN KEY (blocker_id) REFERENCES profiles(id) ON DELETE CASCADE
- blocks_check: CHECK ((blocker_id <> blocked_id))
- blocks_kind_check: CHECK ((kind = ANY (ARRAY['block'::text, 'mute'::text])))
- blocks_pkey: PRIMARY KEY (blocker_id, blocked_id)

Indexes:
- blocks_pkey on (blocker_id, blocked_id)

Who can read or change rows (row security policies):
- blocks: you can undo your own (DELETE for {public}): (blocker_id = ( SELECT auth.uid() AS uid))
- blocks: you see your own list (SELECT for {public}): (blocker_id = ( SELECT auth.uid() AS uid))

Triggers:
- blocks_after_delete (AFTER DELETE → blocks_after_delete())

### `entries` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| owner_id | uuid | required |  |
| food | text |  |  |
| meal_type | text |  |  |
| meal_type_auto_picked | boolean |  |  |
| cuisine | text |  |  |
| ate_on | date |  |  |
| time_mode | text |  |  |
| time_of_day | text |  |  |
| time_auto_picked | boolean |  |  |
| exact_time | text |  |  |
| place_name | text |  |  |
| place_address | text |  |  |
| place_type | text |  |  |
| place_source | text |  |  |
| coords | jsonb |  |  |
| companion_types | text[] | required | '{}'::text[] |
| companion_family_ids | text[] | required | '{}'::text[] |
| companion_names | text |  |  |
| made_by | text |  |  |
| made_by_name | text |  |  |
| reason | text |  |  |
| occasion_date | date |  |  |
| ingredients_text | text |  |  |
| ingredients_link | text |  |  |
| ingredients_file | jsonb |  |  |
| liked_qualities | text[] | required | '{}'::text[] |
| liked_other | text |  |  |
| rating | integer |  |  |
| would_eat_again | text |  |  |
| personal_rank | text |  |  |
| reflection | text |  |  |
| photos | jsonb | required | '[]'::jsonb |
| videos | jsonb | required | '[]'::jsonb |
| status | text | required | 'draft'::text |
| ai_parsed | boolean |  |  |
| created_at | timestamp with time zone | required | now() |
| updated_at | timestamp with time zone | required | now() |
| eat_again_frequency | text |  |  |
| trip_id | uuid |  |  |
| food_source | text |  |  |
| menu_url | text |  |  |
| menu_dish_description | text |  |  |
| drinks | text |  |  |
| city | text |  |  |
| country | text |  |  |
| companion_detail | text |  |  |

*Since migration 051, `companion_family_ids` is always empty (a meal cannot point at a saved family member); the names typed on a meal stay in `companion_names`.*

Rules the database enforces:
- entries_ate_on_chk: CHECK (((ate_on IS NULL) OR ((ate_on >= '1900-01-01'::date) AND (ate_on <= (CURRENT_DATE + 2)))))
- entries_companion_family_chk: CHECK (bb_text_array_ok(companion_family_ids, 30, 64))
- entries_companion_types_chk: CHECK (bb_text_array_ok(companion_types, 12, 250))
- entries_coords_chk: CHECK (bb_coords_ok(coords))
- entries_eat_again_frequency_chk: CHECK (((eat_again_frequency IS NULL) OR (eat_again_frequency = ANY (ARRAY['all-the-time'::text, 'every-week'::text, 'every-month'::text, 'special-occasions'::text]))))
- entries_exact_time_chk: CHECK (((exact_time IS NULL) OR (exact_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text)))
- entries_food_source_check: CHECK (((food_source IS NULL) OR (food_source = ANY (ARRAY['typed'::text, 'menu'::text]))))
- entries_ingredients_file_chk: CHECK (((ingredients_file IS NULL) OR ((jsonb_typeof(ingredients_file) = 'object'::text) AND (octet_length((ingredients_file)::text) <= 2000))))
- entries_liked_qualities_chk: CHECK (bb_text_array_ok(liked_qualities, 12, 250))
- entries_long_text_chk: CHECK (((char_length(reflection) <= 5000) AND (char_length(ingredients_text) <= 10000) AND (char_length(ingredients_link) <= 2000) AND (char_length(menu_url) <= 2000) AND (char_length(menu_dish_description) <= 2000)))
- entries_meal_type_chk: CHECK (((meal_type IS NULL) OR (meal_type = ANY (ARRAY['breakfast'::text, 'lunch'::text, 'high-tea'::text, 'dinner'::text, 'supper'::text, 'snack'::text, 'light-munching'::text]))))
- entries_names_chk: CHECK (((char_length(food) <= 500) AND (char_length(place_name) <= 200) AND (char_length(place_address) <= 300) AND (char_length(companion_names) <= 500) AND (char_length(companion_detail) <= 1000) AND (char_length(drinks) <= 300) AND (char_length(reason) <= 500) AND (char_length(city) <= 100) AND (char_length(country) <= 100)))
- entries_occasion_date_chk: CHECK (((occasion_date IS NULL) OR ((occasion_date >= '1900-01-01'::date) AND (occasion_date <= '2100-12-31'::date))))
- entries_open_text_chk: CHECK (((char_length(cuisine) <= 250) AND (char_length(place_type) <= 250) AND (char_length(made_by) <= 250) AND (char_length(made_by_name) <= 250) AND (char_length(liked_other) <= 250)))
- entries_owner_id_fkey: FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE
- entries_personal_rank_chk: CHECK (((personal_rank IS NULL) OR (personal_rank = ANY (ARRAY['top'::text, 'favorite'::text, 'good'::text, 'fine'::text, 'not-for-me'::text]))))
- entries_photos_chk: CHECK (bb_json_array_ok(photos, 5, 20000))
- entries_pkey: PRIMARY KEY (id)
- entries_place_source_chk: CHECK (((place_source IS NULL) OR (place_source = ANY (ARRAY['manual'::text, 'ai'::text, 'geolocation'::text]))))
- entries_rating_chk: CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5))))
- entries_status_chk: CHECK ((status = ANY (ARRAY['draft'::text, 'complete'::text])))
- entries_time_mode_chk: CHECK (((time_mode IS NULL) OR (time_mode = ANY (ARRAY['fuzzy'::text, 'exact'::text]))))
- entries_time_of_day_chk: CHECK (((time_of_day IS NULL) OR (time_of_day = ANY (ARRAY['early-morning'::text, 'morning'::text, 'midday'::text, 'afternoon'::text, 'evening'::text, 'night'::text, 'late-night'::text]))))
- entries_trip_id_fkey: FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE SET NULL
- entries_videos_chk: CHECK (bb_json_array_ok(videos, 4, 20000))
- entries_would_eat_again_chk: CHECK (((would_eat_again IS NULL) OR (would_eat_again = ANY (ARRAY['yes'::text, 'maybe'::text, 'no'::text]))))

Indexes:
- entries_owner_city_idx on (owner_id, city)
- entries_owner_updated_idx on (owner_id, updated_at DESC)
- entries_pkey on (id)
- entries_trip_idx on (trip_id)

Who can read or change rows (row security policies):
- entries: owner has full access (ALL for {public}): (owner_id = ( SELECT auth.uid() AS uid))
- entries: readable if shared with you (SELECT for {public}): ((id = ANY (ARRAY( SELECT s.entry_id FROM shares s WHERE ((s.shared_with = ( SELECT auth.uid() AS uid)) AND (s.status = 'accepted'::text))))) AND (NOT (EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = entries.owner_id) AND p.account_paused)))) AND (NOT (EXISTS ( SELECT 1 FROM blocks b WHERE ((b.blocker_id = ( SELECT auth.uid() AS uid)) AND (b.blocked_id = entries.owner_id))))))

Triggers:
- rate_limit_entries (BEFORE INSERT → rate_limit_guard('entries', 'owner_id', 'id'))

### `entry_signatures` (view)

| column | type | | default |
|---|---|---|---|
| id | uuid |  |  |
| owner_id | uuid |  |  |
| place_name | text |  |  |
| ate_on | date |  |  |
| coords | jsonb |  |  |
| created_at | timestamp with time zone |  |  |

### `events` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| user_id | uuid | required |  |
| name | text | required |  |
| props | jsonb | required | '{}'::jsonb |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- events_name_chk: CHECK ((char_length(name) <= 64))
- events_pkey: PRIMARY KEY (id)
- events_props_size_chk: CHECK ((octet_length((props)::text) <= 2000)) NOT VALID
- events_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE

Indexes:
- events_name_created_idx on (name, created_at DESC)
- events_pkey on (id)
- events_user_created_idx on (user_id, created_at DESC)

Who can read or change rows (row security policies):
- events: you can log your own (INSERT for {public}): (user_id = ( SELECT auth.uid() AS uid))
- events: you can read your own (SELECT for {public}): (user_id = ( SELECT auth.uid() AS uid))

Triggers:
- rate_limit_events (BEFORE INSERT → rate_limit_guard('events', 'user_id', 'id'))

### Removed in migration 051 (2026-10-29): the family table

The `family_members` table of migration 046, its three functions and its triggers are gone. The app no longer asks for a home address,
for family members' names or dates, or for the year of a birthday or anniversary. `profiles.home_address`, `profiles.home_coords`,
`profiles.family_members` and `entries.companion_family_ids` still exist as columns but are always empty: the triggers
`profiles_minimise_details` (BEFORE INSERT OR UPDATE on `profiles` → `minimise_profile_details`) and `entries_minimise_details` (BEFORE
INSERT OR UPDATE OF companion_family_ids on `entries` → `minimise_entry_details`) keep them empty, and keep `birthday` and `anniversary` at
the placeholder year 2000 (month and day are kept). A later migration drops the columns.

### `invites` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| invited_email | text |  |  |
| invited_by | uuid |  |  |
| status | text | required | 'pending'::text |
| created_at | timestamp with time zone | required | now() |
| entry_id | uuid |  |  |
| invited_phone | text |  |  |
| channel | text | required | 'email'::text |
| claimed_by | uuid |  |  |
| claimed_at | timestamp with time zone |  |  |

Rules the database enforces:
- invites_channel_chk: CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text])))
- invites_claimed_by_fkey: FOREIGN KEY (claimed_by) REFERENCES profiles(id) ON DELETE CASCADE
- invites_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE CASCADE
- invites_invited_by_fkey: FOREIGN KEY (invited_by) REFERENCES profiles(id) ON DELETE CASCADE
- invites_pkey: PRIMARY KEY (id)
- invites_status_chk: CHECK ((status = ANY (ARRAY['pending'::text, 'claimed'::text, 'expired'::text])))
- invites_target_check: CHECK (((invited_email IS NOT NULL) OR (invited_phone IS NOT NULL)))
- invites_text_chk: CHECK (((char_length(invited_email) <= 254) AND (char_length(invited_phone) <= 32)))

Indexes:
- invites_claimed_by_idx on (claimed_by)
- invites_entry_idx on (entry_id)
- invites_invited_by_idx on (invited_by)
- invites_pkey on (id)
- invites_unclaimed_created_idx on (claimed_by IS NULL)

Who can read or change rows (row security policies):
- invites: only the sender can log one (INSERT for {public}): ((invited_by = ( SELECT auth.uid() AS uid)) AND ((entry_id IS NULL) OR bb_owns_entry(entry_id)))
- invites: visible to the person who sent them (SELECT for {public}): (invited_by = ( SELECT auth.uid() AS uid))

Triggers:
- a_server_created_at (BEFORE INSERT → force_server_created_at())
- invites_throttle (BEFORE INSERT → invites_throttle())
- rate_limit_invites_total (BEFORE INSERT → rate_limit_guard('invites_total', 'invited_by', 'id'))

### `job_runs` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| job | text | required |  |
| triggered_by | text | required |  |
| dry_run | boolean | required | false |
| started_at | timestamp with time zone | required | now() |
| finished_at | timestamp with time zone |  |  |
| ok | boolean |  |  |
| due | integer |  |  |
| processed | integer |  |  |
| failed | integer |  |  |
| error | text |  |  |
| detail | jsonb | required | '{}'::jsonb |

Rules the database enforces:
- job_runs_detail_check: CHECK ((pg_column_size(detail) < 20000))
- job_runs_pkey: PRIMARY KEY (id)
- job_runs_triggered_by_check: CHECK ((triggered_by = ANY (ARRAY['cron'::text, 'manual'::text, 'app'::text]))) (migration 048: 'app' is the AI helper's server function writing a line when the AI model is gone or answers again, job 'ai-model')

Indexes:
- job_runs_job_started_idx on (job, started_at DESC)
- job_runs_pkey on (id)

### `upload_checks` (row security on, no policy: nobody can read or write it from the app; migration 057)

One row per file in the `photos` bucket that the upload check (the edge function `check-uploads`, every ten minutes) has looked at.

| column | type | | default |
|---|---|---|---|
| object_id | uuid | required | |
| name | text | required | |
| owner_id | uuid |  | |
| declared | text |  | |
| detected | text |  | |
| outcome | text | required | |
| note | text |  | |
| object_updated_at | timestamp with time zone | required | |
| checked_at | timestamp with time zone | required | now() |

Rules the database enforces:
- upload_checks_pkey: PRIMARY KEY (object_id)
- upload_checks_owner_id_fkey: FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE (a person's records go with the person)
- upload_checks_outcome_check: CHECK (outcome IN ('ok', 'stripped', 'removed', 'kept_unparsed', 'not_stripped', 'too_large'))
- upload_checks_note_check: CHECK (length(note) <= 500)

Indexes:
- upload_checks_owner_idx on (owner_id)
- upload_checks_pkey on (object_id)

`object_updated_at` is the version of the file that was looked at: a file whose `updated_at` in Storage is later (it was replaced) is looked at again. `owner_id` is the first folder of the path when that is a person who exists. A record is dropped when its file is gone; a "removed" record (the evidence of a refused file) is kept for 90 days.

### `legal_acceptances` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| user_id | uuid | required |  |
| version | text | required |  |
| min_age | integer | required |  |
| source | text | required |  |
| accepted_at | timestamp with time zone | required | now() |

Rules the database enforces:
- legal_acceptances_min_age_check: CHECK (((min_age >= 13) AND (min_age <= 99)))
- legal_acceptances_pkey: PRIMARY KEY (id)
- legal_acceptances_source_check: CHECK ((source = ANY (ARRAY['signup'::text, 'agree_page'::text])))
- legal_acceptances_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
- legal_acceptances_user_id_version_key: UNIQUE (user_id, version)
- legal_acceptances_version_check: CHECK ((version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text))

Indexes:
- legal_acceptances_pkey on (id)
- legal_acceptances_user_id_version_key on (user_id, version)

Who can read or change rows (row security policies):
- legal_acceptances: read own (SELECT for {authenticated}): (user_id = ( SELECT auth.uid() AS uid))

### `notifications` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| user_id | uuid | required |  |
| type | text | required |  |
| entry_id | uuid |  |  |
| other_user_id | uuid |  |  |
| other_entry_id | uuid |  |  |
| message | text | required |  |
| status | text | required | 'pending'::text |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- notifications_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE CASCADE
- notifications_message_chk: CHECK ((char_length(message) <= 2000))
- notifications_other_entry_id_fkey: FOREIGN KEY (other_entry_id) REFERENCES entries(id) ON DELETE CASCADE
- notifications_other_user_id_fkey: FOREIGN KEY (other_user_id) REFERENCES profiles(id) ON DELETE SET NULL
- notifications_pkey: PRIMARY KEY (id)
- notifications_status_chk: CHECK ((status = ANY (ARRAY['pending'::text, 'actioned'::text, 'dismissed'::text])))
- notifications_type_chk: CHECK ((type = ANY (ARRAY['nudge_new_user'::text, 'nudge_week'::text, 'nudge_month'::text, 'missing_details'::text, 'possible_duplicate'::text, 'possible_duplicate_unshared'::text, 'reaction'::text, 'shared_with_you'::text, 'entry_transferred'::text, 'share_request'::text])))
- notifications_user_id_fkey: FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE

Indexes:
- notifications_entry_idx on (entry_id)
- notifications_one_nudge on (ARRAY['nudge_new_user'::text, 'nudge_week'::text, 'nudge_month'::text]))
- notifications_other_entry_idx on (other_entry_id)
- notifications_other_user_idx on (other_user_id)
- notifications_pending_pair_uniq on (other_entry_id IS NOT NULL))
- notifications_pkey on (id)
- notifications_user_created_idx on (user_id, created_at DESC)

Who can read or change rows (row security policies):
- notifications: owner can update their own (UPDATE for {public}): (user_id = ( SELECT auth.uid() AS uid))
- notifications: owner reads their own (SELECT for {public}): (user_id = ( SELECT auth.uid() AS uid))
- notifications: user can insert their own (INSERT for {public}): ((user_id = ( SELECT auth.uid() AS uid)) AND (type = ANY (ARRAY['nudge_new_user'::text, 'nudge_week'::text, 'nudge_month'::text])))

### `place_notes` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| owner_id | uuid | required |  |
| place_name | text | required |  |
| note | text | required |  |
| created_at | timestamp with time zone | required | now() |
| updated_at | timestamp with time zone | required | now() |

Rules the database enforces:
- place_notes_owner_id_fkey: FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE
- place_notes_owner_id_place_name_key: UNIQUE (owner_id, place_name)
- place_notes_pkey: PRIMARY KEY (id)
- place_notes_text_chk: CHECK (((char_length(place_name) <= 200) AND (char_length(note) <= 5000)))

Indexes:
- place_notes_owner_id_place_name_key on (owner_id, place_name)
- place_notes_pkey on (id)

Who can read or change rows (row security policies):
- place_notes: owner has full access (ALL for {public}): (owner_id = ( SELECT auth.uid() AS uid))

Triggers:
- rate_limit_place_notes (BEFORE INSERT → rate_limit_guard('place_notes', 'owner_id', 'owner_id,place_name'))

### `place_reputation` (view)

| column | type | | default |
|---|---|---|---|
| place_name | text |  |  |
| city | text |  |  |
| country | text |  |  |
| cuisine | text |  |  |
| households | bigint |  |  |
| meals | bigint |  |  |
| avg_rating | numeric |  |  |

### `profile_directory` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required |  |
| name | text |  |  |
| avatar | text |  |  |

Rules the database enforces:
- profile_directory_id_fkey: FOREIGN KEY (id) REFERENCES profiles(id) ON DELETE CASCADE
- profile_directory_pkey: PRIMARY KEY (id)

Indexes:
- profile_directory_pkey on (id)

Who can read or change rows (row security policies):
- profile_directory: you and your connections (SELECT for {public}): ((( SELECT auth.role() AS role) = 'authenticated'::text) AND (id IN ( SELECT bb_visible_people() AS bb_visible_people)))

### `profiles` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required |  |
| name | text |  |  |
| avatar | text |  |  |
| birthday | date |  |  |
| anniversary | date |  |  |
| home_address | text |  |  |
| home_coords | jsonb |  |  |
| family_members | jsonb | required | '[]'::jsonb |
| created_at | timestamp with time zone | required | now() |
| updated_at | timestamp with time zone | required | now() |
| ranking_order | jsonb | required | '[]'::jsonb |
| account_paused | boolean | required | false |
| paused_at | timestamp with time zone |  |  |
| sharing_paused | boolean | required | false |
| contacts_access_enabled | boolean | required | true |
| ai_photo_analysis_enabled | boolean | required | true |
| deletion_requested_at | timestamp with time zone |  |  |

*Since migration 051, `birthday` and `anniversary` always hold the placeholder year 2000 (the month and day are the information), and `home_address`, `home_coords` and `family_members` are always empty. A later migration drops those three columns.*

Rules the database enforces:
- profiles_anniversary_chk: CHECK (((anniversary IS NULL) OR ((anniversary >= '1900-01-01'::date) AND (anniversary <= (CURRENT_DATE + 366)))))
- profiles_birthday_chk: CHECK (((birthday IS NULL) OR ((birthday >= '1900-01-01'::date) AND (birthday <= (CURRENT_DATE + 366)))))
- profiles_family_chk: CHECK (bb_json_array_ok(family_members, 30, 16000))
- profiles_home_coords_chk: CHECK (bb_coords_ok(home_coords))
- profiles_id_fkey: FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
- profiles_pkey: PRIMARY KEY (id)
- profiles_ranking_chk: CHECK (bb_json_array_ok(ranking_order, 10000, 500000))
- profiles_text_chk: CHECK (((char_length(name) <= 100) AND (char_length(avatar) <= 16) AND (char_length(home_address) <= 300)))

Indexes:
- profiles_pkey on (id)

Who can read or change rows (row security policies):
- profiles: owner has full access (ALL for {public}): (id = ( SELECT auth.uid() AS uid))

Triggers:
- a_forget_departing_person (BEFORE DELETE → forget_departing_person())
- audit_sharing_pause (AFTER UPDATE OF sharing_paused → audit_admin_change())
- profiles_sync_directory (AFTER INSERT OR UPDATE OF name, avatar, account_paused, sharing_paused → sync_profile_directory())

### `rate_counters` (row security on)

| column | type | | default |
|---|---|---|---|
| user_id | uuid | required |  |
| key | text | required |  |
| subject | text | required | ''::text |
| bucket | text | required |  |
| n | integer | required | 0 |
| updated_at | timestamp with time zone | required | now() |

Rules the database enforces:
- rate_counters_pkey: PRIMARY KEY (user_id, key, subject, bucket)
- rate_counters_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE

Indexes:
- rate_counters_pkey on (user_id, key, subject, bucket)

### `rate_limit_changes` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| key | text | required |  |
| changed_by | uuid |  |  |
| changed_at | timestamp with time zone | required | now() |
| old_values | jsonb |  |  |
| new_values | jsonb |  |  |

Rules the database enforces:
- rate_limit_changes_changed_by_fkey: FOREIGN KEY (changed_by) REFERENCES profiles(id) ON DELETE SET NULL
- rate_limit_changes_pkey: PRIMARY KEY (id)

Indexes:
- rate_limit_changes_pkey on (id)

### `rate_limits` (row security on)

| column | type | | default |
|---|---|---|---|
| key | text | required |  |
| label | text | required |  |
| description | text | required |  |
| windows | text | required |  |
| mode | text | required | 'refuse'::text |
| can_disable | boolean | required | true |
| enabled | boolean | required | true |
| per_hour | integer |  |  |
| per_day | integer |  |  |
| new_account_per_day | integer |  |  |
| default_per_hour | integer |  |  |
| default_per_day | integer |  |  |
| default_new_account_per_day | integer |  |  |
| sort_order | integer | required | 0 |
| updated_by | uuid |  |  |
| updated_at | timestamp with time zone | required | now() |
| days | integer |  |  |
| default_days | integer |  |  |

Rules the database enforces:
- rate_limits_days_check: CHECK (((days IS NULL) OR ((days >= 7) AND (days <= 3650))))
- rate_limits_days_shape_check: CHECK ((((windows = 'days'::text) = (days IS NOT NULL)) AND ((windows <> 'days'::text) OR ((per_hour IS NULL) AND (per_day IS NULL) AND (new_account_per_day IS NULL)))))
- rate_limits_mode_check: CHECK ((mode = ANY (ARRAY['refuse'::text, 'drop'::text])))
- rate_limits_new_account_per_day_check: CHECK (((new_account_per_day >= 1) AND (new_account_per_day <= 100000)))
- rate_limits_per_day_check: CHECK (((per_day >= 1) AND (per_day <= 100000)))
- rate_limits_per_hour_check: CHECK (((per_hour >= 1) AND (per_hour <= 100000)))
- rate_limits_pkey: PRIMARY KEY (key)
- rate_limits_updated_by_fkey: FOREIGN KEY (updated_by) REFERENCES profiles(id) ON DELETE SET NULL
- rate_limits_windows_check: CHECK ((windows = ANY (ARRAY['hour_day'::text, 'day'::text, 'day_newaccount'::text, 'days'::text])))

Indexes:
- rate_limits_pkey on (key)

Triggers:
- audit_rate_limits (AFTER UPDATE → audit_admin_change())

### `reactions` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| entry_id | uuid | required |  |
| user_id | uuid | required |  |
| kind | text | required |  |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- reactions_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE CASCADE
- reactions_kind_check: CHECK ((kind = ANY (ARRAY['love'::text, 'yum'::text, 'want'::text])))
- reactions_one_per_person: UNIQUE (entry_id, user_id)
- reactions_pkey: PRIMARY KEY (id)
- reactions_user_id_fkey: FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE

Indexes:
- reactions_entry_idx on (entry_id)
- reactions_one_per_person on (entry_id, user_id)
- reactions_pkey on (id)
- reactions_user_idx on (user_id)

Who can read or change rows (row security policies):
- reactions: change your own (UPDATE for {public}): (user_id = ( SELECT auth.uid() AS uid))
- reactions: react to an entry you can see but did not write (INSERT for {public}): ((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1 FROM entries WHERE ((entries.id = reactions.entry_id) AND (entries.owner_id <> ( SELECT auth.uid() AS uid))))) AND (NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND profiles.account_paused)))))
- reactions: take back your own (DELETE for {public}): (user_id = ( SELECT auth.uid() AS uid))
- reactions: yours, and everyone's on your own entries (SELECT for {public}): ((user_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1 FROM entries WHERE ((entries.id = reactions.entry_id) AND (entries.owner_id = ( SELECT auth.uid() AS uid))))))

Triggers:
- rate_limit_reactions (BEFORE INSERT → rate_limit_guard('reactions', 'user_id', 'id'))
- reactions_notify (AFTER INSERT OR DELETE OR UPDATE OF kind → notify_entry_reaction())

### `reports` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| reporter_id | uuid |  |  |
| reported_id | uuid |  |  |
| entry_id | uuid |  |  |
| reason | text | required |  |
| note | text |  |  |
| status | text | required | 'open'::text |
| created_at | timestamp with time zone | required | now() |
| handled_at | timestamp with time zone |  |  |
| handled_by | uuid |  |  |
| admin_note | text |  |  |

Rules the database enforces:
- reports_admin_note_check: CHECK ((char_length(admin_note) <= 500))
- reports_check: CHECK ((reporter_id IS DISTINCT FROM reported_id))
- reports_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE SET NULL
- reports_handled_by_fkey: FOREIGN KEY (handled_by) REFERENCES profiles(id) ON DELETE SET NULL
- reports_note_check: CHECK ((char_length(note) <= 500))
- reports_pkey: PRIMARY KEY (id)
- reports_reason_check: CHECK ((reason = ANY (ARRAY['spam'::text, 'harassment'::text, 'inappropriate'::text, 'other'::text])))
- reports_reported_id_fkey: FOREIGN KEY (reported_id) REFERENCES profiles(id) ON DELETE SET NULL
- reports_reporter_id_fkey: FOREIGN KEY (reporter_id) REFERENCES profiles(id) ON DELETE SET NULL
- reports_status_check: CHECK ((status = ANY (ARRAY['open'::text, 'dismissed'::text, 'actioned'::text])))

Indexes:
- reports_pkey on (id)
- reports_reporter_idx on (reporter_id, created_at DESC)
- reports_status_created_idx on (status, created_at DESC)

Who can read or change rows (row security policies):
- reports: you can file your own (INSERT for {public}): ((reporter_id = ( SELECT auth.uid() AS uid)) AND (reported_id IS NOT NULL) AND ((entry_id IS NULL) OR (EXISTS ( SELECT 1 FROM entries e WHERE (e.id = reports.entry_id)))))
- reports: you can read your own (SELECT for {public}): (reporter_id = ( SELECT auth.uid() AS uid))

Triggers:
- a_server_created_at (BEFORE INSERT → force_server_created_at())
- audit_reports (AFTER UPDATE OF status → audit_admin_change())
- reports_throttle (BEFORE INSERT → reports_throttle())

### `sender_trust` (row security on)

| column | type | | default |
|---|---|---|---|
| recipient_id | uuid | required |  |
| sender_id | uuid | required |  |
| created_at | timestamp with time zone | required | now() |

Rules the database enforces:
- sender_trust_check: CHECK ((recipient_id <> sender_id))
- sender_trust_pkey: PRIMARY KEY (recipient_id, sender_id)
- sender_trust_recipient_id_fkey: FOREIGN KEY (recipient_id) REFERENCES profiles(id) ON DELETE CASCADE
- sender_trust_sender_id_fkey: FOREIGN KEY (sender_id) REFERENCES profiles(id) ON DELETE CASCADE

Indexes:
- sender_trust_pkey on (recipient_id, sender_id)

Who can read or change rows (row security policies):
- sender_trust: you can stop trusting someone (DELETE for {public}): (recipient_id = ( SELECT auth.uid() AS uid))
- sender_trust: you see your own list (SELECT for {public}): (recipient_id = ( SELECT auth.uid() AS uid))

### `shares` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| entry_id | uuid |  |  |
| trip_id | uuid |  |  |
| shared_by | uuid | required |  |
| shared_with | uuid | required |  |
| created_at | timestamp with time zone | required | now() |
| status | text | required | 'accepted'::text |

Rules the database enforces:
- shares_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE CASCADE
- shares_pkey: PRIMARY KEY (id)
- shares_shared_by_fkey: FOREIGN KEY (shared_by) REFERENCES profiles(id) ON DELETE CASCADE
- shares_shared_with_fkey: FOREIGN KEY (shared_with) REFERENCES profiles(id) ON DELETE CASCADE
- shares_status_check: CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text])))
- shares_target_check: CHECK (((entry_id IS NOT NULL) OR (trip_id IS NOT NULL)))

Indexes:
- shares_entry_idx on (entry_id)
- shares_entry_recipient_uniq on (entry_id IS NOT NULL)
- shares_pending_created_idx on (status = 'pending'::text)
- shares_pkey on (id)
- shares_shared_by_idx on (shared_by)
- shares_shared_with_entry_idx on (shared_with, entry_id)
- shares_trip_recipient_uniq on (trip_id IS NOT NULL)

Who can read or change rows (row security policies):
- shares: only the entry owner can create a share (INSERT for {public}): ((shared_by = ( SELECT auth.uid() AS uid)) AND bb_owns_entry(entry_id) AND (NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.account_paused OR profiles.sharing_paused))))) AND (NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = shares.shared_with) AND (profiles.account_paused OR profiles.sharing_paused))))) AND (NOT bb_is_blocked_by(shared_with)))
- shares: the sharer can revoke, the recipient can remove it from (DELETE for {public}): ((shared_by = ( SELECT auth.uid() AS uid)) OR (shared_with = ( SELECT auth.uid() AS uid)))
- shares: visible to sharer and recipient (SELECT for {public}): ((shared_by = ( SELECT auth.uid() AS uid)) OR (shared_with = ( SELECT auth.uid() AS uid)))

Triggers:
- a_server_created_at (BEFORE INSERT → force_server_created_at())
- shares_notify (AFTER INSERT OR DELETE OR UPDATE OF status → notify_entry_shared())
- shares_recipient_guard (BEFORE INSERT → shares_recipient_guard())
- shares_set_status (BEFORE INSERT → shares_set_status())
- shares_throttle (BEFORE INSERT → shares_throttle())

### `trips` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| owner_id | uuid | required |  |
| name | text | required |  |
| created_at | timestamp with time zone | required | now() |
| starts_on | date |  |  |
| ends_on | date |  |  |
| city | text |  |  |

Rules the database enforces:
- trips_dates_chk: CHECK ((((starts_on IS NULL) OR ((starts_on >= '1900-01-01'::date) AND (starts_on <= '2100-12-31'::date))) AND ((ends_on IS NULL) OR ((ends_on >= '1900-01-01'::date) AND (ends_on <= '2100-12-31'::date))) AND ((starts_on IS NULL) OR (ends_on IS NULL) OR (ends_on >= starts_on))))
- trips_owner_id_fkey: FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE
- trips_pkey: PRIMARY KEY (id)
- trips_text_chk: CHECK (((char_length(name) <= 200) AND (char_length(city) <= 100)))

Indexes:
- trips_owner_idx on (owner_id)
- trips_pkey on (id)

Who can read or change rows (row security policies):
- trips: owner has full access (ALL for {public}): (owner_id = ( SELECT auth.uid() AS uid))

Triggers:
- rate_limit_trips (BEFORE INSERT → rate_limit_guard('trips', 'owner_id', 'id'))

### `user_roles` (row security on)

| column | type | | default |
|---|---|---|---|
| user_id | uuid | required |  |
| role | text | required | 'general'::text |
| granted_by | uuid |  |  |
| note | text |  |  |
| updated_at | timestamp with time zone | required | now() |

Rules the database enforces:
- user_roles_granted_by_fkey: FOREIGN KEY (granted_by) REFERENCES profiles(id) ON DELETE SET NULL
- user_roles_pkey: PRIMARY KEY (user_id)
- user_roles_role_check: CHECK ((role = ANY (ARRAY['general'::text, 'power'::text])))
- user_roles_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE

Indexes:
- user_roles_granted_by_idx on (granted_by)
- user_roles_pkey on (user_id)

Who can read or change rows (row security policies):
- user_roles: only an admin may add one (INSERT for {public}): bb_is_admin()
- user_roles: only an admin may change one (UPDATE for {public}): bb_is_admin()
- user_roles: only an admin may remove one (DELETE for {public}): bb_is_admin()
- user_roles: read your own, admins read all (SELECT for {public}): ((user_id = ( SELECT auth.uid() AS uid)) OR bb_is_admin())

Triggers:
- audit_user_roles (AFTER INSERT OR DELETE OR UPDATE → audit_admin_change())

### `wishlist` (row security on)

| column | type | | default |
|---|---|---|---|
| id | uuid | required | gen_random_uuid() |
| owner_id | uuid | required |  |
| kind | text | required | 'place'::text |
| title | text | required |  |
| place_name | text |  |  |
| recommended_by | text |  |  |
| note | text |  |  |
| status | text | required | 'open'::text |
| entry_id | uuid |  |  |
| created_at | timestamp with time zone | required | now() |
| updated_at | timestamp with time zone | required | now() |
| city | text |  |  |

Rules the database enforces:
- wishlist_entry_id_fkey: FOREIGN KEY (entry_id) REFERENCES entries(id) ON DELETE SET NULL
- wishlist_kind_check: CHECK ((kind = ANY (ARRAY['place'::text, 'dish'::text])))
- wishlist_owner_id_fkey: FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE
- wishlist_pkey: PRIMARY KEY (id)
- wishlist_status_check: CHECK ((status = ANY (ARRAY['open'::text, 'done'::text])))
- wishlist_text_chk: CHECK (((char_length(title) <= 200) AND (char_length(place_name) <= 200) AND (char_length(recommended_by) <= 200) AND (char_length(note) <= 2000) AND (char_length(city) <= 100)))

Indexes:
- wishlist_entry_idx on (entry_id)
- wishlist_owner_status_idx on (owner_id, status, created_at DESC)
- wishlist_pkey on (id)

Who can read or change rows (row security policies):
- wishlist: owner has full access (ALL for {public}): (owner_id = ( SELECT auth.uid() AS uid))

Triggers:
- rate_limit_wishlist (BEFORE INSERT → rate_limit_guard('wishlist', 'owner_id', 'id'))

## Functions

The list of functions a signed-in person can call is pinned by the test kit (the `review:` checks in `supabase/tests/harness.sql`): a new one fails the tests until it has been reviewed and added there.

### Signed-in people can ask for these (protected functions that check who is asking)

* `accept_share(entry, always)`: accept an offer someone made to me; optionally always accept this sender
* `decline_share(entry, block)`: decline an offer; optionally block the sender
* `block_user(person, kind)`: block or mute a person (private; they are not told)
* `claim_pending_invites(invite)`: turn an invitation I followed (or one sent to my confirmed email) into a waiting offer; an invitation to an email address works for that address only
* `accept_legal_terms(version, 18+, terms)`: record that I am 18 or older and agree to the current Terms and Privacy Policy
* `ai_take_slot(limit)` (also answers with the person's id and the day it counted against, migration 049): count one AI request against my daily allowance (5 a day); refuses the sixth
* `report_possible_duplicate(...)`: tell a connected person we may have logged the same meal
* `resolve_duplicate_by_removing_mine(...)`: remove my copy of a meal that duplicates a connected person's, optionally sharing theirs with me
* `bb_my_access()`: am I an admin, and what role do I have
* `bb_recommend_places(city)`: places my circle rated well in a city
* `admin_second_factor_state()`: for the admin's page: whether the second step is required, whether the admin has an authenticator app, and the session's level (answers only for people on the admin list, at any level)
* `admin_set_second_factor_required(on)`: switch the requirement on or off; needs a session that has passed the second step, and an authenticator app set up before it can be turned on (migration 047)
* `journal_digest()`: how many meals I can see and a fingerprint of all their content, so a page can tell whether its saved copy of my journal is still current (runs as me, not with special rights; migration 045)

### Helpers the row rules use (callable, but they only answer about the asker)

* `bb_can_see_person(person)`: may I see this person (kept for rules that still use it)
* `bb_visible_people()`: the set of people I may see: me, my connections, people waiting on me, people I blocked or muted, people I always accept; never anyone who blocked me
* `bb_owns_entry(entry)`: is this entry mine
* `bb_is_blocked_by(person)`: did this person block me
* `bb_is_admin()`: am I an admin
* `bb_photos_within_cap()`: is my photo storage under its cap
* `bb_norm_place / bb_places_alike / bb_coords_ok / bb_json_array_ok / bb_text_array_ok`: plain checks and text-cleaning functions with no data access
* `current_legal_version() / current_legal_min_age()`: the version of the Terms people agree to, and the minimum age (18)

### Admin only (each one checks bb_is_admin() inside; anyone else gets nothing or an error)

* `admin_overview / admin_people / admin_weekly / admin_pages / admin_funnel / admin_retention / admin_sharing`: the numbers on the Insights page
* `admin_list_reports / admin_resolve_report`: what people reported, and dismiss it or pause the reported person's sharing
* `admin_list_roles / admin_set_role`: who is an admin or power user; change a role
* `admin_list_rate_limits / admin_set_rate_limit / admin_set_expiry / admin_reset_rate_limit / admin_rate_limit_changes`: the speed limits and expiry settings, changing them, and the history
* `admin_last_job_runs`: the daily account-deletion run log
* `admin_abuse_signals`: what looks like a script or a bad actor right now
* `admin_list_blocked_domains / admin_block_email_domain / admin_unblock_email_domain`: the throw-away-mail list
* `admin_list_audit_log`: what admins did, newest first

### Only the server can call these (the scheduler and the deletion function; closed to the app)
* `ai_give_back_slot(user, day)`: takes one AI request back off a person's count for a day (never below zero); only the AI helper's server function calls it, and only when Google failed (migration 049)

* `verify_cron_secret / call_deletion_sweep`: check the scheduler's secret; start the daily account-deletion run
* `orphan_photo_paths(age, limit, force)`: stored files no entry points to (for the daily clean-up), with a circuit breaker
* `pending_upload_checks(min age, limit) / upload_check_current(file, version) / record_upload_check(...) / prune_upload_checks() / call_upload_check()`: the upload check's list of files nobody has looked at (or that changed since), the "is this still the version I read" question, the record of what was done, the tidy-up, and the ten-minute job that starts the check (migration 057)
* `prune_page_views(keep, batch)`: delete old page views (not scheduled yet)
* `expire_old_invitations_and_offers()`: remove invitations and waiting offers older than their limits
* `bb_rate_take / bb_waiting_alive`: the speed-limit counter; whether a waiting offer or invitation is still alive
* `email_domain_blocked(email)`: the check the sign-up service makes

### Triggers (run by the database itself when rows change)

* `handle_new_user`: make a profile when a person signs up
* `legal_signup_guard / legal_signup_record`: refuse a sign-up without the age and Terms confirmation; record it
* `email_signup_guard`: refuse a throw-away email address at sign-up or email change
* `shares_set_status / shares_recipient_guard / shares_throttle`: a new share is always an offer (or accepted if the sender is trusted); refuse a paused recipient; speed limits
* `rate_limit_guard / invites_throttle / reports_throttle`: speed limits on entries, events, invitations, reports and the rest
* `force_server_created_at`: the time on a new share, invitation or report is the database's, never the app's
* `notify_entry_shared / notify_entry_reaction / blocks_after_delete`: write the notifications; restore a waiting request when a block is lifted
* `sync_profile_directory`: keep the directory copy of name and avatar
* `forget_departing_person`: when a person is erased, remove notifications that carry their name from other people's inboxes
* `audit_admin_change / audit_log_append_only`: write one audit row per admin action; refuse any edit or delete of the log
* `minimise_profile_details()`, `minimise_entry_details()`: keep a birthday and an anniversary at month and day only (year 2000), keep the home address, its position and the family list empty, and keep a meal from pointing at a saved family member (migration 051; they replaced the family-table functions of 046)

## Storage

One bucket, `photos` (private). A file's path is `<person id>/<entry id>/<file>`. The owner can manage their own files; a connected
person can read a file only while an accepted share of that entry exists and they have not been blocked. Files of entries that no
longer exist are removed by the daily clean-up after 3 days.

Every file is also checked by what it really is (the first bytes, not the type the uploader declared) by the upload check, every ten minutes: a file that is none of the allowed kinds is removed, a JPEG or PNG carrying hidden details (Exif, GPS, XMP, IPTC, comments, text, anything after the end of the picture) is rewritten without them (the picture's own bytes are copied untouched; a JPEG keeps its rotation flag), and HEIC is checked but not cleaned. See `supabase/functions/check-uploads/core.mjs`.

## How this file is made

The tables section comes from catalog queries on the beta stage (columns, constraints, indexes, policies, triggers per table); the
function descriptions are written by hand. `supabase/ci/structure_fingerprint.sql` and `scripts/compare_structure.py` check that
beta and production have the same structure. When a migration changes a table or function, update this file in the same change.
