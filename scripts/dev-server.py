"""Local dev server for 8w/me.

    python3 scripts/dev-server.py            # the real app, talking to Supabase
    python3 scripts/dev-server.py 5173 --demo  # seeded demo data, no network
    python3 scripts/dev-server.py 5175 --beta  # the real app against the BETA STAGE project

--demo injects dev/seed.js and dev/fake-supabase.js into every page, right
after the Supabase CDN script, so the whole app runs against ~1,200 invented
meals across three years, four countries and five households. It is the only
way to develop features that need a history the real beta cannot have yet.

--beta points the app at the separate beta-stage Supabase project (a masked
copy of production, see supabase/ENVIRONMENTS.md) instead of production, and
draws a banner on every page so it cannot be mistaken for the real thing. The
project URL and its public key live in dev/beta.local.json, which git ignores.
Sign in with a login created in the beta project's dashboard (Authentication >
Users > Add user): the copied test accounts have no passwords.

The injection happens HERE, in the server, on the way out. No page in the
repo mentions the demo harness, so there is no flag in the shipped app that
could be flipped by accident and nothing to strip before deploying.
"""

import http.server
import io
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

args = [a for a in sys.argv[1:]]
DEMO = '--demo' in args
BETA = '--beta' in args
args = [a for a in args if not a.startswith('--')]
PORT = int(args[0]) if args else 5173

if DEMO and BETA:
    sys.exit('Use either --demo or --beta, not both.')

BETA_CONFIG = {}
if BETA:
    cfg_path = os.path.join(ROOT, 'dev', 'beta.local.json')
    try:
        with open(cfg_path) as fh:
            BETA_CONFIG = json.load(fh)
        BETA_CONFIG['url'], BETA_CONFIG['key']
    except (OSError, ValueError, KeyError):
        sys.exit('--beta needs dev/beta.local.json with {"url": "...", "key": "..."} '
                 '(the beta-stage project URL and its public key).')
    if 'gbuuolhtsfzsaldsprfl' in BETA_CONFIG['url']:
        sys.exit('dev/beta.local.json points at PRODUCTION. Refusing to start.')

CDN_TAG = b'<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>'
DEMO_TAGS = (
    b'\n<!-- injected by scripts/dev-server.py --demo -->\n'
    b'<script src="/dev/seed.js"></script>\n'
    b'<script src="/dev/fake-supabase.js"></script>'
)


BETA_BANNER = (
    b'\n<!-- injected by scripts/dev-server.py --beta -->\n'
    b'<div style="position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#b45309;'
    b'color:#fff;font:600 12px/1.4 system-ui,sans-serif;text-align:center;padding:4px 8px;'
    b'pointer-events:none">BETA STAGE &mdash; masked test data, not the live app</div>\n'
)


class DevHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        super().end_headers()

    def send_head(self):
        if not (DEMO or BETA):
            return super().send_head()

        if BETA and self.path.split('?')[0] == '/js/supabase-config.js':
            body = (
                "// served by scripts/dev-server.py --beta (not the file on disk)\n"
                f"const SUPABASE_URL = {json.dumps(BETA_CONFIG['url'])};\n"
                f"const SUPABASE_ANON_KEY = {json.dumps(BETA_CONFIG['key'])};\n"
                "const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);\n"
            ).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            return io.BytesIO(body)

        path = self.translate_path(self.path)
        if os.path.isdir(path):
            index = os.path.join(path, 'index.html')
            if os.path.exists(index):
                path = index
        if not path.endswith('.html') or not os.path.exists(path):
            return super().send_head()

        with open(path, 'rb') as fh:
            body = fh.read()

        if DEMO and CDN_TAG in body:
            body = body.replace(CDN_TAG, CDN_TAG + DEMO_TAGS, 1)
        if BETA and b'</body>' in body:
            body = body.replace(b'</body>', BETA_BANNER + b'</body>', 1)

        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()

        return io.BytesIO(body)


os.chdir(ROOT)
if DEMO:
    print('*** DEMO MODE — seeded data, nothing reaches Supabase ***')
if BETA:
    print(f"*** BETA STAGE — talking to {BETA_CONFIG['url']} (masked copy of production) ***")
print(f'8w/me on http://localhost:{PORT}')
http.server.test(HandlerClass=DevHandler, port=PORT)
