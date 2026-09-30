-- ============================================================
-- Pin search_path on the 5 security-definer functions that were missing
-- it — surfaced by Supabase's own security advisor right after running
-- 016, not by a user report. Every OTHER security-definer function in
-- this codebase (bb_is_admin, bb_my_access, admin_*, bb_recommend_places)
-- already does this correctly; these five predate that convention:
-- sync_profile_directory and handle_new_user from schema.sql,
-- report_possible_duplicate and resolve_duplicate_by_removing_mine from
-- 003_duplicate_detection.sql (just hardened in 016 for an unrelated
-- reason), and claim_pending_invites from 012_invite_to_view.sql.
--
-- Without a pinned search_path, a security-definer function resolves
-- unqualified names (an unqualified now(), a bare table/function name)
-- using the CALLER's search_path, not the definer's — in principle
-- letting an unqualified reference be hijacked by an object the caller
-- can create earlier in their own search path. All five already qualify
-- their table references (public.entries, public.notifications, etc.),
-- so this closes a defense-in-depth gap rather than a proven live
-- exploit — same bar as fixing it everywhere else already was.
--
-- Run this ONCE in the Supabase dashboard: Project > SQL Editor >
-- New Query, paste this whole file, and click Run. Pure ALTER FUNCTION —
-- no behavior change, nothing to verify beyond "it still works."
-- ============================================================

alter function public.sync_profile_directory() set search_path = public, pg_temp;
alter function public.handle_new_user() set search_path = public, pg_temp;
alter function public.report_possible_duplicate(uuid, uuid, uuid, text, text) set search_path = public, pg_temp;
alter function public.resolve_duplicate_by_removing_mine(uuid, uuid, boolean) set search_path = public, pg_temp;
alter function public.claim_pending_invites(uuid) set search_path = public, pg_temp;
