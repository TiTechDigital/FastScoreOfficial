// Folds `expo export --platform web` output into one self-contained HTML file.
//
// The page it produces is served from a host that blocks every external and
// relative fetch, so nothing may stay a separate file: the JS bundle is inlined
// and each `/assets/...` path the bundle carries is rewritten to a data: URI.
//
// Only the fonts the app actually asks for are inlined. The export ships every
// weight of both Barlow families and all 18 vector-icon sets (7.9MB); the app
// loads seven Barlow weights and MaterialCommunityIcons. Inlining the rest
// would triple the page for glyphs nothing renders.

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DIST = new URL('../dist-web/', import.meta.url).pathname;

const FONTS_USED = [
  'Barlow_400Regular', 'Barlow_500Medium', 'Barlow_600SemiBold', 'Barlow_700Bold',
  'BarlowCondensed_500Medium', 'BarlowCondensed_600SemiBold', 'BarlowCondensed_700Bold',
  'MaterialCommunityIcons',
];

// A .ttf is kept only on an exact stem match, so Barlow_400Regular does not drag
// in Barlow_400Regular_Italic. Non-font assets are small and all kept.
const keep = (path) => {
  if (!path.endsWith('.ttf')) return true;
  const stem = path.split('/').pop().split('.')[0];
  return FONTS_USED.includes(stem);
};

const mime = (p) =>
  p.endsWith('.ttf') ? 'font/ttf'
  : p.endsWith('.png') ? 'image/png'
  : p.endsWith('.jpg') ? 'image/jpeg'
  : p.endsWith('.svg') ? 'image/svg+xml'
  : 'application/octet-stream';

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});

const assetDir = join(DIST, 'assets');
let inlined = 0, skipped = 0, bytes = 0;

// Longest path first: no asset path may be rewritten by a prefix of itself.
const assets = walk(assetDir)
  .map((full) => ({ full, url: '/assets/' + relative(assetDir, full).split('\\').join('/') }))
  .sort((a, b) => b.url.length - a.url.length);

const jsName = readdirSync(join(DIST, '_expo/static/js/web')).find((f) => f.endsWith('.js'));
let js = readFileSync(join(DIST, '_expo/static/js/web', jsName), 'utf8');

// The export inlines data/config.ts verbatim, API keys included, and this page
// is published to a URL. The keys cannot function there anyway — the host's CSP
// blocks every external request, so no provider call leaves the page — but they
// would still be readable in the source. Stripping them costs no behaviour.
//
// Values are read out of config.ts rather than hardcoded, so a key added or
// rotated there is still caught here.
const config = readFileSync(new URL('../data/config.ts', import.meta.url).pathname, 'utf8');
const secrets = [...config.matchAll(/(\w*(?:KEY|TOKEN))\s*=\s*['"]([^'"]{12,})['"]/g)]
  .filter(([, name]) => name !== 'API_BASE');

let scrubbed = 0;
for (const [, name, value] of secrets) {
  if (!js.includes(value)) continue;
  js = js.split(value).join('__REDACTED__');
  scrubbed++;
  console.log(`redacted ${name}`);
}
if (scrubbed !== secrets.length) {
  console.warn(`WARNING: ${secrets.length - scrubbed} configured secret(s) not found in bundle`);
}

for (const { full, url } of assets) {
  if (!js.includes(url)) continue;
  if (!keep(url)) { skipped++; continue; }
  const buf = readFileSync(full);
  bytes += buf.length;
  inlined++;
  js = js.split(url).join(`data:${mime(url)};base64,${buf.toString('base64')}`);
}

// The host wraps this file in <!doctype html><head></head><body>, so only page
// content is emitted — no <html>/<head>/<body> of our own.
//
// `</script` inside the bundle would close the tag early; the escape is inert
// to the JS parser but stops the HTML parser from seeing a terminator.
// Expo Router resolves the initial route from location.pathname, and the host
// serves this page from an arbitrary path. Left alone the router matches that
// path against the app's routes, finds nothing, and renders Unmatched Route
// instead of the app. Rewriting to "/" before the bundle evaluates is what puts
// it on the welcome screen. It is a no-op when the page is already at the root,
// and history is unavailable on opaque origins, hence the try/catch.
const routerShim = `
try {
  if (location.pathname !== '/') history.replaceState(null, '', '/');
} catch (e) {}
`;

const html = `<title>FastScore</title>
<style>
  html, body { height: 100%; margin: 0; overflow: hidden; background: #fff; }
  #root { display: flex; height: 100%; flex: 1; }
</style>
<div id="root"></div>
<script>${routerShim}</script>
<script>${js.split('</script').join('<\\/script')}</script>
`;

const out = join(DIST, 'fastscore-standalone.html');
writeFileSync(out, html);

const mb = (n) => (n / 1024 / 1024).toFixed(2) + 'MB';
console.log(`inlined ${inlined} assets (${mb(bytes)}), skipped ${skipped} unused fonts`);
console.log(`bundle ${mb(js.length)} -> page ${mb(html.length)}`);
console.log(out);
