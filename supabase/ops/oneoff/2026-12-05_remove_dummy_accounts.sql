-- ============================================================
-- Remove the 20 dummy / test accounts from production (owner's request 2026-12-05)
--
-- The owner named them as fake: 16 named test people (Raj, Priya, Arjun, Meera and Sunita Sharma, Marcus Johnson, Elena Rodriguez,
-- David Chen, Fatima Al-Sayed, Jennifer Walsh, Michael O'Brien, Aisha Patel, Yuki Tanaka, Lars Andersen, Amara Okafor, Diego
-- Fernandez) and 4 accounts with no name (two from 2026-09-03, two from 2026-10-12). Checked read-only on production on
-- 2026-12-05: 72 entries, 2 trips, 4 shares among themselves, no entry shared with any real account, no stored photos. Alok's two
-- entries shared with the two 2026-10-12 accounts keep their owner; only the shares go.
--
-- What this does. Nothing is deleted here. It starts the normal account-deletion countdown for exactly these 20 ids, the same
-- thing "Delete My Account" does for a real person (owner chose the normal cycle on 2026-12-06): the accounts are paused now and
-- the 30-day grace period begins. The scheduled erasure (00:00 UTC every day, or "Process Due Deletions" on the Insights page)
-- erases them with the same routine real deletions use (supabase/functions/run-scheduled-deletions) on the first run after the 30
-- days are up. It touches nothing else, skips an id that is on the admin list, and does nothing for an id already counting down.
--
-- UNDO, any time in the 30 days before the erasure runs (afterwards there is nothing to bring back; production has no backups):
--   update public.profiles set deletion_requested_at = null, account_paused = false, paused_at = null
--    where id in (<the ids below>) and deletion_requested_at is not null;
-- ============================================================

update public.profiles p
   set deletion_requested_at = now(),
       account_paused = true,
       paused_at = coalesce(p.paused_at, now())
 where p.id in (
         'dc721444-6755-4932-8edd-3d874a13cafe', '40b6964c-5792-4d6b-b6cc-242fb71f1298',
         '134538b7-af0b-404f-a3cf-8a736441f55c', 'adc633a4-ba39-4634-9b70-bff49d08fc31',
         '593b3107-50fe-42cd-a49b-9f13e6fb36c5', '383658c5-cc0b-43bd-b92f-928c23696e21',
         '07296ca7-85e3-4d1b-a1be-175a19a6ed6a', '8da63711-1bf3-47ca-81fe-8d50c154fc78',
         '852ac757-a144-4283-b70b-10ef6ff1f78d', 'dd19c8f3-16e2-49e3-a7c3-377da5fc8253',
         '90bdfd9b-c930-413b-beaf-53aedaafe027', 'fe388c08-a361-4084-a143-49ab83e7a279',
         '81dd5a66-b094-46b4-ab54-5fa2cde0d078', '97876e79-bb81-4db4-842d-b7246931e949',
         'acdd22b8-fe72-4007-857e-6788f1b4f42e', '6ecd7c73-e362-4874-8600-34891a1e8be5',
         'b99be852-1099-43c8-8cc5-fedf2bcfaca2', '2db8a625-885d-4716-915c-5b22d0ed69d2',
         'dcdbbf98-6d97-4a76-8fab-f1dd54e9135d', '1ce0ae50-359e-4fc6-b9cc-7c33b7f850ac'
       )
   and p.deletion_requested_at is null
   and not exists (select 1 from public.admins a where a.user_id = p.id);
