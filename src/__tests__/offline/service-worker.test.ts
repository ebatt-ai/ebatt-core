import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { loadServiceWorker, type SwRequestInit, type SwSandbox } from '../../../scripts/lib/sw-sandbox';

describe('Service Worker (public/sw.js)', () => {
  it('should exist as a file', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toBeTruthy();
  });

  it('should define CACHE_VERSION constant', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("CACHE_VERSION = 'ebatt-v3'");
  });

  it('should register install, activate, and fetch event listeners', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("addEventListener('install'");
    expect(content).toContain("addEventListener('activate'");
    expect(content).toContain("addEventListener('fetch'");
  });

  it('should precache the offline fallback page', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("'/offline'");
  });

  it('should use skipWaiting in install handler', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain('self.skipWaiting()');
  });

  it('should use clients.claim in activate handler', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain('self.clients.claim()');
  });

  it('should have cache-first strategy for static assets', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("url.pathname.startsWith('/_next/static/')");
    expect(content).toContain('cacheFirstWithNetwork');
  });

  it('should have navigation handler for page requests', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("request.mode === 'navigate'");
    expect(content).toContain('navigationHandler');
  });

  it('should only handle same-origin GET requests', () => {
    const swPath = resolve(__dirname, '../../../public/sw.js');
    const content = readFileSync(swPath, 'utf-8');
    expect(content).toContain("url.origin !== self.location.origin");
    expect(content).toContain("request.method !== 'GET'");
  });
});

const SW_SOURCE = readFileSync(resolve(__dirname, '../../../public/sw.js'), 'utf-8');
const ORIGIN = 'https://ebatt.test';
const CURRENT_CACHE = 'ebatt-v3-static';

/** The precache list as sw.js declares it, so these cases track the list instead of copying it. */
const PRECACHE_PATHS = [
  ...(/const PRECACHE_URLS = \[([\s\S]*?)\];/.exec(SW_SOURCE)?.[1] ?? '').matchAll(/'([^']+)'/g),
].map((match) => match[1]);

/** Loads sw.js with a stub network, seeds what older workers left behind, installs and activates. */
async function bootWorker(isOffline: () => boolean): Promise<SwSandbox> {
  const sw = loadServiceWorker(SW_SOURCE, ORIGIN, async (request) => {
    if (isOffline()) throw new TypeError('Failed to fetch');
    return new Response(`body of ${new URL(request.url).pathname}`);
  });
  // What the pre-EBATT-538 worker left behind: per-user API data and page HTML.
  sw.seed('ebatt-v1-api', '/api/v1/projects', '{"stale":true}');
  sw.seed('ebatt-v1-static', '/projects/p1', '<html>stale</html>');
  // What the ebatt-v2 catch-all could leave behind: any same-origin GET (#1161).
  sw.seed('ebatt-v2-static', '/projects/123/export', 'stale per-user export');
  await sw.install();
  await sw.activate();
  return sw;
}

// EBATT-538 (D7, #1139): the worker runs in scripts/lib/sw-sandbox.ts, so these cases
// assert what it stores and whether it answers, not what its source text says.
describe('Service Worker fetch policy (EBATT-538, D7)', () => {
  const PER_USER_KEY = /\/api\/|[?&]_rsc(=|&|$)/;
  const PER_USER: Array<[string, string, SwRequestInit]> = [
    ['an /api/ GET', '/api/v1/projects', {}],
    ['an /api/ document navigation', '/api/v1/packages/download?docId=d1', { mode: 'navigate' }],
    ['an RSC request', '/projects/p1?_rsc=abc12', { headers: { RSC: '1' } }],
    ['an RSC request without ?_rsc=', '/projects/p1', { headers: { RSC: '1' } }],
    ['a /_next/data/ request', '/_next/data/build/projects.json', {}],
  ];
  let sw: SwSandbox;
  let offline: boolean;

  beforeEach(async () => {
    offline = false;
    sw = await bootWorker(() => offline);
  });

  it('precaches the offline page and deletes every older cache (ebatt-v1, ebatt-v2) on activate', async () => {
    const entries = await sw.entries();
    expect(Object.keys(entries)).toEqual([CURRENT_CACHE]);
    expect(entries[CURRENT_CACHE]).toHaveProperty([`${ORIGIN}/offline`]);
  });

  it.each(PER_USER)('does not answer %s', async (_label, path, init) => {
    expect((await sw.fetch(path, init)).responded).toBe(false);
  });

  it('serves a navigation from the network without storing it', async () => {
    const outcome = await sw.fetch('/projects/p1', { mode: 'navigate' });
    expect(await outcome.response?.text()).toBe('body of /projects/p1');
    expect((await sw.entries())[CURRENT_CACHE]).not.toHaveProperty([`${ORIGIN}/projects/p1`]);
  });

  it('answers a failed navigation with the offline page, never a stale copy', async () => {
    offline = true;
    const outcome = await sw.fetch('/projects/p1', { mode: 'navigate' });
    expect(await outcome.response?.text()).toBe('body of /offline');
  });

  it('still caches hashed static assets', async () => {
    expect((await sw.fetch('/_next/static/chunks/app.js')).responded).toBe(true);
    expect((await sw.entries())[CURRENT_CACHE]).toHaveProperty([`${ORIGIN}/_next/static/chunks/app.js`]);
  });

  it('stores no /api/ or _rsc URL after a mixed session', async () => {
    for (const [, path, init] of PER_USER) await sw.fetch(path, init);
    await sw.fetch('/projects/p1', { mode: 'navigate' });
    const keys = Object.values(await sw.entries()).flatMap((cache) => Object.keys(cache));
    expect(keys.filter((key) => PER_USER_KEY.test(key))).toEqual([]);
  });
});

// EBATT-BUGFIX-1161: only an explicit allow-list is answered; every other request is
// left to the browser, so a per-user GET outside /api/ is never stored or served stale.
describe('Service Worker allow-list (EBATT-BUGFIX-1161)', () => {
  const NOT_ALLOW_LISTED = ['/projects/123/export', '/some/page-route.pdf?x=1', '/api/x'];
  let sw: SwSandbox;
  let offline: boolean;

  beforeEach(async () => {
    offline = false;
    sw = await bootWorker(() => offline);
  });

  it('parses the precache list from sw.js', () => {
    expect(PRECACHE_PATHS).toHaveLength(5);
  });

  it.each(['/_next/static/x.js', '/icons/a.png', '/fonts/f.woff2', '/manifest.json'])(
    'answers allow-listed static asset %s',
    async (path) => {
      expect((await sw.fetch(path)).responded).toBe(true);
    },
  );

  // '/' and '/offline' are fetched without mode: 'navigate', so they reach the allow-list branch.
  it.each(PRECACHE_PATHS)('answers precached path %s', async (path) => {
    expect((await sw.fetch(path)).responded).toBe(true);
  });

  it.each(NOT_ALLOW_LISTED)('leaves %s to the browser', async (path) => {
    expect((await sw.fetch(path)).responded).toBe(false);
  });

  it('stores none of the non-allow-listed requests', async () => {
    for (const path of NOT_ALLOW_LISTED) await sw.fetch(path);
    const stored = Object.values(await sw.entries()).flatMap((cache) => Object.keys(cache));
    expect(stored).not.toContain(`${ORIGIN}/projects/123/export`);
    expect(stored).not.toContain(`${ORIGIN}/some/page-route.pdf?x=1`);
  });

  it('still sends a navigation to a non-allow-listed path through navigationHandler', async () => {
    const online = await sw.fetch('/some/page-route.pdf?x=1', { mode: 'navigate' });
    expect(online.responded).toBe(true);
    expect(await online.response?.text()).toBe('body of /some/page-route.pdf');
    offline = true;
    const fallback = await sw.fetch('/some/page-route.pdf?x=1', { mode: 'navigate' });
    expect(await fallback.response?.text()).toBe('body of /offline');
  });

  it('a cache-version bump deletes the old cache on activate', async () => {
    const names = Object.keys(await sw.entries());
    expect(names).not.toContain('ebatt-v2-static');
    expect(names).toEqual([CURRENT_CACHE]);
  });
});
