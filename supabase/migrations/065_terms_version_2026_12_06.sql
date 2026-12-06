-- ============================================================
-- The Privacy Policy change that lets 8w/me offer a photo's own date and place; everyone agrees again (audit row 18.82/18.83)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md). It does not depend on 064 (Insights paging, branch insights-paging);
-- it is numbered 065 only so the two never collide. Apply in number order.
--
-- What changed in the text (terms.html, privacy.html, contact.html, all dated December 6, 2026):
--  * Privacy Policy, "Camera and photos": when a person adds a photo to an entry, 8w/me reads the date and the place stored in the
--    photo, on their own device, and fills them in (a new entry's day; an entry with no place), with an Undo; where that would
--    replace something the person entered it only offers it. To name the place the coordinates are sent through our own function to
--    Apple Maps (Apple devices) or Google Maps (Android and the rest), with OpenStreetMap as the fall-back: the same lookup as the
--    "Here" button (migration 066, audit row 18.86). The hidden data itself is never uploaded.
--  * Terms and Contact: only the date (the three pages carry one version).
-- Whether to ask everyone to agree again is the owner's call (the version is the date on the pages: tests/legal-gate.test.mjs).
--
-- What this does: current_legal_version() now returns '2026-12-06'. That is the whole database side (migration 038 explains the
-- rest). From then on, every account without a record for this version is sent to the agreement page (agree.html) on its next
-- visit, ticks the two boxes there, and accept_legal_terms writes the new record. The old records stay (one per person per version).
-- The version is also in js/auth.js (VERSION) and on the three pages; tests/legal-gate.test.mjs fails until all agree.
--
-- ORDER OF RELEASE. Once this is on production, the live sign-up page of the PREVIOUS app version (which sends '2026-11-07') is
-- refused until the new app is live. Apply this at the deploy, not days before it, and push the app straight after.
--
-- UNDO:
--   create or replace function public.current_legal_version() returns text
--   language sql immutable set search_path = ''
--   as $$ select '2026-11-07'::text $$;
--   (and put the old date back in js/auth.js and on the three pages, and PHOTO_META_ON back to false)
-- ============================================================

create or replace function public.current_legal_version() returns text
language sql immutable set search_path = ''
as $$ select '2026-12-06'::text $$;
