-- ============================================================
-- The Terms and Privacy Policy change; everyone agrees again (audit items 3.8, 10.x; row 18.74)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 052.
--
-- What changed in the text (terms.html, privacy.html, contact.html, all dated November 7, 2026):
--  * Terms, section 2: where 8w/me is offered (some countries only), the United States sanctions confirmation, and the local
--    age of adulthood where it is higher than 18.
--  * Privacy Policy, section 9: the regulator to complain to in the United Kingdom and Switzerland, and a line for Canada, Australia,
--    Singapore, Malaysia and the United Arab Emirates.
-- The owner chose to ask everyone to agree again (2026-11-07), which is cheapest now, before the first public sign-ups.
--
-- What this does: current_legal_version() now returns '2026-11-07'. That is the whole database side (migration 038 explains the
-- rest). From then on, every account without a record for this version is sent to the agreement page (agree.html) on its next
-- visit, ticks the two boxes there, and accept_legal_terms writes the new record. The old records stay (one per person per version).
-- The version is also in js/auth.js (VERSION) and on the three pages; tests/legal-gate.test.mjs fails until all agree.
--
-- ORDER OF RELEASE. Once this is on production, the live sign-up page of the PREVIOUS app version (which sends '2026-10-21') is
-- refused until the new app is live. Apply this at the deploy, not days before it, and push the app straight after.
--
-- UNDO:
--   create or replace function public.current_legal_version() returns text
--   language sql immutable set search_path = ''
--   as $$ select '2026-10-21'::text $$;
--   (and put the old date back in js/auth.js and on the three pages)
-- ============================================================

create or replace function public.current_legal_version() returns text
language sql immutable set search_path = ''
as $$ select '2026-11-07'::text $$;
