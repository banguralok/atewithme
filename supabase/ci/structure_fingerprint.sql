-- The shape of a Supabase project's database, as one piece of JSON, for comparing two projects (beta and production) before a
-- release (audit item 14.4). Read-only: it only looks at the catalogs. It contains no row data, no secrets and no function
-- bodies, only a short fingerprint of each body (comments, spacing and the spaces around brackets and commas are ignored; the comment pattern is written -{2} so this file also passes the production guard, which would read a literal double dash as the start of a comment, so a function written with different
-- layout on the two projects still compares equal; a changed word does not).
--
--   1. Run this file on the beta stage, save the single result value as beta.json.
--   2. Run it on production (read-only queries are allowed there), save it as prod.json.
--   3. python3 scripts/compare_structure.py beta.json prod.json
--
-- Differences you expect: migrations that passed beta and are waiting for the deploy (scripts/release_status.py lists them),
-- and the beta-only test kit (schema test_harness) and masked test data, which the comparison leaves out. Anything else is drift.
select jsonb_pretty(jsonb_build_object(
  'tables', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select c.relname || ' [rls=' || c.relrowsecurity || ',force=' || c.relforcerowsecurity || ']' as x
       from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')) t),
  'columns', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end
            || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') as x
       from pg_attribute a join pg_class c on c.oid = a.attrelid and c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attnum > 0 and not a.attisdropped) t),
  'constraints', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) as x from pg_constraint
      where connamespace = 'public'::regnamespace) t),
  'indexes', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select tablename || ' ' || indexdef as x from pg_indexes where schemaname = 'public') t),
  'policies', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || roles::text || ' using=' || coalesce(qual, '-') || ' check=' || coalesce(with_check, '-') as x
       from pg_policies where schemaname in ('public', 'storage')) t),
  'triggers', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select pg_get_triggerdef(t.oid) as x from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
      where not t.tgisinternal and (c.relnamespace = 'public'::regnamespace or (c.relnamespace = 'auth'::regnamespace and c.relname = 'users'))) t),
  'functions', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') definer=' || p.prosecdef || ' volatility=' || p.provolatile::text
            || ' config=' || coalesce(p.proconfig::text, '-') || ' body=' || left(md5(regexp_replace(regexp_replace(regexp_replace(p.prosrc, '-{2}[^\n]*', '', 'g'), '\s+', ' ', 'g'), '\s*([(),;])\s*', '\1', 'g')), 12)
            || ' can_call=' || coalesce((select string_agg(r, ',' order by r) from (values ('anon'), ('authenticated'), ('service_role'), ('supabase_auth_admin')) v(r) where has_function_privilege(r, p.oid, 'execute')), '-') as x
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f') t),
  'views', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select c.relname || ' options=' || coalesce(c.reloptions::text, '-') || ' def=' || left(md5(pg_get_viewdef(c.oid)), 12) as x
       from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')) t),
  'table_grants', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select table_name || ' ' || grantee || ' ' || string_agg(privilege_type, ',' order by privilege_type) as x
       from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')
      group by table_name, grantee) t),
  'buckets', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select id || ' public=' || public || ' limit=' || coalesce(file_size_limit::text, '-') || ' types=' || coalesce(allowed_mime_types::text, '-') as x from storage.buckets) t),
  'cron_jobs', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select jobname || ' ' || schedule || ' active=' || active || ' command=' || left(md5(command), 12) as x from cron.job) t),
  'extensions', (select coalesce(jsonb_agg(x order by x), '[]') from (
     select extname as x from pg_extension where extname not in ('plpgsql')) t),
  'vault_names', (select coalesce(jsonb_agg(x order by x), '[]') from (select name as x from vault.secrets) t)
)) as structure;
