-- ============================================================
-- A small number that says whether a person's journal changed, so pages stop downloading all of it every time
-- (audit items 2.10, 8.8 and 5.6)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 044.
--
-- Why. Every page of the app loads the person's whole journal (entries.html, stats.html, patterns.html, ranking.html, trips.html,
-- the search in the header...). A journal of 500 meals is about 170 KB, one of 5,000 meals about 1.7 MB, and it is fetched again on
-- every page, so a person moving between pages downloads it many times a day. On the free plan that is the largest use of the
-- monthly download allowance (audit 5.6), and on a phone it is the wait before every page draws.
--
-- What this adds. public.journal_digest(): how many entries the caller can see, and a fingerprint of all of their content (every
-- column, so a rating changed, a trip removed or an entry handed to a new owner all change it). The app asks for this one small answer
-- first and downloads the journal only when the answer is not the one it remembers (js/storage.js).
--
-- It is a plain function that runs AS THE CALLER (not with special rights), so row security decides what is counted: exactly the
-- entries a normal read would return, no more. It is not a way to learn anything about other people's entries: a person gets one
-- count and one number about what they can already read. Signed-out visitors cannot call it.
--
-- If a request is slow or the function is missing (an older database), the app simply downloads the journal as before.
--
-- UNDO: drop function if exists public.journal_digest();
-- ============================================================

create or replace function public.journal_digest()
returns table (n bigint, digest text)
language sql stable security invoker set search_path = ''
as $$
  select count(*)::bigint,
         coalesce(sum(hashtextextended(to_jsonb(e)::text, 0)::numeric), 0)::text
    from public.entries e
$$;
revoke all on function public.journal_digest() from public, anon;
grant execute on function public.journal_digest() to authenticated;
