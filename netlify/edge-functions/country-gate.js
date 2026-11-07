// The country gate (audit item 2.13, row 18.74): a visitor from a country 8w/me is not offered in sees one plain page instead of the
// app. The rules (which countries, which pages stay open) are in lib/country-rules.mjs. Runs on pages only (the excluded paths are the
// files a page loads), looks at the country Netlify works out from the IP address, and never gets in the way of a person it cannot place.
//   * fail open: any error here lets the request through (and onError: 'bypass' does the same if the function itself breaks);
//   * kill switch: set COUNTRY_GATE=off in Netlify's environment variables and redeploy, and nobody is stopped.
import { shouldBlock } from './lib/country-rules.mjs';

export default async (request, context) => {
  try {
    const off = typeof Deno !== 'undefined' && Deno.env.get('COUNTRY_GATE') === 'off';
    const country = context.geo && context.geo.country ? context.geo.country.code : '';
    const { pathname } = new URL(request.url);
    if (!shouldBlock({ country, pathname, method: request.method, off })) return context.next();
    const page = await context.rewrite('/not-available.html');
    const headers = new Headers(page.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Robots-Tag', 'noindex');
    return new Response(page.body, { status: 403, headers });
  } catch (err) {
    return context.next();
  }
};

export const config = {
  path: '/*',
  excludedPath: [
    '/css/*', '/js/*', '/fonts/*', '/icons/*',
    '/*.js', '/*.css', '/*.json', '/*.png', '/*.jpg', '/*.jpeg', '/*.webp', '/*.svg', '/*.ico', '/*.woff2', '/*.txt', '/*.xml', '/*.map',
  ],
  onError: 'bypass',
};
