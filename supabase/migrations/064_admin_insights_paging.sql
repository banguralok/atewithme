-- ============================================================
-- Admin Insights, read a page at a time (owner's request 2026-12-05; design: ADMIN_INSIGHTS_DESIGN.md)
--
-- Today the admin page asks for whole lists: every person twice (admin_people, admin_list_roles), the latest 200 reports, the last 100
-- audit rows, every week since launch. That is invisible with 30 accounts and heavy with 5,000, and it ran on every sign-in. This adds
-- FIVE read-only functions the page can call a section at a time. Nothing in any table changes, and the old functions stay exactly as
-- they are, so the page that is live today keeps working until the new page replaces it (a later migration drops the old ones).
--
--   admin_people_page(after_created, after_id, q, limit)   one row per person, newest first, 25 at a time. It replaces BOTH old people
--                                                          lists: name, joined, account state, admin badge, entries, days opened,
--                                                          % pure remember, last seen. The per-person numbers are worked out only for the
--                                                          rows on the page, not for everyone.
--   admin_audit_page(after_at, after_id, limit)            what admins did, newest first.
--   admin_reports_page(after_open, after_at, after_id, limit)   reports, open ones first (as the old list), then newest first.
--   admin_weekly_recent(weeks)                             the last N weeks (default 12), newest first, and whether older weeks exist.
--   admin_attention_counts()                               four numbers for the Overview: open reports, signs of abuse, accounts whose
--                                                          30 days are up, accounts counting down.
--
-- How the paging works.
--  * Keyset, not offset: a page is "the rows after this one", given as the last row's sort key plus its id. A deep page costs the same as
--    the first, and a person joining while the admin browses never makes a row repeat or vanish. The caller passes the cursor back exactly
--    as it was returned (full microseconds); a half cursor (one part without the other) returns nothing rather than guessing.
--  * The database decides the size: the limit is clamped to 1..100, one extra row is read to know whether there is a next page, and every
--    row carries has_more. There is no total count (it would scan the table on every page).
--  * Search by name on the people list is a plain prefix match, case-blind; % and _ are ordinary characters in it (starts_with, not LIKE).
--
-- Safety. Every function is security definer, pins an empty search_path, asks public.bb_is_admin() first (so a person who is not an admin,
-- or an admin whose second step is required and not passed, gets no rows), and is closed to the signed-out (revoke from public, anon; grant
-- to authenticated), exactly like the functions they sit beside. They return what the old ones return, plus the row's own id and exact
-- time for the cursor, plus an account state (active / paused / deleting) on the people list. No entry, photo, place or email is reachable.
-- The reviewed list of special-permission functions in supabase/tests/harness.sql gains these five names.
--
-- Tests: the 064 block of supabase/tests/harness.sql (beta stage only).
-- UNDO (nothing else depends on them yet):
--   drop function if exists public.admin_people_page(timestamptz, uuid, text, integer);
--   drop function if exists public.admin_audit_page(timestamptz, bigint, integer);
--   drop function if exists public.admin_reports_page(boolean, timestamptz, uuid, integer);
--   drop function if exists public.admin_weekly_recent(integer);
--   drop function if exists public.admin_attention_counts();
-- ============================================================

-- ---------- people ----------
create or replace function public.admin_people_page(
  p_after_created timestamptz default null,
  p_after_id uuid default null,
  p_q text default null,
  p_limit integer default 25)
returns table (
  user_id uuid, name text, joined_at timestamptz, is_admin boolean, account_state text,
  entries bigint, first_entry date, last_entry date,
  days_opened bigint, days_opened_without_logging bigint, pct_pure_remember numeric, last_seen date,
  has_more boolean)
language sql stable security definer set search_path = ''
as $$
  with lim as (select greatest(1, least(coalesce(p_limit, 25), 100)) as n),
  page as (
    select p.id, p.name, p.created_at, p.account_paused, p.deletion_requested_at
      from public.profiles p
     where public.bb_is_admin()
       and ((p_after_created is null and p_after_id is null)
            or (p_after_created is not null and p_after_id is not null and (p.created_at, p.id) < (p_after_created, p_after_id)))
       and (nullif(btrim(p_q), '') is null or starts_with(lower(coalesce(p.name, '')), lower(left(btrim(p_q), 100))))
     order by p.created_at desc, p.id desc
     limit (select n + 1 from lim)
  ),
  numbered as (
    select g.*, row_number() over (order by g.created_at desc, g.id desc) as rn from page g
  )
  select n.id,
         n.name,
         n.created_at,
         exists (select 1 from public.admins a where a.user_id = n.id),
         case when n.deletion_requested_at is not null then 'deleting' when n.account_paused then 'paused' else 'active' end,
         coalesce(es.c, 0),
         es.first_at,
         es.last_at,
         coalesce(ds.opened, 0),
         coalesce(ds.not_logged, 0),
         round(100.0 * coalesce(ds.not_logged, 0) / nullif(coalesce(ds.opened, 0), 0), 0),
         (select max(ev.created_at)::date from public.events ev where ev.user_id = n.id),
         (select count(*) from page) > (select lim.n from lim)
    from numbered n
    left join lateral (
      select count(*) as c, min(e.created_at)::date as first_at, max(e.created_at)::date as last_at
        from public.entries e where e.owner_id = n.id
    ) es on true
    left join lateral (
      select count(*) as opened,
             count(*) filter (where not exists (
               select 1 from public.entries e2 where e2.owner_id = n.id and e2.created_at::date = od.d)) as not_logged
        from (select distinct ev.created_at::date as d from public.events ev where ev.user_id = n.id and ev.name = 'session_start') od
    ) ds on true
   where n.rn <= (select lim.n from lim)
   order by n.rn
$$;
revoke all on function public.admin_people_page(timestamptz, uuid, text, integer) from public, anon;
grant execute on function public.admin_people_page(timestamptz, uuid, text, integer) to authenticated;

-- ---------- what admins did ----------
create or replace function public.admin_audit_page(
  p_after_at timestamptz default null,
  p_after_id bigint default null,
  p_limit integer default 25)
returns table (id bigint, at timestamptz, actor uuid, actor_name text, action text, subject text, detail jsonb, has_more boolean)
language sql stable security definer set search_path = ''
as $$
  with lim as (select greatest(1, least(coalesce(p_limit, 25), 100)) as n),
  page as (
    select l.id, l.at, l.actor, l.action, l.subject, l.detail
      from public.admin_audit_log l
     where public.bb_is_admin()
       and ((p_after_at is null and p_after_id is null)
            or (p_after_at is not null and p_after_id is not null and (l.at, l.id) < (p_after_at, p_after_id)))
     order by l.at desc, l.id desc
     limit (select n + 1 from lim)
  ),
  numbered as (
    select g.*, row_number() over (order by g.at desc, g.id desc) as rn from page g
  )
  select n.id, n.at, n.actor, nullif(btrim(p.name), ''), n.action, n.subject, n.detail,
         (select count(*) from page) > (select lim.n from lim)
    from numbered n
    left join public.profiles p on p.id = n.actor
   where n.rn <= (select lim.n from lim)
   order by n.rn
$$;
revoke all on function public.admin_audit_page(timestamptz, bigint, integer) from public, anon;
grant execute on function public.admin_audit_page(timestamptz, bigint, integer) to authenticated;

-- ---------- reports: open ones first, then newest first ----------
create or replace function public.admin_reports_page(
  p_after_open boolean default null,
  p_after_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 25)
returns table (id uuid, created_at timestamptz, status text, reason text, note text,
               reporter_id uuid, reporter_name text, reported_id uuid, reported_name text,
               entry_id uuid, handled_at timestamptz, admin_note text, has_more boolean)
language sql stable security definer set search_path = ''
as $$
  with lim as (select greatest(1, least(coalesce(p_limit, 25), 100)) as n),
  page as (
    select r.id, r.created_at, r.status, r.reason, r.note, r.reporter_id, r.reported_id, r.entry_id, r.handled_at, r.admin_note,
           (r.status = 'open') as is_open
      from public.reports r
     where public.bb_is_admin()
       and ((p_after_open is null and p_after_at is null and p_after_id is null)
            or (p_after_open is not null and p_after_at is not null and p_after_id is not null
                and ((r.status = 'open'), r.created_at, r.id) < (p_after_open, p_after_at, p_after_id)))
     order by (r.status = 'open') desc, r.created_at desc, r.id desc
     limit (select n + 1 from lim)
  ),
  numbered as (
    select g.*, row_number() over (order by g.is_open desc, g.created_at desc, g.id desc) as rn from page g
  )
  select n.id, n.created_at, n.status, n.reason, n.note,
         n.reporter_id, coalesce(rp.name, 'Someone'), n.reported_id, coalesce(dp.name, 'A removed account'),
         n.entry_id, n.handled_at, n.admin_note,
         (select count(*) from page) > (select lim.n from lim)
    from numbered n
    left join public.profiles rp on rp.id = n.reporter_id
    left join public.profiles dp on dp.id = n.reported_id
   where n.rn <= (select lim.n from lim)
   order by n.rn
$$;
revoke all on function public.admin_reports_page(boolean, timestamptz, uuid, integer) from public, anon;
grant execute on function public.admin_reports_page(boolean, timestamptz, uuid, integer) to authenticated;

-- ---------- week by week: the last N weeks only ----------
create or replace function public.admin_weekly_recent(p_weeks integer default 12)
returns table (week date, people_opened bigint, sessions bigint, entries bigint, has_older boolean)
language sql stable security definer set search_path = ''
as $$
  with span as (
    select (date_trunc('week', now()) - make_interval(weeks => greatest(1, least(coalesce(p_weeks, 12), 520)) - 1))::timestamptz as since
  ),
  opened as (
    select date_trunc('week', ev.created_at)::date as week, count(distinct ev.user_id) as people_opened, count(*) as sessions
      from public.events ev, span
     where ev.name = 'session_start' and ev.created_at >= span.since
     group by 1
  ),
  made as (
    select date_trunc('week', e.created_at)::date as week, count(*) as entries
      from public.entries e, span
     where e.created_at >= span.since
     group by 1
  ),
  older as (
    select exists (select 1 from public.events ev, span where ev.name = 'session_start' and ev.created_at < span.since)
        or exists (select 1 from public.entries e, span where e.created_at < span.since) as has_older
  )
  select coalesce(o.week, m.week), coalesce(o.people_opened, 0), coalesce(o.sessions, 0), coalesce(m.entries, 0), (select older.has_older from older)
    from opened o
    full outer join made m on m.week = o.week
   where public.bb_is_admin()
   order by 1 desc
$$;
revoke all on function public.admin_weekly_recent(integer) from public, anon;
grant execute on function public.admin_weekly_recent(integer) to authenticated;

-- ---------- the Overview's "needs a look" numbers ----------
-- "Due" means the 30 days are up and the next daily run erases the account (the same rule as supabase/functions/run-scheduled-deletions).
create or replace function public.admin_attention_counts()
returns table (open_reports bigint, abuse_signals bigint, deletions_due bigint, deletions_counting_down bigint)
language sql stable security definer set search_path = ''
as $$
  select (select count(*) from public.reports r where r.status = 'open'),
         (select count(*) from public.admin_abuse_signals()),
         (select count(*) from public.profiles p where p.deletion_requested_at < now() - interval '30 days'),
         (select count(*) from public.profiles p where p.deletion_requested_at >= now() - interval '30 days')
   where public.bb_is_admin()
$$;
revoke all on function public.admin_attention_counts() from public, anon;
grant execute on function public.admin_attention_counts() to authenticated;
