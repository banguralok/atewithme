# Scale test results (audit item 8.4)

Run on the **beta stage** on 2026-10-22 with `select test_harness.scale_test(people, entries, extra_for_one_heavy_person);`
(`supabase/tests/scale_test.sql`). Each run builds everything inside one call and rolls it back. Times are what the database took,
as the signed-in person, with the same row rules the app uses. They do not include the network, the browser, photo files or
many people at once (see "Not covered").

| What | 1,500 people, 25k entries (before the fixes) | 3,000 people, 48k entries (before) | 3,000 / 48k (after 043, 044) | **5,000 people, 100k entries (after)** | Budget |
|---|---|---|---|---|---|
| Journal list, an ordinary person | 2 ms | 3 ms | 3 ms | 35 ms | 300 ms |
| Journal list, one person with 8,000 to 15,000 entries | 8 ms | 11 ms | 11 ms | 45 ms (5 MB) | 4,000 ms |
| Who can I find (connections-only directory) | 284 ms | **511 ms (over)** | 2.4 ms | 45 ms | 300 ms |
| Look-alike meals among connections | 449 ms | **869 ms (over)** | 4.4 ms | 24 ms | 500 ms |
| Place recommendations (recomputed every request) | 56 ms | 96 ms | 99 ms | 177 ms | 1,500 ms |
| Journal digest (the question every page asks before it downloads; migration 045) | not built | not built | not built | 15 ms ordinary, **397 ms** for 15,000 entries | 100 ms / 1,500 ms |
| Saving one entry (all triggers) | 8 ms | 10 ms | 7 ms | 43 ms | 100 ms |
| Admin: Did they come back? (retention) | **18,806 ms (over)** | not run | 51 ms | 97 ms | 4,000 ms |
| Admin: person by person | 42 ms | 75 ms | 74 ms | 155 ms | 6,000 ms |
| Admin: overview, week, pages, funnel, sharing, abuse, audit | each under 110 ms | each under 110 ms | each under 110 ms | each under 280 ms | 500-3,000 ms |
| Unclaimed files list | 4 ms | 9 ms | 4 ms | 33 ms | 2,000 ms |

## What it found and what was done

* **admin_retention** was the worst: every person scanned all activity twice, so the cost grew as people times activity (18.8 s at 1,500
  people; it would have timed out at 5,000). Rewritten in migration 043 to one pass; the numbers are identical (the old formula is
  written into the test kit and compared on people around every limit).
* **The connections directory** asked "is this person a connection?" for every person in the whole app, for every person who asked
  (about 0.17 ms per person in the app: 17 s at 100,000). Migration 044 finds the asker's connections once. The result for every
  person in a randomised web is identical to the old rule (tests/harness.sql, 044).
* **The look-alike view** did the same per entry (869 ms at 48k entries). Same migration, same kind of proof.
* Everything else was already inside its budget at the plan's size (about 5,000 people and 100,000 entries).

## Where the next limits are (not hit yet)

* **The whole journal is loaded into the browser** (audit 2.10). One person with 15,000 entries is about 5 MB of rows, 45 ms in the
  database; the browser, not the database, is what would struggle. Real journals are a few hundred to a few thousand entries.
* **Place recommendations** grow with total entries (177 ms at 100,000). Fine to about 500,000 before it needs a stored summary (audit 4.10).
* **Page views** grow without limit until pruned (`public.prune_page_views`, not scheduled until the retention decision, audit 3.9).

## Not covered (needs the paid plan or real devices)

* Many people at the same time through the real web address: connection limits (the free plan allows about 60), Storage's
  "too many connections" when photos load together (audit 5.8), the daily download allowance (5.6).
* A real phone's memory and speed with a large journal (2.10).
* Real photo files (this test makes none).
