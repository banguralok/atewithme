-- ============================================================
-- Account-level privacy controls: pause the whole account, pause sharing
-- only, and two narrower on/off switches for the contacts picker and for
-- sending photos to the AI. The columns alone would just be labels nobody
-- enforces — the real point of this migration is the directory trigger and
-- the two RLS policies below, which make "paused" actually stop other
-- people from seeing or starting new shares, not just something that shows
-- up on a settings page.
--
-- Run this ONCE in the Supabase dashboard: Project > SQL Editor >
-- New Query, paste this whole file, and click Run.
-- ============================================================

alter table public.profiles
  add column account_paused boolean not null default false,
  add column paused_at timestamptz,
  add column sharing_paused boolean not null default false,
  add column contacts_access_enabled boolean not null default true,
  add column ai_photo_analysis_enabled boolean not null default true;

-- ---------- profile_directory drops a paused account, not just its name/avatar ----------
-- Being in the directory is what makes someone show up in the "share
-- with..." picker (js/storage.js's listDirectory()). A paused or
-- sharing-paused account should stop being offered as a share target, so
-- this now deletes the directory row instead of only reacting to name/avatar
-- edits. Re-pins search_path explicitly (same convention as migration 017)
-- since CREATE OR REPLACE does not carry that setting forward on its own.
create or replace function public.sync_profile_directory()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.account_paused or new.sharing_paused then
    delete from public.profile_directory where id = new.id;
  else
    insert into public.profile_directory (id, name, avatar)
    values (new.id, new.name, new.avatar)
    on conflict (id) do update set name = excluded.name, avatar = excluded.avatar;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_sync_directory on public.profiles;
create trigger profiles_sync_directory
  after insert or update of name, avatar, account_paused, sharing_paused on public.profiles
  for each row execute function public.sync_profile_directory();

-- ---------- block brand-new shares involving a paused account, either side ----------
-- Being removed from profile_directory above already stops most of this
-- from the picker UI, but the real guarantee has to live in RLS — the same
-- reasoning as every other access-control fix in this project (see
-- migration 016). A share can still be attempted by id directly, so this
-- is checked again at the one place that actually creates a share row.
drop policy if exists "shares: only the entry owner can create a share" on public.shares;
create policy "shares: only the entry owner can create a share"
  on public.shares for insert
  with check (
    shared_by = auth.uid()
    and exists (
      select 1 from public.entries
      where entries.id = entry_id and entries.owner_id = auth.uid()
    )
    and not exists (
      select 1 from public.profiles
      where id = auth.uid() and (account_paused or sharing_paused)
    )
    and not exists (
      select 1 from public.profiles
      where id = shared_with and (account_paused or sharing_paused)
    )
  );

-- ---------- hide an account's entries from people it already shared with, while paused ----------
-- Deliberately keyed to account_paused only, not sharing_paused. Pausing
-- sharing only stops NEW shares — it leaves whatever was already shared
-- exactly as it was, since "stop offering to share more" and "take back
-- what I already shared" are different requests. Pausing the whole account
-- means the second one too: existing `shares` rows are left completely
-- intact (nothing is deleted), so un-pausing instantly restores visibility
-- with zero data loss — this only ever hides, never destroys.
drop policy if exists "entries: readable if shared with you" on public.entries;
create policy "entries: readable if shared with you"
  on public.entries for select
  using (
    exists (
      select 1 from public.shares
      where shares.entry_id = entries.id
      and shares.shared_with = auth.uid()
    )
    and not exists (
      select 1 from public.profiles
      where id = entries.owner_id and account_paused
    )
  );
