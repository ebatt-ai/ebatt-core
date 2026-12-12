/**
 * EBATT-672 Sprint 3 — browser compose-input client (§5 tests 6-7).
 *
 * The client never throws: every non-2xx/malformed/thrown case degrades to null so the modal
 * uses the legacy resolver. Adaptation 1 (plan Sprint 3): a body with `composeInput` that lacks
 * `systemData`/`room`/`electrical` is also null, because the producer would otherwise fall
 * through to the legacy path with the partial object spread as props.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchDrawingComposeInput, skipsProRender } from '@/lib/packages/drawing-compose-client';
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';

const COMPOSE_INPUT = {
  systemData: { chemistry: 'VRLA' },
  room: { lengthM: 5 },
  electrical: { voltage: 48 },
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

function fetchOf(response: Response | Error): ReturnType<typeof vi.fn> {
  return vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchDrawingComposeInput', () => {
  it('case 6a — 200 with a compose input returns the object', async () => {
    const fetchFn = fetchOf(jsonResponse({ success: true, result: { composeInput: COMPOSE_INPUT } }));
    await expect(fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch)).resolves.toBe(
      COMPOSE_INPUT,
    );
  });

  it('case 6b — 404 returns null', async () => {
    const fetchFn = fetchOf(jsonResponse({ success: false }, false, 404));
    await expect(fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('case 6c — 500 returns null', async () => {
    const fetchFn = fetchOf(jsonResponse({ success: false }, false, 500));
    await expect(fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('case 6d — 200 without composeInput returns null', async () => {
    const fetchFn = fetchOf(jsonResponse({ success: true, result: { project: {} } }));
    await expect(fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('case 6e — a composeInput missing room returns null (adaptation 1)', async () => {
    const fetchFn = fetchOf(
      jsonResponse({
        success: true,
        result: { composeInput: { systemData: {}, electrical: {} } },
      }),
    );
    await expect(fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('case 6f — a rejecting json() returns null', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json');
      },
    }));
    await expect(
      fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch),
    ).resolves.toBeNull();
  });

  it('case 6g — a thrown fetch returns null and logs one structured warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchFn = fetchOf(new Error('network down'));
    await expect(
      fetchDrawingComposeInput('p1', fetchFn as unknown as typeof fetch),
    ).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(warn.mock.calls[0][0])) as Record<string, unknown>;
    expect(payload.event).toBe('drawing_compose_input_fetch_failed');
    expect(payload.projectId).toBe('p1');
  });

  it('case 7 — encoded URL and credentials/cache init', async () => {
    const fetchFn = fetchOf(jsonResponse({ success: true, result: { composeInput: COMPOSE_INPUT } }));
    await fetchDrawingComposeInput('a/b', fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/projects/a%2Fb/drawings/compose-input');
    expect(init.credentials).toBe('include');
    expect(init.cache).toBe('no-store');
  });
});

// EBATT-758 (DL-7, OD-2) spec case 8: only a FLOOR3D draft without a 3D snapshot skips the Pro re-render.
// `skipsProRender` reads only `snapshotImageDataUrl`, so the remaining fields are typed stubs.
describe('skipsProRender', () => {
  const NO_SNAPSHOT = { ...COMPOSE_INPUT } as unknown as ComposeDrawingSetInput;
  const WITH_SNAPSHOT = {
    ...COMPOSE_INPUT,
    snapshotImageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  } as unknown as ComposeDrawingSetInput;

  it('should skip FLOOR3D when no compose input was fetched', () => {
    expect(skipsProRender('FLOOR3D', null)).toBe(true);
  });

  it('should skip FLOOR3D when the compose input has no snapshot', () => {
    expect(skipsProRender('FLOOR3D', NO_SNAPSHOT)).toBe(true);
  });

  it('should not skip FLOOR3D when the compose input carries a snapshot', () => {
    expect(skipsProRender('FLOOR3D', WITH_SNAPSHOT)).toBe(false);
  });

  it('should never skip FLOOR or ELEVATION_2D', () => {
    expect(skipsProRender('FLOOR', null)).toBe(false);
    expect(skipsProRender('ELEVATION_2D', NO_SNAPSHOT)).toBe(false);
  });
});
