-- ============================================================
-- companion_detail — a real, long-standing data-loss bug, not a new
-- feature. "Someone Else" and "A Big Group" (entry-who.html) have always
-- shown a free-text "Tell us a bit more..." field and saved its value onto
-- the in-memory entry object as `companionDetail` — but this column never
-- existed, and `companionDetail` was never in js/storage.js's FIELD_MAP
-- either, so the value was silently dropped before it ever reached
-- Supabase. Every use of that field, since the multi-user migration
-- (2026-09-02), has been lost the moment the page reloaded. Confirmed via
-- git history: entry-who.js has collected this field since the very first
-- commit; it was simply never wired into the Supabase migration that
-- moved entries off localStorage.
--
-- Run this ONCE in the Supabase dashboard: Project > SQL Editor >
-- New Query, paste this whole file, and click Run.
-- ============================================================

alter table public.entries
  add column companion_detail text;
