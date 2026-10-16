-- ============================================================
-- Give the "photos" storage bucket real rules: a size limit, a list of
-- allowed file types, and a per-person total.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 027.
--
-- What was wrong (audit items 5.3, 5.4, 16.6). The bucket had no file-size
-- limit and no file-type list (file_size_limit and allowed_mime_types were
-- both null), and nothing counted what one person had stored. The app
-- shrinks every photo on the person's own device before uploading it, but
-- that is a courtesy of the app, not a rule of the server: anyone signed in
-- could call the storage API directly and upload files of any type up to
-- the platform's own per-file ceiling, again and again, until the free
-- 1 GB was gone for everybody.
--
-- The fix, three independent layers:
--  1. file_size_limit = 2 MB. The largest thing the app legitimately
--     uploads after this change is an attached ingredients file (the app
--     already refuses anything over 1.5 MB); a shrunk photo is about
--     100-300 KB and cannot exceed about 0.7 MB. Short video clips (up to
--     3 MB each) are no longer uploaded at all -- videos are links only --
--     so nothing legitimate needs more than this.
--  2. allowed_mime_types: JPEG, PNG and HEIC/HEIF pictures, plus the
--     document kinds the "attach a file" box accepts (PDF, Word, plain
--     text). Nothing else: no video, no SVG (which can carry script), no
--     executables. Files already in the bucket are not touched (production
--     holds two old raw HEIC files, which are on the list anyway). The
--     server checks the type the uploader DECLARES; a script can lie about
--     it, so this stops accidents and casual abuse, not a determined
--     attacker -- the size limit and the per-person total below are the
--     parts that cannot be talked around. Inspecting the real bytes would
--     need an edge function and stays open under 16.6.
--  3. A per-person total: a restrictive INSERT policy on storage.objects
--     refuses a new file in the photos bucket once the person's own folder
--     already holds 250 MB (about 1,700 photos at the measured 150 KB each,
--     well above the roughly 150 MB a year a very heavy user produces).
--     Restrictive means it is ANDed with the existing "owner can manage
--     their own files" rule, never a replacement for it; reading, updating
--     and deleting are untouched, so a person at the cap can always delete
--     to make room. The count is only of what is already stored, so one
--     final file (at most 2 MB) can land past the line; that is fine.
--     bb_photos_within_cap() takes no argument and always measures the
--     CALLER, so it cannot be used to peek at anyone else's usage.
--
-- Nothing here changes who can see or edit what, and it changes nothing for
-- a normal photo: the 5-per-entry limit and the JPEG/PNG/HEIC-only rule
-- are enforced in the app (js/capture.js), not here.
--
-- UNDO (any layer on its own):
--   drop policy if exists "photos: per-person storage cap" on storage.objects;
--   drop function if exists public.bb_photos_within_cap();
--   update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'photos';
-- ============================================================

update storage.buckets
   set file_size_limit = 2097152,      -- 2 MB
       allowed_mime_types = array[
         'image/jpeg',
         'image/png',
         'image/heic',
         'image/heif',
         'application/pdf',
         'application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'text/plain'
       ]
 where id = 'photos';

create or replace function public.bb_photos_within_cap() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0) < 262144000    -- 250 MB
    from storage.objects o
   where o.bucket_id = 'photos'
     and o.name collate "C" like (auth.uid()::text || '/%')
$$;

revoke all on function public.bb_photos_within_cap() from public, anon;
grant execute on function public.bb_photos_within_cap() to authenticated;

drop policy if exists "photos: per-person storage cap" on storage.objects;
create policy "photos: per-person storage cap"
  on storage.objects as restrictive for insert to authenticated
  with check ( bucket_id <> 'photos' or public.bb_photos_within_cap() );
