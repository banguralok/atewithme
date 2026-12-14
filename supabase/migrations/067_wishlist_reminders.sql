-- ============================================================
-- A date on a Want to Try item, and a reminder on that date (audit row 18.89)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 054. It needs 054: it adds a kind of notification and a push text.
--
-- What was missing. The "Plan it" button on a birthday or anniversary card opened a blank entry, and the Want to Try list had no date, so
-- nothing could tell a person on the day that a dish or a place was due. (Owner's request, 2026-12-10: add it to the list with a date and
-- notify on that date; booking a table, by the person or by an AI agent, comes later and will attach to the same item.)
--
-- What this adds:
--  1. public.wishlist.remind_on (a date, optional) and remind_sent_at (when the reminder was made). A person sets, changes or clears the
--     date through the ordinary owner rules of the table; a trigger makes sure only the system can say a reminder was sent: a signed-in
--     person's write can never set remind_sent_at, and changing the date makes the item due again.
--  2. A new kind of notification, 'wish_due', and its push text (plain, no dish or place name; it travels as an "activity" push, so the
--     person's Activity choice and quiet hours apply).
--  3. public.generate_wish_reminders(), run hourly by the scheduler: for each open item whose date is TODAY in the person's own time
--     (their notification time zone if they chose one, else UTC), from 09:00 on, once, it writes one ordinary notification. Not for a
--     paused account or one waiting to be deleted. An item marked as tried, removed, or given a date in the past makes nothing.
--
-- What this does not do: send a push by itself (the trigger from 054 does that when the person has a device and the keys exist), email
-- anyone, or book anything.
--
-- UNDO (in this order):
--   select cron.unschedule('wish-reminders');
--   drop function if exists public.generate_wish_reminders();
--   drop trigger if exists wishlist_remind_guard on public.wishlist; drop function if exists public.wishlist_remind_guard();
--   delete from public.notifications where type = 'wish_due';
--   alter table public.notifications drop constraint if exists notifications_type_chk;
--   alter table public.notifications add constraint notifications_type_chk check (type in ('nudge_new_user', 'nudge_week', 'nudge_month',
--     'missing_details', 'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred', 'share_request',
--     'on_this_day'));
--   (then re-run the push_message() definition from 054)
--   alter table public.wishlist drop constraint if exists wishlist_remind_on_chk;
--   alter table public.wishlist drop column if exists remind_sent_at, drop column if exists remind_on;
-- ============================================================

-- ---------- 1. the date ----------
alter table public.wishlist add column if not exists remind_on date;
alter table public.wishlist add column if not exists remind_sent_at timestamptz;
alter table public.wishlist drop constraint if exists wishlist_remind_on_chk;
alter table public.wishlist add constraint wishlist_remind_on_chk check (remind_on is null or remind_on between date '2000-01-01' and date '2100-12-31');

create or replace function public.wishlist_remind_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  -- A signed-in person cannot say a reminder was sent, and a new date makes the item due again. The scheduler (no signed-in person)
  -- is the only one that sets remind_sent_at.
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.remind_sent_at := null;
    elsif new.remind_on is distinct from old.remind_on then
      new.remind_sent_at := null;
    else
      new.remind_sent_at := old.remind_sent_at;
    end if;
  end if;
  return new;
end
$$;
revoke all on function public.wishlist_remind_guard() from public, anon, authenticated;
drop trigger if exists wishlist_remind_guard on public.wishlist;
create trigger wishlist_remind_guard before insert or update on public.wishlist
  for each row execute function public.wishlist_remind_guard();

-- ---------- 2. one more kind of notification, and its push text ----------
alter table public.notifications drop constraint if exists notifications_type_chk;
alter table public.notifications add constraint notifications_type_chk check (type in ('nudge_new_user', 'nudge_week', 'nudge_month',
  'missing_details', 'possible_duplicate', 'possible_duplicate_unshared', 'reaction', 'shared_with_you', 'entry_transferred', 'share_request',
  'on_this_day', 'wish_due'));

create or replace function public.push_message(p_type text, p_message text, p_entry uuid) returns jsonb
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'reaction'                    then jsonb_build_object('category', 'activity', 'title', 'Someone reacted to your entry', 'body', 'Open 8w/me to see who.', 'url', 'notifications.html')
    when 'shared_with_you'             then jsonb_build_object('category', 'activity', 'title', 'An entry was shared with you', 'body', 'Open 8w/me to take a look.', 'url', 'notifications.html')
    when 'share_request'               then jsonb_build_object('category', 'activity', 'title', 'Someone would like to share an entry with you', 'body', 'You choose whether to accept.', 'url', 'notifications.html')
    when 'entry_transferred'           then jsonb_build_object('category', 'activity', 'title', 'An entry was handed over to you', 'body', 'It is yours now. Open 8w/me to see it.', 'url', 'notifications.html')
    when 'possible_duplicate'          then jsonb_build_object('category', 'activity', 'title', 'A possible duplicate needs a look', 'body', 'Two entries look alike.', 'url', 'notifications.html')
    when 'possible_duplicate_unshared' then jsonb_build_object('category', 'activity', 'title', 'A possible duplicate needs a look', 'body', 'Two entries look alike.', 'url', 'notifications.html')
    when 'missing_details'             then jsonb_build_object('category', 'activity', 'title', 'An entry is missing a detail', 'body', 'A minute now makes it easier to find later.', 'url', 'notifications.html')
    when 'nudge_new_user'              then jsonb_build_object('category', 'nudges', 'title', 'Ready for your first entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'nudge_week'                  then jsonb_build_object('category', 'nudges', 'title', 'Time for a new entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'nudge_month'                 then jsonb_build_object('category', 'nudges', 'title', 'Time for a new entry?', 'body', left(coalesce(p_message, ''), 200), 'url', 'entries.html')
    when 'on_this_day'                 then jsonb_build_object('category', 'memories', 'title', 'On this day', 'body', left(coalesce(p_message, ''), 200), 'url', 'notifications.html')
    when 'wish_due'                    then jsonb_build_object('category', 'activity', 'title', 'A reminder you set is due today', 'body', 'Open 8w/me to see your Want to Try list.', 'url', 'wishlist.html')
    else null
  end
$$;

-- ---------- 3. the daily reminder ----------
create or replace function public.generate_wish_reminders() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_made integer := 0;
begin
  for r in
    select w.id, w.owner_id, w.title
      from public.wishlist w
      join public.profiles pr on pr.id = w.owner_id
      left join public.notification_prefs p on p.user_id = w.owner_id
     where w.status = 'open' and w.remind_on is not null and w.remind_sent_at is null
       and not pr.account_paused and pr.deletion_requested_at is null
       and w.remind_on = (now() at time zone coalesce(p.tz, 'UTC'))::date
       and extract(hour from (now() at time zone coalesce(p.tz, 'UTC'))) >= 9
     order by w.created_at, w.id
       for update of w skip locked
  loop
    update public.wishlist set remind_sent_at = now() where id = r.id and remind_sent_at is null;
    if found then
      insert into public.notifications (user_id, type, entry_id, message)
      values (r.owner_id, 'wish_due', null, 'Today is the day: ' || left(r.title, 120) || ' is on your Want to Try list.');
      v_made := v_made + 1;
    end if;
  end loop;
  return v_made;
end
$$;
revoke all on function public.generate_wish_reminders() from public, anon, authenticated;

select cron.schedule('wish-reminders', '17 * * * *', $job$select public.generate_wish_reminders()$job$);
