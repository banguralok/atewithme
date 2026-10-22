-- ============================================================
-- Disposable email addresses are refused, an admin can see abuse as it starts, page views can be pruned
-- (audit items 9.6, 9.7, 4.7)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 040.
--
-- 1. Throwaway email addresses (9.6). Turnstile (when it is switched on) makes bulk sign-ups harder; refusing the
--    well-known disposable-mail services finishes the job. public.blocked_email_domains holds the domains (seeded
--    with about 130 long-standing disposable services; an admin can add or remove one with the functions below).
--    A sign-up, or a change of email, through the sign-up service (the role the auth service uses) is refused when
--    the address's domain, or a parent of it, is on the list. Rows made by the database owner (seeds, tools, the
--    test kit) are not checked, unless the setting atewithme.enforce_email_domains is 'on' for that statement (it can
--    only ADD the check). Everyday providers are protected: an admin cannot block gmail.com and the like.
--    public.email_domain_allowed(email) tells the sign-up page, before it asks the auth service, so the person gets
--    a plain sentence instead of the service's generic failure; it answers true or false and nothing else.
--    Existing accounts are never touched.
-- 2. Abuse signals for the admin (9.7). public.admin_abuse_signals() lists what looks like a script or a bad actor
--    right now: one account sending 30 or more shares or 15 or more invitations in an hour, or 100 or more
--    entries in an hour; five or more new accounts from one unusual email domain in a day; one person reported
--    by 3 different people in a week; one person blocked by 5 different people in a week. Only an admin can call it.
--    (The auth service's own sign-in log, which has IP addresses, is not in the database on this plan; the
--    dashboard's Auth logs are the place for per-address checks.)
-- 3. Pruning page views (4.7). public.prune_page_views(keep) deletes page-view events older than the given time
--    (never less than 30 days), in small batches; other kinds of event (a session start, an entry created) are
--    few and feed the retention numbers, so they stay. Nothing is scheduled by this migration: how long to keep
--    them is the retention decision (audit 3.9). When it is made, schedule it once, for example:
--      select cron.schedule('prune-page-views', '30 3 * * 0', $$select public.prune_page_views(interval '180 days')$$);
--
-- UNDO (any part on its own):
--   drop trigger if exists b_email_domain_guard on auth.users;
--   drop function if exists public.email_signup_guard(), public.email_domain_allowed(text), public.email_domain_blocked(text),
--     public.admin_list_blocked_domains(), public.admin_block_email_domain(text, text), public.admin_unblock_email_domain(text),
--     public.admin_abuse_signals(), public.prune_page_views(interval, integer);
--   drop table if exists public.blocked_email_domains;
-- ============================================================

-- ---------- 1. the list of disposable-mail domains ----------
create table if not exists public.blocked_email_domains (
  domain   text primary key check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  note     text check (char_length(note) <= 200),
  added_at timestamptz not null default now()
);
alter table public.blocked_email_domains enable row level security;
revoke all on public.blocked_email_domains from anon, authenticated;   -- no policy: only the functions below can touch it

insert into public.blocked_email_domains (domain, note)
select d, 'disposable mail service (seed list)'
  from unnest(array[
    'mailinator.com','mailinator.net','mailinator2.com','notmailinator.com','reallymymail.com','sogetthis.com','spamherelots.com',
    'thisisnotmyrealemail.com','tradermail.info','veryrealemail.com','zippymail.info','binkmail.com','bobmail.info','chammy.info',
    'devnullmail.com','letthemeatspam.com','safetypost.de','suremail.info',
    'guerrillamail.com','guerrillamail.net','guerrillamail.org','guerrillamail.biz','guerrillamail.de','guerrillamail.info',
    'guerrillamailblock.com','sharklasers.com','grr.la','spam4.me','pokemail.net',
    '10minutemail.com','10minutemail.net','10minutemail.co.uk','20minutemail.com','10mail.org',
    'tempmail.com','temp-mail.org','temp-mail.io','temp-mail.ru','tempmail.net','tempmailo.com','tempmail.dev','tempmail.plus',
    'tempmailer.com','tempmailaddress.com','tempail.com','tempinbox.com','tempr.email','tempomail.fr','temporaryemail.net',
    'temporary-mail.net','throwam.com','tmail.ws','tmpmail.org','tmpmail.net',
    'trashmail.com','trashmail.net','trashmail.de','trashmail.org','trash-mail.com','trash-mail.de','easytrashmail.com',
    'yopmail.com','yopmail.net','yopmail.fr','cool.fr.nf','jetable.org','jetable.fr.nf','nospam.ze.tc','nomail.xl.cx',
    'courriel.fr.nf','moncourrier.fr.nf','monemail.fr.nf','monmail.fr.nf',
    'getnada.com','nada.email','nada.ltd','dispostable.com','discard.email','discardmail.com','discardmail.de',
    'throwawaymail.com','throwaway.email','mailnesia.com','mailnull.com','maildrop.cc','mailcatch.com','mailtothis.com',
    'mytemp.email','mohmal.com','mintemail.com','fakeinbox.com','fakemailgenerator.com','emailondeck.com','burnermail.io',
    'getairmail.com','spamgourmet.com','spambox.us','spamex.com','spamfree24.org','spamhole.com','mailforspam.com',
    'mailmetrash.com','mail-temporaire.fr','dropmail.me','harakirimail.com','inboxbear.com','inboxkitten.com','luxusmail.org',
    'mailpoof.com','mail.tm','moakt.com','moakt.cc','mailsac.com','mvrht.net','mt2015.com','owlymail.com','rcpt.at',
    'receiveee.com','safetymail.info','spoofmail.de',
    'teleworm.us','armyspy.com','cuvox.de','dayrep.com','einrot.com','fleckens.hu','gustr.com','jourrapide.com','rhyta.com','superrito.com',
    '0-mail.com','1secmail.com','1secmail.net','1secmail.org','kzccv.com','qiott.com','wuuvo.com','icznn.com','ezztt.com',
    'vjuum.com','laafd.com','txcct.com','esiix.com','xojxe.com','yoggm.com','dpptd.com','wwjmp.com','oosln.com','vddaz.com',
    'spamavert.com','spambog.com','spambog.de','spambog.ru','mailexpire.com','anonbox.net','anonymbox.com','deadaddress.com',
    'despam.it','despammed.com','dodgeit.com','dontreg.com','dumpmail.de','dumpyemail.com','e4ward.com','emailtemporanea.net',
    'emailwarden.com','explodemail.com','filzmail.com','fizmail.com','getonemail.com','gishpuppy.com','haltospam.com',
    'hatespam.org','ieatspam.eu','ieatspam.info','incognitomail.com','instant-mail.de','jnxjn.com','kasmail.com','killmail.com',
    'killmail.net','kurzepost.de','lortemail.dk','maileater.com'
  ]) as d
on conflict (domain) do nothing;

-- true when the address's domain, or any parent of it, is on the list
create or replace function public.email_domain_blocked(p_email text) returns boolean
language sql stable security definer set search_path = ''
as $$
  with d as (select lower(btrim(coalesce(substring(p_email from '@([^@]*)$'), ''))) as domain)
  select exists (
    select 1 from public.blocked_email_domains b, d
     where d.domain <> '' and (d.domain = b.domain or d.domain like ('%.' || b.domain))
  )
$$;
revoke all on function public.email_domain_blocked(text) from public, anon, authenticated;
grant execute on function public.email_domain_blocked(text) to supabase_auth_admin;

-- what the sign-up page asks, before it asks the auth service
create or replace function public.email_domain_allowed(p_email text) returns boolean
language sql stable security definer set search_path = ''
as $$ select not public.email_domain_blocked(p_email) $$;
revoke all on function public.email_domain_allowed(text) from public;
grant execute on function public.email_domain_allowed(text) to anon, authenticated;

-- the check itself: runs as whoever runs the INSERT/UPDATE (the auth service's role; the database owner is not checked)
create or replace function public.email_signup_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (current_user = 'supabase_auth_admin'
      or coalesce(current_setting('atewithme.enforce_email_domains', true), '') = 'on')
     and new.email is not null
     and (tg_op = 'INSERT' or new.email is distinct from old.email)
     and public.email_domain_blocked(new.email) then
    raise exception 'email_domain_not_allowed' using errcode = 'P0001',
      hint = 'That email service is not accepted. Use your regular email address.';
  end if;
  return new;
end
$$;
revoke execute on function public.email_signup_guard() from public, anon, authenticated;

drop trigger if exists b_email_domain_guard on auth.users;
create trigger b_email_domain_guard before insert or update of email on auth.users
  for each row execute function public.email_signup_guard();

-- the admin's way to change the list (no page for it yet: call these from the SQL editor or the API)
create or replace function public.admin_list_blocked_domains()
returns table (domain text, note text, added_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select b.domain, b.note, b.added_at from public.blocked_email_domains b
   where public.bb_is_admin() order by b.domain
$$;
revoke all on function public.admin_list_blocked_domains() from public, anon;
grant execute on function public.admin_list_blocked_domains() to authenticated;

create or replace function public.admin_block_email_domain(p_domain text, p_note text default null) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v text := lower(btrim(coalesce(p_domain, '')));
begin
  if not public.bb_is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  v := regexp_replace(v, '^@', '');
  if v !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' then
    raise exception 'not a domain name' using errcode = '22023';
  end if;
  if v in ('gmail.com','googlemail.com','outlook.com','hotmail.com','live.com','msn.com','yahoo.com','icloud.com','me.com','mac.com',
           'proton.me','protonmail.com','aol.com','gmx.com','zoho.com','fastmail.com','hey.com')
     or v ~ '\.(edu|gov|mil)$' then
    raise exception 'that domain is too common or too official to block' using errcode = '22023';
  end if;
  insert into public.blocked_email_domains (domain, note) values (v, left(p_note, 200)) on conflict (domain) do nothing;
  return v;
end
$$;
revoke all on function public.admin_block_email_domain(text, text) from public, anon;
grant execute on function public.admin_block_email_domain(text, text) to authenticated;

create or replace function public.admin_unblock_email_domain(p_domain text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if not public.bb_is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  delete from public.blocked_email_domains where domain = regexp_replace(lower(btrim(coalesce(p_domain, ''))), '^@', '');
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.admin_unblock_email_domain(text) from public, anon;
grant execute on function public.admin_unblock_email_domain(text) to authenticated;

-- ---------- 2. what looks like abuse right now ----------
create or replace function public.admin_abuse_signals()
returns table (kind text, subject text, detail text, n bigint, latest timestamptz)
language sql stable security definer set search_path = ''
as $$
  with who as (
    select p.id, coalesce(nullif(btrim(p.name), ''), '(no name)') || ' (' || left(p.id::text, 8) || ')' as label from public.profiles p
  ),
  everyday(domain) as (
    values ('gmail.com'), ('googlemail.com'), ('outlook.com'), ('hotmail.com'), ('live.com'), ('msn.com'), ('yahoo.com'),
           ('icloud.com'), ('me.com'), ('proton.me'), ('protonmail.com'), ('aol.com'), ('gmx.com')
  ),
  signals as (
    select 'share_burst'::text as kind, w.label as subject, count(*)::text || ' shares in the last hour' as detail,
           count(*) as n, max(s.created_at) as latest
      from public.shares s join who w on w.id = s.shared_by
     where s.created_at > now() - interval '1 hour'
     group by w.label having count(*) >= 30
    union all
    select 'invite_burst', w.label, count(*)::text || ' invitations in the last hour', count(*), max(i.created_at)
      from public.invites i join who w on w.id = i.invited_by
     where i.created_at > now() - interval '1 hour'
     group by w.label having count(*) >= 15
    union all
    select 'entry_burst', w.label, count(*)::text || ' entries in the last hour', count(*), max(e.created_at)
      from public.entries e join who w on w.id = e.owner_id
     where e.created_at > now() - interval '1 hour'
     group by w.label having count(*) >= 100
    union all
    select 'new_account_burst', lower(substring(u.email from '@([^@]*)$')), count(*)::text || ' new accounts in the last day from this email domain', count(*), max(u.created_at)
      from auth.users u
     where u.created_at > now() - interval '1 day' and u.email is not null
       and lower(substring(u.email from '@([^@]*)$')) not in (select domain from everyday)
     group by 2 having count(*) >= 5
    union all
    select 'report_target', w.label, count(distinct r.reporter_id)::text || ' different people reported them in the last week', count(distinct r.reporter_id), max(r.created_at)
      from public.reports r join who w on w.id = r.reported_id
     where r.created_at > now() - interval '7 days' and r.reporter_id is not null
     group by w.label having count(distinct r.reporter_id) >= 3
    union all
    select 'block_target', w.label, count(distinct b.blocker_id)::text || ' different people blocked them in the last week', count(distinct b.blocker_id), max(b.created_at)
      from public.blocks b join who w on w.id = b.blocked_id
     where b.created_at > now() - interval '7 days' and b.kind = 'block'
     group by w.label having count(distinct b.blocker_id) >= 5
  )
  select s.kind, s.subject, s.detail, s.n, s.latest from signals s
   where public.bb_is_admin()
   order by s.latest desc nulls last
   limit 100
$$;
revoke all on function public.admin_abuse_signals() from public, anon;
grant execute on function public.admin_abuse_signals() to authenticated;

-- ---------- 3. page views do not grow for ever ----------
create or replace function public.prune_page_views(p_keep interval default interval '180 days', p_batch integer default 10000)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_total integer := 0;
  v_n integer;
  v_batch integer := greatest(100, least(coalesce(p_batch, 10000), 50000));
begin
  if p_keep is null or p_keep < interval '30 days' then
    raise exception 'keep_too_short: page views are kept at least 30 days' using errcode = 'P0001';
  end if;
  loop
    delete from public.events
     where id in (select e.id from public.events e
                   where e.name = 'page_view' and e.created_at < now() - p_keep
                   limit v_batch);
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
    exit when v_n = 0 or v_total >= 500000;
  end loop;
  return v_total;
end
$$;
revoke all on function public.prune_page_views(interval, integer) from public, anon, authenticated;
grant execute on function public.prune_page_views(interval, integer) to service_role;
