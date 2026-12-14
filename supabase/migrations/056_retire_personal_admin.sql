-- ============================================================
-- The owner's personal account stops being an admin (owner's request 2026-11-11), step 2 of 2 after 055
--
-- Run this ONCE, only after the owner has signed in as admin.atewithme@gmail.com and seen the Insights page load (so there is never a
-- moment with no working admin). Beta stage first, see supabase/RELEASING.md.
--
-- What this does. Removes every admin-list row except the dedicated admin account's. It does nothing at all unless the dedicated
-- admin account is on the list, so it can never leave the list empty. The removals are written to the admin audit log by the trigger
-- of migration 042 ('admin.removed').
--
-- UNDO (puts the owner's journal account back; replace the email):
--   insert into public.admins (user_id) select id from auth.users where lower(email) = 'owner@example.com' on conflict do nothing;
-- ============================================================

delete from public.admins a
 where exists (select 1 from public.admins n join auth.users u on u.id = n.user_id where lower(u.email) = 'admin.atewithme@gmail.com')
   and a.user_id not in (select u.id from auth.users u where lower(u.email) = 'admin.atewithme@gmail.com');
