-- ============================================================
-- Scale test for the BETA STAGE project only (audit item 8.4: "never tested at scale").
--
-- Needs the test kit (supabase/tests/harness.sql) installed first: it uses test_harness.assert_beta() and as_user().
-- Install: run this whole file on the beta stage, then:
--   select test_harness.scale_test(3000, 40000, 8000);     -- people, entries spread over them, extra entries for ONE heavy person
-- Everything is created inside the call and rolled back at the end: nothing is kept. Beta's free plan has a 500 MB limit and
-- the platform stops a statement after 120 seconds, so the sizes above are what fits in one call; the lines the test prints
-- say how the cost grows, which is what matters (the cost per person and per query is the thing to read, not the total).
--
-- What it measures, as real people (the same roles and row-level rules the app uses):
--   the journal list for an ordinary person and for a person with thousands of entries, the shares and notifications lists,
--   the place recommendations, the admin pages, the unclaimed-files list, saving one entry (all its triggers), and the
--   invitation claim. Each line is PASS when it is inside its budget and FAIL when it is not; the budgets are in the lines
--   below with the reason for each.
-- ============================================================

create or replace function test_harness.timed(p_uid uuid, p_role text, p_sql text, p_label text, p_budget_ms int) returns text
language plpgsql as $t$
declare
  t0 timestamptz := clock_timestamp();
  v text;
  ms numeric;
begin
  v := test_harness.as_user(p_uid, p_role, p_sql);
  ms := round(extract(epoch from clock_timestamp() - t0) * 1000, 1);
  return case when v like 'ERR:%' then 'FAIL  ' else case when ms <= p_budget_ms then 'PASS  ' else 'FAIL  ' end end
      || p_label || ' | ' || ms || ' ms (budget ' || p_budget_ms || ' ms) result=' || coalesce(v, 'NULL') || E'\n';
end
$t$;

create or replace function test_harness.scale_test(p_users int default 3000, p_entries int default 40000, p_heavy int default 8000) returns text
language plpgsql as $s$
declare
  v_rep   text := E'--- scale test: ' || p_users || ' people, ' || p_entries || ' entries, +' || p_heavy || E' for one heavy person ---\n';
  t0      timestamptz;
  u1      uuid;        -- an ordinary person
  heavy   uuid;        -- the person with thousands of entries
  adm     uuid;        -- an admin
  v_n     bigint;
  v_size  text;
begin
  perform test_harness.assert_beta();
  begin
    set local statement_timeout = '115s';
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);

    -- ---------- the data ----------
    t0 := clock_timestamp();
    create temp table t_su (n int primary key, id uuid not null);
    insert into t_su select g, ('d0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, p_users) g;
    insert into auth.users (id, email, created_at) select id, 'scale' || n || '@scale-test.example', now() - make_interval(mins => n) from t_su;
    v_rep := v_rep || 'INFO  people created in ' || round(extract(epoch from clock_timestamp() - t0)::numeric, 1) || E' s\n';

    t0 := clock_timestamp();
    insert into public.entries (owner_id, status, food, place_name, place_address, city, country, cuisine, rating, ate_on, reflection, reason, companion_names, updated_at)
      select u.id, 'complete', 'dish ' || g, 'place ' || (g % 400), (g % 90) || ' Main Street', 'City ' || (g % 40), 'Country ' || (g % 6), 'cuisine ' || (g % 14), 1 + (g % 5),
             current_date - (g % 900), repeat('What a lovely meal, ', 6), 'a birthday', 'Mom, Dad', now() - make_interval(mins => g)
        from generate_series(1, p_entries) g join t_su u on u.n = 1 + (g % p_users);
    select id into heavy from t_su where n = 1;
    insert into public.entries (owner_id, status, food, place_name, city, country, cuisine, rating, ate_on, reflection, updated_at)
      select heavy, 'complete', 'heavy dish ' || g, 'place ' || (g % 600), 'City ' || (g % 40), 'Country ' || (g % 6), 'cuisine ' || (g % 14), 1 + (g % 5),
             current_date - (g % 1500), repeat('A long story about this meal, ', 5), now() - make_interval(mins => g + 100000)
        from generate_series(1, p_heavy) g;
    v_rep := v_rep || 'INFO  entries created in ' || round(extract(epoch from clock_timestamp() - t0)::numeric, 1) || E' s (every trigger on the table ran for each)\n';

    t0 := clock_timestamp();
    insert into public.shares (entry_id, shared_by, shared_with, status)
      select e.id, e.owner_id, p.id, 'accepted'
        from (select id, owner_id, row_number() over (order by id) rn from public.entries where owner_id in (select id from t_su)) e
        join t_su p on p.n = 1 + ((e.rn * 7) % p_users)
       where e.rn % 5 = 0 and p.id <> e.owner_id;
    insert into public.notifications (user_id, type, message)
      select u.id, 'reaction', 'A reaction ' || g from t_su u, generate_series(1, 5) g;   -- not a nudge: only one nudge of a kind may exist per person
    insert into public.events (user_id, name, props, created_at)
      select u.id, 'page_view', jsonb_build_object('page', 'entries.html'), now() - make_interval(mins => g * 37)
        from t_su u, generate_series(1, 20) g;
    select count(*) into v_n from public.shares where shared_by in (select id from t_su);
    v_rep := v_rep || 'INFO  ' || v_n || ' shares, ' || (p_users * 5) || ' notifications and ' || (p_users * 20) || ' page views created in '
      || round(extract(epoch from clock_timestamp() - t0)::numeric, 1) || E' s\n';
    analyze public.entries; analyze public.shares; analyze public.notifications; analyze public.events;

    select id into u1 from t_su where n = 2;
    select id into adm from t_su where n = 3;
    insert into public.admins (user_id) values (adm);
    select pg_size_pretty(pg_total_relation_size('public.entries')) into v_size;
    v_rep := v_rep || 'INFO  the entries table with its indexes is now ' || v_size || E'\n';

    -- ---------- what people do ----------
    -- the app loads a person's whole journal in one request, so these are the numbers that decide whether the pages feel fast
    v_rep := v_rep
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from (select * from public.entries order by updated_at desc) s$q$,
           'journal list, an ordinary person (own entries + shared with them)', 300)
      || test_harness.timed(heavy, 'authenticated', $q$select count(*)::text from (select * from public.entries order by updated_at desc) s$q$,
           'journal list, the person with thousands of entries', 4000)
      || test_harness.timed(heavy, 'authenticated', $q$select (sum(pg_column_size(e.*)) / 1024 / 1024)::text || ' MB' from public.entries e$q$,
           'the size of that person''s journal as the browser receives it (rows only)', 4000)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.journal_digest()$q$,
           'journal digest, an ordinary person (the question every page asks before it downloads, migration 045)', 100)
      || test_harness.timed(heavy, 'authenticated', $q$select count(*)::text from public.journal_digest()$q$,
           'journal digest, the person with thousands of entries', 1500)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.shares$q$, 'shares list, an ordinary person', 100)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.notifications$q$, 'notifications list', 100)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.profile_directory$q$, 'who can I find (connections-only directory)', 300)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.bb_recommend_places('City 1')$q$, 'place recommendations for a city (4.10: recomputed on every request)', 1500)
      || test_harness.timed(heavy, 'authenticated', $q$select count(*)::text from public.bb_recommend_places('City 1')$q$, 'place recommendations, the heavy person', 3000)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.entry_signatures$q$, 'look-alike meals among connections (the one owner-rights view)', 500)
      || test_harness.timed(u1, 'authenticated', $q$select count(*)::text from public.events where created_at > now() - interval '7 days'$q$, 'own page views (analytics read)', 200);

    -- saving one entry runs every trigger on the table; this is the cost of a normal save
    v_rep := v_rep || test_harness.timed(u1, 'authenticated',
      $q$with i as (insert into public.entries (owner_id, status, food, place_name, rating, ate_on) values (auth.uid(), 'complete', 'one more dish', 'place 3', 4, current_date) returning 1) select count(*)::text from i$q$,
      'saving one entry (all triggers)', 100);

    -- ---------- the admin ----------
    v_rep := v_rep
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_overview()$q$, 'admin: overview', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_people()$q$, 'admin: person by person (' || p_users || ' people)', 6000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_weekly()$q$, 'admin: week by week', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_pages()$q$, 'admin: pages', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_funnel()$q$, 'admin: funnel', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_retention()$q$, 'admin: retention', 4000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_sharing()$q$, 'admin: sharing', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_abuse_signals()$q$, 'admin: signs of abuse', 3000)
      || test_harness.timed(adm, 'authenticated', $q$select count(*)::text from public.admin_list_audit_log(100)$q$, 'admin: audit log', 500);

    -- ---------- the nightly work ----------
    v_rep := v_rep
      || test_harness.timed(null, 'service_role', $q$select count(*)::text from public.orphan_photo_paths(interval '3 days', 200, true)$q$, 'unclaimed files list (against all photo files on beta)', 2000)
      || test_harness.timed(null, 'service_role', $q$select public.prune_page_views(interval '30 days')::text$q$, 'pruning old page views (none are old here)', 2000);

    raise exception 'UNDO_SCALE';
  exception when others then
    if sqlerrm <> 'UNDO_SCALE' then
      v_rep := v_rep || 'FAIL  scale test crashed: ' || sqlerrm || E'\n';
    end if;
  end;
  return v_rep;
end
$s$;

revoke all on function test_harness.timed(uuid, text, text, text, int) from public, anon, authenticated;
revoke all on function test_harness.scale_test(int, int, int) from public, anon, authenticated;
