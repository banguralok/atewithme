-- ============================================================
-- An admin account is only an admin account: it cannot hold a journal (owner's request 2026-11-11)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 054 or 053.
--
-- What was wrong. The owner's own journal account was also the admin account, so one login was both a person's meals and the power to see
-- everyone's activity. The owner made a separate account, admin.atewithme@gmail.com, for the admin work. That account should do admin work
-- and nothing else: no entries, no photos, no sharing, nobody sharing with it.
--
-- What this does.
--  1. Every way of putting personal content into the database now refuses an account that is on the admin list (public.admins). The check
--     is on that list directly, NOT on bb_is_admin(): bb_is_admin() says "no" to an admin who has not yet typed the authenticator code
--     (migration 047), and that half-signed-in account must be refused too.
--       - entries (new, or handed to someone), trips, wishlist items, place notes, reactions, blocks: a row owned by an admin account is refused
--       - shares: refused when the admin account is the sender OR the recipient
--       - invitations: refused when the admin account sent one, or the invited email / the claimer is the admin account
--       - AI use (ai_usage rows, so ai_take_slot refuses): an admin account has no use for it
--       - photos: a RESTRICTIVE storage policy on uploads and replacements, so no photo can be added by an admin account
--     The refusal is the error 'admin_account_cannot_hold_content' (code 42501). Reading the admin pages, the profile name, accepting the
--     Terms, signing out, resetting the password and the second factor all keep working.
--  2. The new admin account (by its email) is added to the admin list. It does nothing when no such account exists, so a copy of the
--     database without it (the beta stage) is unchanged. Taking the owner's journal account off the list is a separate step (056),
--     done only after the owner has signed in as the new account and seen the admin pages, so there is never a moment with no admin.
--
-- Not done here, and why: the admin statistics still count an admin account as a person (it is one row among many); excluding it is a
-- reporting choice, not a safety rule. An account that already holds content is not blocked from being made an admin (the owner decides
-- who becomes an admin; the content simply stays where it is).
--
-- UNDO:
--   drop trigger if exists b_no_admin_content on public.entries, public.trips, public.wishlist, public.place_notes, public.reactions,
--     public.shares, public.invites, public.blocks, public.ai_usage;   -- one statement per table
--   drop function if exists public.refuse_admin_content();
--   drop policy if exists "photos: admin accounts cannot add files" on storage.objects;
--   drop policy if exists "photos: admin accounts cannot replace files" on storage.objects;
--   delete from public.admins where user_id in (select id from auth.users where lower(email) = 'admin.atewithme@gmail.com');
-- ============================================================

create or replace function public.refuse_admin_content() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_col text;
  v_id  text;
begin
  foreach v_col in array tg_argv loop
    v_id := to_jsonb(new) ->> v_col;
    if v_id is not null and exists (select 1 from public.admins a where a.user_id::text = v_id) then
      raise exception 'admin_account_cannot_hold_content' using errcode = '42501';
    end if;
  end loop;
  -- an invitation addressed to the admin account's email
  if tg_table_name = 'invites' and to_jsonb(new) ->> 'invited_email' is not null
     and exists (select 1 from public.admins a join auth.users u on u.id = a.user_id where lower(u.email) = lower(to_jsonb(new) ->> 'invited_email')) then
    raise exception 'admin_account_cannot_hold_content' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.refuse_admin_content() from public, anon, authenticated;

drop trigger if exists b_no_admin_content on public.entries;
create trigger b_no_admin_content before insert or update of owner_id on public.entries
  for each row execute function public.refuse_admin_content('owner_id');

drop trigger if exists b_no_admin_content on public.trips;
create trigger b_no_admin_content before insert or update of owner_id on public.trips
  for each row execute function public.refuse_admin_content('owner_id');

drop trigger if exists b_no_admin_content on public.wishlist;
create trigger b_no_admin_content before insert or update of owner_id on public.wishlist
  for each row execute function public.refuse_admin_content('owner_id');

drop trigger if exists b_no_admin_content on public.place_notes;
create trigger b_no_admin_content before insert or update of owner_id on public.place_notes
  for each row execute function public.refuse_admin_content('owner_id');

drop trigger if exists b_no_admin_content on public.reactions;
create trigger b_no_admin_content before insert or update of user_id on public.reactions
  for each row execute function public.refuse_admin_content('user_id');

drop trigger if exists b_no_admin_content on public.shares;
create trigger b_no_admin_content before insert or update of shared_by, shared_with on public.shares
  for each row execute function public.refuse_admin_content('shared_by', 'shared_with');

drop trigger if exists b_no_admin_content on public.invites;
create trigger b_no_admin_content before insert or update of invited_by, invited_email, claimed_by on public.invites
  for each row execute function public.refuse_admin_content('invited_by', 'claimed_by');

drop trigger if exists b_no_admin_content on public.blocks;
create trigger b_no_admin_content before insert on public.blocks
  for each row execute function public.refuse_admin_content('blocker_id');

drop trigger if exists b_no_admin_content on public.ai_usage;
create trigger b_no_admin_content before insert on public.ai_usage
  for each row execute function public.refuse_admin_content('user_id');

-- photos: restrictive, so it applies on top of every other storage rule
drop policy if exists "photos: admin accounts cannot add files" on storage.objects;
create policy "photos: admin accounts cannot add files" on storage.objects as restrictive for insert to authenticated
  with check (not exists (select 1 from public.admins a where a.user_id = (select auth.uid())));

drop policy if exists "photos: admin accounts cannot replace files" on storage.objects;
create policy "photos: admin accounts cannot replace files" on storage.objects as restrictive for update to authenticated
  using (not exists (select 1 from public.admins a where a.user_id = (select auth.uid())))
  with check (not exists (select 1 from public.admins a where a.user_id = (select auth.uid())));

-- the dedicated admin account joins the admin list (nothing happens if it does not exist in this database)
insert into public.admins (user_id)
select u.id from auth.users u where lower(u.email) = 'admin.atewithme@gmail.com'
on conflict do nothing;
