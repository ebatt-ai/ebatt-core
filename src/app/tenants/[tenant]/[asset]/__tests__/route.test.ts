/**
 * EBATT-960 Sprint 2 — GET /tenants/[tenant]/[asset] route tests (SPEC §4.4 + amendment A8).
 *
 * The route reads a whitelisted tenant asset from LOGO_STORAGE. The context idiom is copied from
 * the doc-register download route test: set `Symbol.for("__cloudflare-context__")` with a stub
 * environment, call `GET(req, { params: Promise.resolve(...) })`, clean up in afterEach.
 *
 * Cases (§12.3.3):
 *  1. 200 icon: streamed bytes, image/svg+xml, cache headers, nosniff, A8 CSP, exact R2 key.
 *  2. 200 logo and 200 manifest: the other two whitelisted names and content types.
 *  3. 404 unknown asset: `logo.png`, `manifest.webmanifest`, `../logo.svg`, empty — no R2 read.
 *  4. 404 invalid tenant id: `__proto__`, `..`, `A`, `-bad`, 64 chars — no R2 read.
 *  5. 404 missing object: `get` resolves null, exact key was requested.
 *  6. 503 no binding: empty env and no context symbol; headers still carry A8.
 *  7. 503 thrown read: one structured log, status 503 (never 500).
 *  8. No 500 path: every case above is one of 200/404/503.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { R2Bucket } from '@/lib/cloudflare-types';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

let mockGet: ReturnType<typeof vi.fn>;

function setEnv(env: unknown) {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = env;
}

function clearEnv() {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
}

function streamOf(text: string): ReadableStream {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function objectBody(text: string) {
  return { body: streamOf(text) };
}

function req(tenant: string, asset: string): NextRequest {
  return new NextRequest(`http://localhost/tenants/${encodeURIComponent(tenant)}/${encodeURIComponent(asset)}`);
}

async function callGet(tenant: string, asset: string) {
  const { GET } = await import('@/app/tenants/[tenant]/[asset]/route');
  return GET(req(tenant, asset), { params: Promise.resolve({ tenant, asset }) });
}

beforeEach(() => {
  mockGet = vi.fn(async () => objectBody(SVG));
  setEnv({ env: { LOGO_STORAGE: { get: mockGet } as unknown as R2Bucket } });
});

afterEach(() => {
  clearEnv();
  vi.restoreAllMocks();
});

describe('GET /tenants/[tenant]/[asset]', () => {
  it('case 1 — 200 icon streams the object with its content type and A8 headers', async () => {
    const res = await callGet('kereru', 'icon.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300, must-revalidate');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(await res.text()).toBe(SVG);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('tenants/kereru/icon.svg');
  });

  it('case 2 — 200 logo with image/svg+xml', async () => {
    mockGet.mockResolvedValue(objectBody(SVG));
    const res = await callGet('kereru', 'logo.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(await res.text()).toBe(SVG);
    expect(mockGet).toHaveBeenCalledWith('tenants/kereru/logo.svg');
  });

  it('case 2 — 200 manifest with application/manifest+json', async () => {
    const manifest = '{"name":"Kereru"}';
    mockGet.mockResolvedValue(objectBody(manifest));
    const res = await callGet('kereru', 'manifest.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/manifest+json');
    expect(await res.text()).toBe(manifest);
    expect(mockGet).toHaveBeenCalledWith('tenants/kereru/manifest.json');
  });

  it.each(['logo.png', 'manifest.webmanifest', '../logo.svg', ''])(
    'case 3 — unknown asset %j is 404 without an R2 read',
    async (asset) => {
      const res = await callGet('kereru', asset);
      expect(res.status).toBe(404);
      expect(mockGet).not.toHaveBeenCalled();
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    },
  );

  it.each(['__proto__', '..', 'A', '-bad', 'a'.repeat(64)])(
    'case 4 — invalid tenant id %j is 404 without an R2 read',
    async (tenant) => {
      const res = await callGet(tenant, 'icon.svg');
      expect(res.status).toBe(404);
      expect(mockGet).not.toHaveBeenCalled();
    },
  );

  it('case 5 — a missing object is 404 after the exact key was requested', async () => {
    mockGet.mockResolvedValue(null);
    const res = await callGet('kereru', 'icon.svg');
    expect(res.status).toBe(404);
    expect(mockGet).toHaveBeenCalledWith('tenants/kereru/icon.svg');
  });

  it('case 6 — an empty env is 503 with the A8 headers, no R2 read', async () => {
    setEnv({ env: {} });
    const res = await callGet('kereru', 'icon.svg');
    expect(res.status).toBe(503);
    expect(mockGet).not.toHaveBeenCalled();
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
  });

  it('case 6 — no context symbol is 503, no R2 read', async () => {
    clearEnv();
    const res = await callGet('kereru', 'icon.svg');
    expect(res.status).toBe(503);
    expect(mockGet).not.toHaveBeenCalled();
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
  });

  it('case 7 — a thrown R2 read is 503 (never 500) with one structured log', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGet.mockRejectedValue(new Error('r2 down'));

    const res = await callGet('kereru', 'icon.svg');

    expect(res.status).toBe(503);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged.event).toBe('tenant_asset_read_failed');
    expect(logged.errorName).toBe('Error');
  });

  it('case 8 — no request path produces a 500', async () => {
    mockGet.mockResolvedValueOnce(objectBody(SVG)); // 200
    const ok = await callGet('kereru', 'icon.svg');
    const unknown = await callGet('kereru', 'logo.png'); // 404
    mockGet.mockResolvedValueOnce(null);
    const missing = await callGet('kereru', 'icon.svg'); // 404
    setEnv({ env: {} });
    const noBinding = await callGet('kereru', 'icon.svg'); // 503
    for (const res of [ok, unknown, missing, noBinding]) {
      expect([200, 404, 503]).toContain(res.status);
    }
  });
});
