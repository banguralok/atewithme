# Admin Insights: one menu item per report, paged, loaded on demand

Design, 2026-12-05. Not built. Owner's ask: every insight in its own menu item, paginated, so signing in as admin does not fetch everything.

## The problem today

`insights.html` is one long page. On every sign-in and every pull-to-refresh it runs about 12 requests at once:

| Call | Size as the user count grows |
| --- | --- |
| `admin_overview`, `admin_retention`, `admin_funnel`, `admin_pages`, `admin_sharing`, `admin_abuse_signals`, `admin_last_job_runs` | small and fixed (a handful of rows each) |
| `admin_people` ("Person by person") | **one row per person, no limit** |
| `admin_list_roles` ("People") | **one row per person, no limit**, the same people again |
| `admin_weekly` | one row per week since launch, never trimmed |
| `admin_list_reports` | the latest 200, open first, with no way to see older ones |
| `admin_list_audit_log` | last 100, no way to see older ones |

With 30 accounts this is invisible. With 5,000 it is two 5,000-row downloads plus aggregate queries over the whole entries table, every time the admin opens the page, to look at one number.

## Design

### 1. A section bar, one section at a time

Keep the top nav as it is (Insights, Limits). Inside Insights, add a bar of sections that scrolls sideways on a phone. Each is a hash route (`insights.html#people`) so refresh, back and bookmarks work, and a section fetches its data **only when it is opened**.

| Section | Holds | Loads when opened |
| --- | --- | --- |
| **Overview** (default) | the 6 headline tiles and three "needs attention" badges: open reports, abuse signs, accounts due for erasure | `admin_overview` + `admin_attention_counts` (2 small calls) |
| **Growth** | "Did they come back?", "Where people fall out", "Week by week" (last 12 weeks, "older" button) | retention, funnel, weekly |
| **People** | one table replacing both "People" and "Person by person": name, joined, entries, last seen, days opened, % pure remember; search by name | one page of 25 |
| **Usage** | "Which pages earn their place", "Is Share being used?" | pages, sharing |
| **Safety** | Reports (open ones first) and signs of abuse | one page of reports + abuse signals |
| **Accounts** | pending deletions, preview, process, last run | last-run log only; the sweep runs on a button |
| **Audit** | what admins did | one page of 25 |
| **Security** | admin second step (2FA) | its own state call |

The Overview badges tell the admin which other section needs a look, so nobody has to open all eight.

### 2. Paging that stays fast

- **Keyset, not offset.** Each page returns up to 25 rows after a cursor (the last row's sort key and id). Page 400 costs the same as page 1; offsets get slower with depth and skip or repeat rows when new people join mid-browse.
- **The server decides the size.** Every paged function takes `p_limit` and clamps it (`least(greatest(p_limit,1),100)`), asks for one extra row to know whether there is a next page, and returns `has_more`. A "Load more" button appends the next page; it never refetches earlier ones.
- **No total counts per page.** The totals already sit on the Overview tiles; counting per page would scan the table each time.
- **Search** on People is a name prefix match and is part of the same call.

### 3. Fewer repeat fetches

- A section's result is kept in `sessionStorage` for 60 seconds, so switching tabs back and forth costs nothing. Each section shows "Updated 2 min ago" and a Refresh button.
- Pull-to-refresh refreshes only the open section.
- Errors stay inside the section that failed (the page already does this for some reports; it becomes the rule).

### 4. Database (read-only functions, migration 064, beta first)

All `security definer`, `set search_path = public, pg_temp`, admin-only like the existing ones (and refusing anon), no table changes:

- `admin_people_page(p_after_joined timestamptz, p_after_id uuid, p_q text, p_limit int)` replaces `admin_people` + `admin_list_roles` for the table (the role switch stays on the existing function).
- `admin_audit_page(p_after_at timestamptz, p_after_id bigint, p_limit int)` (the existing function keeps its 100-row call for compatibility).
- `admin_reports_page(p_status text, p_after_at timestamptz, p_after_id uuid, p_limit int)`.
- `admin_weekly(p_weeks int default 12)` (today it has no parameter).
- `admin_attention_counts()` returns three numbers.
- Tests added to `supabase/tests/harness.sql`: a non-admin and signed-out are refused, `p_limit` is clamped, a cursor never repeats or skips a row, `has_more` is right at the last page.

The old unbounded functions stay until the new page is live, then are dropped in a later migration.

### 5. When the aggregates themselves get heavy (not now)

The headline numbers read the whole entries and activity tables. That is fine for thousands of people. If `admin_overview` passes about 300 ms, add one `admin_daily_rollup` table filled by a nightly job (same pattern as the account-erasure schedule) and read the Growth and Usage numbers from it; the Refresh button would still compute live. Not needed for launch; the section split makes it a one-function change later.

## What changes in code

- `insights.html`: the section bar and one container per section (the existing markup is regrouped, not rewritten).
- `js/insights.js`: split into a small router plus one loader per section; a shared `pagedTable()` helper (rows, cursor, "Load more", empty and error states) and a `cached()` helper.
- `css/style.css`: the section bar (horizontal scroll, 44 px tap targets, visible focus).
- Accessibility: `role="tablist"` with arrow-key movement, `aria-live` on "Load more" results, the same focus order as today.
- Tests: pure helpers (cursor handling, cache expiry) in `tests/`; the demo harness shows each section.

## Order of work and cost

1. Migration 064 and its harness tests, on beta (about half a day).
2. Front end split, router, paged helper (about a day).
3. Check on the demo build at phone width, then beta; deploy with the next release (database first, then code).

Admin-only: no one else sees it, and the Overview + Security sections alone make sign-in cheap on day one. If time before Dec 11 is short, steps 1 and 2 can ship in the first release after launch without anyone noticing.
