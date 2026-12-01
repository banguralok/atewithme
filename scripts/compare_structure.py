"""Compare two database structure fingerprints (audit item 14.4).

    python3 scripts/compare_structure.py beta.json prod.json
    python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit
    python3 scripts/compare_structure.py beta.json prod.json --ignore-test-kit --ignore-hackathon --ignore-kg

--ignore-hackathon leaves out objects of the unrelated hackathon apps that share the beta stage for now (public.tw_* tables and
anything else whose name starts with tw_; see "Unrelated projects on the beta stage" in supabase/ENVIRONMENTS.md). They are not
part of 8w/me and are not drift. It is off by default, so nothing is hidden unless you ask.

--ignore-kg leaves out the food knowledge graph (migrations 058 to 060 and any later knowledge-graph migration), which the owner keeps
on the beta stage only until its structure has matured (supabase/PARKED.txt). It matches by name only: the tables and views listed in
KG_RELATIONS or named kg_* (and everything hanging off them: columns, constraints, indexes, policies, triggers, grants), the functions named kg_*,
admin_kg_*, bb_community_dishes and the three trigger functions, the columns and constraint the knowledge graph added to entries,
and the pg_trgm extension. It is off by default. When a new knowledge-graph migration adds an object whose name is not covered, add
it here (tests/kg-schema.test.mjs fails on the knowledge-graph branch until you do) and remove this flag when the owner un-parks it.

Each file is the single value returned by supabase/ci/structure_fingerprint.sql (run read-only on that project). Prints, for each
category, what is only in the first, what is only in the second. Exit status 0 when they are identical, 1 when they differ
(so it can gate a release), 2 on a usage problem. Secrets and row data are not in the files, only the shape.
"""
import json
import re
import sys

# a name that starts with tw_ (TerraWatch) and is not the tail of a longer word: public.tw_orgs, tw_orgs.id ... but not "network_"
HACKATHON = re.compile(r'(?<![A-Za-z0-9])tw_[a-z0-9_]+')

# Food knowledge graph (migrations 058 to 060, parked on the beta stage; supabase/PARKED.txt). Keep in step with those migrations.
KG_RELATIONS = (
    'kg_sources', 'canonical_ingredients', 'canonical_dishes', 'dish_ingredients', 'dish_components', 'dish_aliases', 'kg_dish_terms',
    'venues', 'venue_menu_items', 'entry_resolutions', 'meal_companions', 'kg_meal_facts', 'community_dish_consensus',
)
KG_FUNCTIONS = r'(?:kg_[a-z0-9_]+|admin_kg_[a-z0-9_]+|bb_community_dishes|entries_kg_resolve|venues_private_cap|meal_companions_cap)'
_REL = '(?:' + '|'.join(KG_RELATIONS) + '|kg_[a-z0-9_]+)'   # any table or view named kg_* is the knowledge graph too
KG_PATTERNS = {
    'tables': re.compile(r'^' + _REL + r' \['),
    'columns': re.compile(r'^(?:' + _REL + r'\.|entries\.spice_level )'),
    'constraints': re.compile(r'^(?:' + _REL + r' |entries entries_spice_level_chk )'),
    'indexes': re.compile(r'^' + _REL + r' '),
    'policies': re.compile(r'^public\.' + _REL + r' '),
    'triggers': re.compile(r'(?: ON public\.' + _REL + r' | TRIGGER entries_kg_resolve )'),
    'functions': re.compile(r'^' + KG_FUNCTIONS + r'\('),
    'views': re.compile(r'^' + _REL + r' options='),
    'table_grants': re.compile(r'^' + _REL + r' '),
    'extensions': re.compile(r'^pg_trgm$'),
}


def is_kg(cat, line):
    pat = KG_PATTERNS.get(cat)
    return bool(pat and pat.search(line))


def load(path):
    with open(path) as fh:
        text = fh.read().strip()
    data = json.loads(text)
    # the tool that fetched it may have wrapped the value in a list or in {"structure": ...}
    if isinstance(data, list):
        data = data[0]
    if isinstance(data, dict) and 'structure' in data:
        data = data['structure']
    if isinstance(data, str):
        data = json.loads(data)
    if not isinstance(data, dict):
        raise SystemExit(f'{path}: not a structure fingerprint')
    return data


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 2:
        print(__doc__)
        return 2
    a, b = load(args[0]), load(args[1])
    ignore_kit = '--ignore-test-kit' in argv
    ignore_hack = '--ignore-hackathon' in argv
    ignore_kg = '--ignore-kg' in argv
    differ = 0
    for cat in sorted(set(a) | set(b)):
        ia, ib = a.get(cat, []), b.get(cat, [])
        if ignore_kit:
            ia = [x for x in ia if 'test_harness' not in x]
            ib = [x for x in ib if 'test_harness' not in x]
        if ignore_hack:
            ia = [x for x in ia if not HACKATHON.search(x)]
            ib = [x for x in ib if not HACKATHON.search(x)]
        if ignore_kg:
            ia = [x for x in ia if not is_kg(cat, x)]
            ib = [x for x in ib if not is_kg(cat, x)]
        only_a = sorted(set(ia) - set(ib))
        only_b = sorted(set(ib) - set(ia))
        if not only_a and not only_b:
            print(f'  same      {cat} ({len(ia)})')
            continue
        differ += 1
        print(f'  DIFFERENT {cat}: {len(only_a)} only in {args[0]}, {len(only_b)} only in {args[1]}')
        for x in only_a[:40]:
            print(f'      + {x[:200]}')
        for x in only_b[:40]:
            print(f'      - {x[:200]}')
    print(f'\n{differ} categor{"y differs" if differ == 1 else "ies differ"}.')
    return 1 if differ else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
