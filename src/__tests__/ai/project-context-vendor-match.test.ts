/**
 * EBATT-230 Sprint 2 §8.1.C — assembleProjectContext vendor-match extension.
 *
 * Verifies the four invariants documented in the spec:
 *   (i)   localVendorMatches populated when sizing_result_json.location.country is set
 *   (ii)  empty array when country has no matching listings
 *   (iii) regionalCompliance includes the AU canonical reference (AS/NZS 4777)
 *   (iv)  DB error in the vendor-match branch is silently swallowed
 *
 * The test mocks the listings query helper at the module boundary so we don't
 * depend on D1 SQL plumbing — the existing project-context test already covers
 * the rest of the fan-out.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const listActiveListingsWithManufacturerNameMock = vi.fn();
vi.mock('@/lib/vendor-listings/listings-queries', () => ({
  listActiveListingsWithManufacturerName: (...args: unknown[]) =>
    listActiveListingsWithManufacturerNameMock(...args),
}));

vi.mock('@/lib/expert/queries', () => ({
  listExpertAdviceSummaries: vi.fn(async () => []),
}));

vi.mock('@/lib/doc-register/queries', () => ({
  listRegister: vi.fn(async () => []),
  listRegisterForUser: vi.fn(async () => []),
}));

vi.mock('@/lib/design-package/package-queries', () => ({
  getPackagesByProject: vi.fn(async () => []),
  listProjectKnowledge: vi.fn(async () => []),
  listProjectKnowledgeForUser: vi.fn(async () => []),
}));

import { assembleProjectContext } from '@/lib/ai/project-context';
import type { VendorMatchSummary } from '@/lib/vendor-listings/types';

interface MockStmt {
  bind: (...args: unknown[]) => MockStmt;
  first: () => Promise<unknown>;
  all: () => Promise<{ results: unknown[] }>;
}

function makeWorkflowRow(country: string | null) {
  return {
    id: 'wf-001',
    project_type: 'hybrid',
    workflow_state: 'executing',
    completed_steps: '[]',
    sizing_result_json:
      country == null
        ? null
        : JSON.stringify({ location: { country } }),
    spatial_result_json: null,
  };
}

function createDb(country: string | null) {
  const db = {
    prepare: vi.fn((sql: string) => {
      const stmt: MockStmt = {
        bind: vi.fn(() => stmt),
        first: vi.fn(async () => {
          if (sql.includes('project_workflows')) return makeWorkflowRow(country);
          return null;
        }),
        all: vi.fn(async () => ({ results: [] })),
      };
      return stmt;
    }),
  };
  return db as unknown as import('@/lib/cloudflare-types').D1Database;
}

const NZ_LISTINGS: VendorMatchSummary[] = Array.from({ length: 3 }, (_, i) => ({
  id: `lst-${i + 1}`,
  manufacturerId: 100 + i,
  manufacturerName: `NZ Vendor ${i + 1}`,
  category: 'battery',
  productName: `Battery ${i + 1}`,
  brand: 'BrandX',
  priceAmount: 420000,
  priceCurrency: 'NZD',
  certifications: ['IEC 62619'],
  leadTimeDays: 56,
  warrantyYears: 10,
  countryCode: 'NZ',
  regionCode: null,
}));

describe('assembleProjectContext — EBATT-230 vendor-match extension', () => {
  beforeEach(() => {
    listActiveListingsWithManufacturerNameMock.mockReset();
  });

  it('populates localVendorMatches when workflow has a project country', async () => {
    listActiveListingsWithManufacturerNameMock.mockResolvedValue(NZ_LISTINGS);
    const db = createDb('NZ');

    const ctx = await assembleProjectContext(db, 'tenant-1', 'wf-001', 'user-1');

    expect(ctx).not.toBeNull();
    expect(ctx!.localVendorMatches).toHaveLength(3);
    expect(ctx!.localVendorMatches?.[0].countryCode).toBe('NZ');
    expect(listActiveListingsWithManufacturerNameMock).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ countryCode: 'NZ', limit: 3 }),
    );
  });

  it('returns empty matches when country has no active listings', async () => {
    listActiveListingsWithManufacturerNameMock.mockResolvedValue([]);
    const db = createDb('MG');

    const ctx = await assembleProjectContext(db, 'tenant-1', 'wf-001', 'user-1');

    expect(ctx).not.toBeNull();
    expect(ctx!.localVendorMatches).toEqual([]);
  });

  it('populates regionalCompliance with AS/NZS 4777 for AU projects', async () => {
    listActiveListingsWithManufacturerNameMock.mockResolvedValue([]);
    const db = createDb('AU');

    const ctx = await assembleProjectContext(db, 'tenant-1', 'wf-001', 'user-1');

    expect(ctx).not.toBeNull();
    expect(ctx!.regionalCompliance).toBeTruthy();
    expect(ctx!.regionalCompliance).toMatch(/AS\/NZS 4777/);
  });

  it('silently swallows a DB error in the vendor-match branch', async () => {
    listActiveListingsWithManufacturerNameMock.mockRejectedValue(
      new Error('D1 unavailable'),
    );
    const db = createDb('NZ');

    const ctx = await assembleProjectContext(db, 'tenant-1', 'wf-001', 'user-1');

    expect(ctx).not.toBeNull();
    expect(ctx!.localVendorMatches).toEqual([]);
    // regionalCompliance is synchronous (pure function on country) — still resolves.
    expect(ctx!.regionalCompliance).toBeTruthy();
  });
});
