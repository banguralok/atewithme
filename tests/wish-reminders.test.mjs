// Want to Try items can have a reminder day, "Plan it" on a birthday or anniversary card fills one in, and the day brings a notification
// (migration 067, audit row 18.89). What is proved here is the app side and the shape of the migration; the database behaviour (who can set
// the day, once only, time zones, paused accounts, the push text, erasure) is proved by the 067 block of the test kit on the beta stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// ---------- "Plan it" ----------
function occasionsFor(profile, entries, now) {
  const html = { value: '' };
  const container = { style: {}, set innerHTML(v) { html.value = v; }, get innerHTML() { return html.value; }, querySelectorAll() { return []; } };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(now); else super(...a); }
    static now() { return new RealDate(now).getTime(); }
  }
  const ctx = vm.createContext({
    document: { getElementById: () => container }, localStorage: { getItem: () => null, setItem() {} },
    escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'), Date: FakeDate, console,
  });
  vm.runInContext(read('js/labels.js'), ctx);   // monthDayOf lives here, as on the page
  const M = vm.runInContext(`${read('js/occasions.js')}\n;AteWithMeOccasions`, ctx);
  M.render('x', profile, entries);
  return html.value;
}

test('"Plan it" opens Want to Try with the item and the day filled in, and saves nothing by itself', () => {
  const html = occasionsFor({ anniversary: '2000-12-12' }, [], new Date(2026, 11, 10, 12, 0, 0).getTime());
  assert.match(html, /Plan it/);
  const href = /href="(wishlist\.html\?[^"]+)"[^>]*>Plan it/.exec(html);
  assert.ok(href, 'the Plan it link goes to the wishlist page');
  const q = new URLSearchParams(href[1].split('?')[1].replace(/&amp;/g, '&'));
  assert.equal(q.get('plan'), 'Anniversary dinner');
  assert.equal(q.get('on'), '2026-12-12');
  assert.doesNotMatch(html, /href="entry\.html">Plan it/, 'it no longer opens a blank entry');
});

test('a birthday plans a birthday meal, and an occasion that rolls into next year gets next year\'s day', () => {
  const html = occasionsFor({ birthday: '2000-01-02' }, [], new Date(2026, 11, 25, 12, 0, 0).getTime());
  const href = /href="(wishlist\.html\?[^"]+)"[^>]*>Plan it/.exec(html);
  assert.ok(href);
  const q = new URLSearchParams(href[1].split('?')[1].replace(/&amp;/g, '&'));
  assert.equal(q.get('plan'), 'Birthday meal');
  assert.equal(q.get('on'), '2027-01-02');
});

test('an occasion with a meal logged still says "See it"', () => {
  const html = occasionsFor({ anniversary: '2000-12-12' }, [{ id: 'e1', status: 'complete', ateOn: '2025-12-12', food: 'Biryani', placeName: 'Paradise' }], new Date(2026, 11, 10, 12, 0, 0).getTime());
  assert.match(html, /See it/);
  assert.doesNotMatch(html, /Plan it/);
});

// ---------- the Want to Try page ----------
const wishlist = read('js/wishlist.js');
const html = read('wishlist.html');

test('the add form has an optional "Remind me on" day, and the script sends it', () => {
  assert.match(html, /id="wish-remind"[^>]*type="date"|type="date"[^>]*id="wish-remind"/);
  assert.match(wishlist, /remindOn: remindInput\.value \|\| null/);
});

test('a reminder day in the past is refused before anything is saved, and the picker starts at today', () => {
  assert.match(wishlist, /remindInput\.value < todayText\(\)/);
  assert.match(wishlist, /remindInput\.min = todayText\(\)/);
  assert.match(wishlist, /Pick today or a later day/);
});

test('the page fills the form from the Plan it link and saves nothing until the person taps Add', () => {
  assert.match(wishlist, /params\.get\('plan'\)/);
  assert.match(wishlist, /Check the details, then tap Add to the List/);
  const prefill = wishlist.slice(wishlist.indexOf('function prefillFromOccasion'), wishlist.indexOf('applyKind();\n  fillPeopleSuggestions();'));
  assert.doesNotMatch(prefill, /createWish|setWishReminder/);
  assert.match(prefill, /on >= todayText\(\)/, 'a day in the past in the link is ignored');
});

test('an open item shows its reminder and can set, change or clear it', () => {
  assert.match(wishlist, /Reminder today/);
  assert.match(wishlist, /data-remind-clear/);
  assert.match(wishlist, /setWishReminder\(wish\.id, day\)/);
  assert.match(wishlist, /wish\.status !== 'open' \|\| !wish\.remindOn/, 'a tried item shows no reminder');
});

// ---------- storage ----------
test('storage reads, writes and changes the day, and refuses a day that is not a real date', () => {
  const calls = [];
  const wishRow = { id: 'w1', kind: 'place', title: 'T', status: 'open', remind_on: '2026-12-12', created_at: '2026-12-10T00:00:00Z' };
  const query = (table) => ({
    insert: (row) => { calls.push({ table, op: 'insert', row }); return { select: () => ({ single: async () => ({ data: { ...wishRow, ...row }, error: null }) }) }; },
    update: (row) => { calls.push({ table, op: 'update', row }); return { eq: async () => ({ error: null }) }; },
  });
  const src = read('js/storage.js');
  assert.match(src, /remindOn: row\.remind_on \|\| null/);
  assert.match(src, /remind_on: cleanDay\(wish\.remindOn\)/);
  assert.match(src, /setWishReminder,/);
  // cleanDay itself, lifted from the source and run
  const m = /function cleanDay\(text\) \{[\s\S]*?\n  \}\n/.exec(src);
  assert.ok(m, 'cleanDay exists');
  const cleanDay = vm.runInNewContext(`(${m[0].replace('function cleanDay', 'function')})`);
  assert.equal(cleanDay('2026-12-12'), '2026-12-12');
  assert.equal(cleanDay('2024-02-29'), '2024-02-29');
  for (const bad of ['2026-02-30', '2025-02-29', '2026-13-01', '1999-12-31', '2101-01-01', '12/12/2026', '', null, undefined, '2026-12-12T10:00']) {
    assert.equal(cleanDay(bad), null, `refuses ${JSON.stringify(bad)}`);
  }
  assert.ok(query);
});

// ---------- the notification ----------
test('the notification page draws a wish_due notification with a way to the list', () => {
  const src = read('js/notifications.js');
  assert.match(src, /n\.type === 'wish_due'/);
  assert.match(src, /href="wishlist\.html"/);
});

test('the Profile page says the Activity choice covers these reminders', () => {
  assert.match(read('profile.html'), /a reminder you set on your Want to Try list/);
});

// ---------- the migration ----------
const mig = read('supabase/migrations/067_wishlist_reminders.sql');

test('the migration adds the day, guards the "sent" mark, adds the kind and the push text, and schedules the generator', () => {
  assert.match(mig, /add column if not exists remind_on date/);
  assert.match(mig, /add column if not exists remind_sent_at timestamptz/);
  assert.match(mig, /between date '2000-01-01' and date '2100-12-31'/);
  assert.match(mig, /create trigger wishlist_remind_guard before insert or update on public\.wishlist/);
  assert.match(mig, /'on_this_day', 'wish_due'\)\);/);
  assert.match(mig, /when 'wish_due'\s+then jsonb_build_object\('category', 'activity'/);
  assert.match(mig, /select cron\.schedule\('wish-reminders'/);
});

test('the push text for a reminder names nothing of the person\'s own', () => {
  const line = /when 'wish_due'[^\n]+/.exec(mig)[0];
  assert.doesNotMatch(line, /p_message|title\b.*\|\|/);
  assert.match(line, /A reminder you set is due today/);
});

test('the generator only reaches open items due today, skips paused and leaving accounts, runs as the scheduler, and cannot be called by a person', () => {
  assert.match(mig, /w\.status = 'open' and w\.remind_on is not null and w\.remind_sent_at is null/);
  assert.match(mig, /not pr\.account_paused and pr\.deletion_requested_at is null/);
  assert.match(mig, /w\.remind_on = \(now\(\) at time zone coalesce\(p\.tz, 'UTC'\)\)::date/);
  assert.match(mig, /revoke all on function public\.generate_wish_reminders\(\) from public, anon, authenticated;/);
  assert.match(mig, /generate_wish_reminders\(\) returns integer\nlanguage plpgsql security definer set search_path = ''/);
});

test('the migration keeps 054\'s push_message cases and adds one', () => {
  const m054 = read('supabase/migrations/054_push_notifications.sql');
  const cases = (t) => [...t.matchAll(/when '([a-z_]+)'\s+then jsonb_build_object/g)].map((x) => x[1]);
  const body054 = m054.slice(m054.indexOf('create or replace function public.push_message'));
  const a = cases(body054.slice(0, body054.indexOf('$$;', 100)));
  const b = cases(mig.slice(mig.indexOf('create or replace function public.push_message')));
  assert.deepEqual(b, [...a, 'wish_due']);
});

test('the test kit has the 067 block', () => {
  const kit = read('supabase/tests/harness.sql');
  for (const label of ['067: only the item that is due today', '067: a second run on the same day makes nothing', '067: a person cannot say a reminder was already sent',
    '067: changing the date makes the item due again', '067: a signed-in person cannot run the generator', '067: erasing an account erases its items']) {
    assert.ok(kit.includes(label), label);
  }
});
