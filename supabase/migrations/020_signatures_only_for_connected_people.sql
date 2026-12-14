-- ============================================================
-- entry_signatures: only people you are connected to.
--
-- The view behind cross-user duplicate detection was readable by every
-- signed-in account, so with open sign-up any new account could list every
-- other account's place names, dates, coordinates and owner ids. Now a row
-- is visible only if it is yours, or its owner is connected to you by an
-- existing share in either direction (they shared something with you, or
-- you shared something with them). Accounts that are paused are hidden, as
-- they are everywhere else.
--
-- Trade-off, chosen deliberately: two people who have never shared anything
-- are no longer told they logged the same meal. Duplicate detection between
-- connected people is unchanged.
--
-- The view still runs with its owner's rights (it has to read other people's
-- entries), so the connection test is in the view itself, keyed to
-- auth.uid(). Grants are unchanged from migration 019: SELECT for
-- signed-in users only.
-- ============================================================
create or replace view public.entry_signatures as
  select e.id, e.owner_id, e.place_name, e.ate_on, e.coords, e.created_at
  from public.entries e
  where e.status = 'complete'
    and (
      e.owner_id = auth.uid()
      or (
        not exists (
          select 1 from public.profiles p
          where p.id = e.owner_id and p.account_paused
        )
        and exists (
          select 1 from public.shares s
          where (s.shared_by = e.owner_id and s.shared_with = auth.uid())
             or (s.shared_by = auth.uid() and s.shared_with = e.owner_id)
        )
      )
    );

revoke all on public.entry_signatures from anon, authenticated, public;
grant select on public.entry_signatures to authenticated;
