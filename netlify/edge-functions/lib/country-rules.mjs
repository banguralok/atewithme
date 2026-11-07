// Which countries 8w/me is offered in, and which pages stay open to everyone (audit item 2.13, row 18.74). Plain data and one
// function, no Netlify or Deno calls, so tests/country-gate.test.mjs runs it in Node.
//
// An ALLOW-list: a country that is not named here sees the "not available in your country yet" page. Adding a country (the plan
// names parts of Africa next) is one line below, after a look at what its law asks (the owner's list and notes: row 18.74).
export const ALLOWED_COUNTRIES = [
  'US', 'CA', 'GB', 'AU', 'CH', 'IN', 'SG', 'MY', 'AE',
  // United States territories, which are under the same law as the United States.
  'PR', 'GU', 'VI', 'AS', 'MP',
];

// Pages anyone can read from anywhere, so a person who is somewhere we are not offered can still read the Terms and the Privacy Policy,
// write to us and ask for their data to be exported or deleted (the right to do so does not depend on where they are standing today).
export const OPEN_PAGES = [
  'not-available', 'terms', 'privacy', 'contact', 'help', 'accessibility', 'delete-account',
];

// What the gate does with a request. { country } is the two-letter code Netlify works out from the visitor's IP address (it can be
// missing: a VPN, a private network, a lookup that failed). Missing means let in: the gate stops the places we have decided against,
// it does not lock out a person it cannot place. `off` is the kill switch (the COUNTRY_GATE=off setting on Netlify).
export function shouldBlock({ country, pathname, method = 'GET', off = false }) {
  if (off) return false;
  const verb = String(method || 'GET').toUpperCase();
  if (verb !== 'GET' && verb !== 'HEAD') return false;
  const code = String(country || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return false;
  if (ALLOWED_COUNTRIES.includes(code)) return false;
  const page = String(pathname || '/').toLowerCase().replace(/\/+$/, '').replace(/^\//, '').replace(/\.html$/, '');
  if (OPEN_PAGES.includes(page)) return false;
  if (page.startsWith('.well-known/') || page === 'robots.txt') return false;
  return true;
}
