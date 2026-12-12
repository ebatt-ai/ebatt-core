/**
 * EBATT-547 Sprint 6 — renderRegeneratedPdfBase64 (spec §4.5, §5 Sprint 6 cases 1–5).
 *
 * The producer is mocked (the @react-pdf render is proven by RA-547B3 / the browser
 * checklist); the resolver is the real one so the draft → sourceState wiring is tested.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectContext } from '@/lib/project-context/types';

vi.mock('@/lib/packages/producer-dispatch', () => ({
  producePDFForDocType: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])),
}));

import { producePDFForDocType } from '@/lib/packages/producer-dispatch';
import { renderRegeneratedPdfBase64 } from '@/lib/packages/render-regenerated-pdf';

// Partial cast: aiContextFor reads only these fields; the full ProjectContext has
// dozens of stage columns irrelevant to the render path under test.
const PROJECT = {
  id: 'p 1',
  name: 'RA Project',
  projectCode: 'PRJ-1',
  chemistryPreference: 'VRLA',
  backupTimeMinutes: 120,
  systemVoltageV: 48,
  selectedBattery: null,
} as unknown as ProjectContext;

const INSTALL_DOC = { docType: 'INSTALL', docNumber: 'PRJ-1-INSTALL-001', title: 'Installation Checklist' } as const;

const BATTERY_PROJECT = {
  ...PROJECT,
  selectedBattery: {
    batteryId: '812',
    userBatteryId: null,
    quantity: null,
    seriesGroups: null,
    parallelGroups: null,
    snapshot: null,
  },
} as unknown as ProjectContext;

function stubFetch(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

type Route = { status?: number; body: unknown };

/** Routed stub: an unexpected URL throws, so a battery request is observed rather than silently answered. */
function routedFetch(routes: Record<string, Route>): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch: ${url}`);
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('renderRegeneratedPdfBase64 (EBATT-547 Sprint 6)', () => {
  beforeEach(() => {
    vi.mocked(producePDFForDocType).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should fetch the project, render the Pro INSTALL PDF and return base64', async () => {
    const fetchMock = stubFetch(200, { success: true, result: { project: PROJECT } });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).resolves.toBe('JVBERi0=');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/projects/p%201', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(producePDFForDocType).toHaveBeenCalledTimes(1);
    const input = vi.mocked(producePDFForDocType).mock.calls[0][0];
    expect(input.docType).toBe('INSTALL');
    expect(input.pro).toBe(true);
    expect(input.project).toEqual({ name: 'RA Project', code: 'PRJ-1', id: 'p 1' });
    expect((input.sourceState as { aiContext: { draftDocNumber: string } }).aiContext.draftDocNumber)
      .toBe(INSTALL_DOC.docNumber);
  });

  it('should reject with the status and not render when the project fetch returns 404', async () => {
    stubFetch(404, { success: false });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).rejects.toThrow(
      /Could not load the project \(404\)/,
    );
    expect(producePDFForDocType).not.toHaveBeenCalled();
  });

  it('should reject and not render when the response has no project', async () => {
    stubFetch(200, { result: {} });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).rejects.toThrow(/no project/);
    expect(producePDFForDocType).not.toHaveBeenCalled();
  });

  it('should reject DCSC_REPORT with the resolver error (known gap, spec §7.5)', async () => {
    stubFetch(200, { result: { project: PROJECT } });
    await expect(
      renderRegeneratedPdfBase64({ ...INSTALL_DOC, docType: 'DCSC_REPORT' }, 'p 1'),
    ).rejects.toThrow(/unsupported docType DCSC_REPORT/);
    expect(producePDFForDocType).not.toHaveBeenCalled();
  });

  it('should no longer post placeholder bytes from DocumentsCard', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/projects/DocumentsCard.tsx'), 'utf8');
    expect(src).not.toContain('regenerated-placeholder');
  });
});

describe('renderRegeneratedPdfBase64 — EBATT-719 battery review status', () => {
  beforeEach(() => {
    vi.mocked(producePDFForDocType).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should read the battery status after the project fetch and pass it to the resolver', async () => {
    const fetchMock = routedFetch({
      '/api/v1/projects/p%201': { body: { success: true, result: { project: BATTERY_PROJECT } } },
      '/api/v1/batteries/812': {
        body: { success: true, result: { battery: { review_status: 'unreviewed' } } },
      },
    });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).resolves.toBe('JVBERi0=');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/v1/projects/p%201', {
      credentials: 'include',
      cache: 'no-store',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/v1/batteries/812', {
      credentials: 'include',
      cache: 'no-store',
    });
    const input = vi.mocked(producePDFForDocType).mock.calls[0][0];
    const state = input.sourceState as { projectSummary: { batteryReviewStatus?: string } };
    expect(state.projectSummary.batteryReviewStatus).toBe('unreviewed');
  });

  it('should still render and fail closed when the battery read returns 404', async () => {
    routedFetch({
      '/api/v1/projects/p%201': { body: { success: true, result: { project: BATTERY_PROJECT } } },
      '/api/v1/batteries/812': { status: 404, body: { success: false } },
    });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).resolves.toBe('JVBERi0=');
    const input = vi.mocked(producePDFForDocType).mock.calls[0][0];
    const state = input.sourceState as { projectSummary: { batteryReviewStatus?: string } };
    expect(state.projectSummary.batteryReviewStatus).toBe('unavailable');
  });

  it('should spend no battery request and add no status key when the project names no catalogue battery', async () => {
    const fetchMock = routedFetch({
      '/api/v1/projects/p%201': { body: { success: true, result: { project: PROJECT } } },
    });
    await expect(renderRegeneratedPdfBase64(INSTALL_DOC, 'p 1')).resolves.toBe('JVBERi0=');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const input = vi.mocked(producePDFForDocType).mock.calls[0][0];
    const state = input.sourceState as { projectSummary: Record<string, unknown> };
    expect(state.projectSummary).not.toHaveProperty('batteryReviewStatus');
  });
});
