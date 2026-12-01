// The structure comparison can leave out the food knowledge graph (migrations 058 to 060 and later knowledge-graph work, parked on the
// beta stage by the owner, supabase/PARKED.txt), only when asked with --ignore-kg, and never hides anything that is not the knowledge graph.
// Self-contained: it needs no knowledge-graph migration, so it can run on a branch that does not carry them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('../scripts/compare_structure.py', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'cmpkg-'));
const write = (name, obj) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(obj)); return p; };
const run = (a, b, ...flags) => spawnSync('python3', ['-I', script, a, b, ...flags], { encoding: 'utf8' });

// what production has (the structure before the knowledge graph)
const base = {
  tables: ['entries [rls=true,force=false]', 'profiles [rls=true,force=false]'],
  columns: ['entries.food text', 'profiles.id uuid not null'],
  constraints: ['entries entries_pkey PRIMARY KEY (id)'],
  indexes: ['entries CREATE UNIQUE INDEX entries_pkey ON public.entries USING btree (id)'],
  policies: ['public.entries entries: owner has full access ALL {authenticated} using=(user_id = auth.uid()) check=-'],
  triggers: ['CREATE TRIGGER entries_touch BEFORE UPDATE ON public.entries FOR EACH ROW EXECUTE FUNCTION touch()'],
  functions: ['bb_visible_people() definer=true volatility=s config=- body=aaaaaaaaaaaa can_call=authenticated'],
  views: ['entry_signatures options=- def=bbbbbbbbbbbb'],
  table_grants: ['entries authenticated DELETE,INSERT,SELECT,UPDATE'],
  extensions: ['pg_cron'],
};
// everything migrations 058 to 060 add, as the fingerprint query prints it (taken from the beta stage on 2026-11-24)
const kgExtra = {
  tables: ['kg_sources [rls=true,force=false]', 'canonical_dishes [rls=true,force=false]', 'dish_aliases [rls=true,force=false]', 'venues [rls=true,force=false]',
    'venue_menu_items [rls=true,force=false]', 'entry_resolutions [rls=true,force=false]', 'meal_companions [rls=true,force=false]',
    'canonical_ingredients [rls=true,force=false]', 'dish_ingredients [rls=true,force=false]', 'dish_components [rls=true,force=false]'],
  columns: ['entries.spice_level smallint', 'venues.name text not null', 'meal_companions.entry_id uuid not null', 'entry_resolutions.entry_id uuid not null'],
  constraints: ['entries entries_spice_level_chk CHECK (((spice_level IS NULL) OR ((spice_level >= 1) AND (spice_level <= 5))))',
    'venues venues_pkey PRIMARY KEY (id)', 'entry_resolutions entry_resolutions_dish_chk CHECK (((canonical_dish_id IS NULL) OR (dish_confidence IS NOT NULL)))'],
  indexes: ['venues CREATE INDEX venues_owner_idx ON public.venues USING btree (owner_id)', 'dish_aliases CREATE INDEX dish_aliases_alias_trgm_idx ON public.dish_aliases USING gin (alias_norm extensions.gin_trgm_ops)'],
  policies: ['public.venues venues: public ones and your own private ones SELECT {authenticated} using=(owner_id IS NULL) check=-'],
  triggers: ['CREATE TRIGGER entries_kg_resolve AFTER INSERT OR UPDATE OF food ON public.entries FOR EACH ROW EXECUTE FUNCTION entries_kg_resolve()',
    'CREATE TRIGGER venues_private_cap BEFORE INSERT ON public.venues FOR EACH ROW EXECUTE FUNCTION venues_private_cap()'],
  functions: ['kg_norm(p text) definer=false volatility=i config=- body=cccccccccccc can_call=authenticated,service_role',
    'admin_kg_unresolved_terms(p_limit integer) definer=true volatility=s config=- body=dddddddddddd can_call=authenticated',
    'bb_community_dishes(p_a text) definer=true volatility=s config=- body=eeeeeeeeeeee can_call=authenticated',
    'entries_kg_resolve() definer=true volatility=v config=- body=ffffffffffff can_call=-', 'venues_private_cap() definer=true volatility=v config=- body=111111111111 can_call=-'],
  views: ['kg_meal_facts options=- def=222222222222', 'kg_dish_terms options=- def=333333333333', 'community_dish_consensus options=- def=444444444444'],
  table_grants: ['venues authenticated DELETE,INSERT,SELECT,UPDATE', 'kg_dish_terms authenticated SELECT'],
  extensions: ['pg_trgm'],
};
// 062 (2026-12-01): the cuisine list and the columns it added, in the same shapes
kgExtra.tables.push('kg_cuisines [rls=true,force=false]');
kgExtra.columns.push('kg_cuisines.slug text not null', 'canonical_ingredients.diet_markers text[] not null default \'{}\'::text[]');
kgExtra.constraints.push('canonical_dishes canonical_dishes_cuisine_family_fkey FOREIGN KEY (cuisine_family) REFERENCES kg_cuisines(slug)', 'kg_cuisines kg_cuisines_pkey PRIMARY KEY (slug)');
kgExtra.policies.push('public.kg_cuisines kg_cuisines: signed-in people can read it SELECT {authenticated} using=true check=-');
kgExtra.table_grants.push('kg_cuisines authenticated SELECT');
const merge = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, [...(a[k] || []), ...(b[k] || [])]]));
const prod = write('prod.json', base);
const beta = write('beta.json', merge(base, kgExtra));

test('without the flag, the knowledge graph shows up as a difference (nothing is hidden by default)', () => {
  const r = run(beta, prod);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /meal_companions/);
  assert.match(r.stdout, /entries\.spice_level/);
});

test('with the flag, every knowledge-graph object is left out and the two stages compare equal', () => {
  const r = run(beta, prod, '--ignore-kg');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('with the flag, a difference that is not the knowledge graph is still reported, in every category', () => {
  const other = {
    tables: ['push_outbox [rls=true,force=false]', 'venues_old [rls=true,force=false]'],
    columns: ['entries.spice text', 'profiles.venues text', 'push_outbox.id bigint not null'],
    constraints: ['entries entries_other_chk CHECK (true)', 'notifications notifications_type_chk CHECK (true)'],
    indexes: ['push_outbox CREATE INDEX push_outbox_waiting ON public.push_outbox USING btree (send_after)'],
    policies: ['public.push_devices push_devices: read own SELECT {authenticated} using=true check=-'],
    triggers: ['CREATE TRIGGER notifications_queue_push AFTER INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION queue_push_for_notification()'],
    functions: ['register_push_device(p_kind text) definer=true volatility=v config=- body=999999999999 can_call=authenticated', 'kgx_helper() definer=false volatility=i config=- body=888888888888 can_call=-'],
    views: ['push_view options=- def=777777777777'],
    table_grants: ['push_devices authenticated SELECT'],
    extensions: ['pgcrypto'],
  };
  const p = write('beta-other.json', merge(merge(base, kgExtra), other));
  const r = run(p, prod, '--ignore-kg');
  assert.equal(r.status, 1);
  for (const must of ['push_outbox [rls', 'venues_old', 'entries.spice text', 'profiles.venues', 'entries_other_chk', 'notifications_type_chk', 'push_outbox_waiting',
    'push_devices: read own', 'notifications_queue_push', 'register_push_device', 'kgx_helper', 'push_view', 'push_devices authenticated', 'pgcrypto']) {
    assert.ok(r.stdout.includes(must), `still reported: ${must}`);
  }
  for (const mustNot of ['meal_companions', 'entries_kg_resolve', 'spice_level', 'kg_norm', 'pg_trgm', 'venues_private_cap', 'community_dish_consensus']) {
    assert.ok(!r.stdout.includes(mustNot), `left out: ${mustNot}`);
  }
});

test('the flags combine: hackathon objects, the test kit and the knowledge graph can all be left out together', () => {
  const p = write('beta-all.json', merge(merge(base, kgExtra), { tables: ['tw_orgs [rls=true,force=false]'], functions: ['test_harness_x() definer=true'] }));
  assert.equal(run(p, prod, '--ignore-test-kit', '--ignore-hackathon', '--ignore-kg').status, 0);
  assert.equal(run(p, prod, '--ignore-kg').status, 1, 'the other leftovers are still reported when only --ignore-kg is given');
});
