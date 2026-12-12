/**
 * EBATT-897 Sprint 3 — the legacy design-package route on a waived site.
 *
 * A waived site records a 0-credit purchase on the first request (with or without
 * `pay=credits`) and never answers the credit-pack 402 (owner ruling R7). The non-waived path and
 * the operator bypass keep today's order. The mock block mirrors design-package-payment-gate.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { ActorContext } from '@/lib/orgs/actor-context';
import { DEFAULT_SITE_SETTINGS } from '@/lib/tenant/site-settings';

vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
}));
vi.mock('@/lib/ai/tools/package-tools', () => ({
  getAvailableItems: vi.fn(),
}));
vi.mock('@/lib/design-package/queries', () => ({
  hasPackagePurchase: vi.fn(),
}));
vi.mock('@/lib/credits/manager', () => ({
  useCreditsForPackage: vi.fn(),
  getCreditBalance: vi.fn(),
}));
vi.mock('@/lib/design-package/package-queries', () => ({
  getPackageByWorkflow: vi.fn(),
  createDesignPackage: vi.fn(),
}));
vi.mock('@/lib/build-version', () => ({
  BUILD_VERSION: 'test',
}));

import { GET } from '@/app/api/v1/design-package/data/route';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { getProjectWorkflow } from '@/lib/project-workflow/queries';
import { getAvailableItems } from '@/lib/ai/tools/package-tools';
import { hasPackagePurchase } from '@/lib/design-package/queries';
import { useCreditsForPackage, getCreditBalance } from '@/lib/credits/manager';
import { getPackageByWorkflow, createDesignPackage } from '@/lib/design-package/package-queries';

const mockAuth = vi.mocked(authenticateRequest);
const mockGetWorkflow = vi.mocked(getProjectWorkflow);
const mockGetItems = vi.mocked(getAvailableItems);
const mockHasPurchase = vi.mocked(hasPackagePurchase);
const mockUseCredits = vi.mocked(useCreditsForPackage);
const mockGetBalance = vi.mocked(getCreditBalance);
const mockGetPackageByWorkflow = vi.mocked(getPackageByWorkflow);
const mockCreateDesignPackage = vi.mocked(createDesignPackage);

const mockStatement = {
  bind: vi.fn().mockReturnThis(),
  first: vi.fn().mockResolvedValue(null),
  all: vi.fn().mockResolvedValue({ results: [] }),
  run: vi.fn().mockResolvedValue({ meta: { changes: 0 } }),
};
const mockDB = {
  prepare: vi.fn().mockReturnValue(mockStatement),
  batch: vi.fn(),
};

const waivedTenant = {
  id: 'ra-bs-waive',
  domain: 'ra-bs-waive.test',
  corsOrigin: 'https://ra-bs-waive.test',
  name: 'RA BS Waive',
  siteSettings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};
const ebattTenant = {
  id: 'ebatt',
  domain: 'ebatt.ai',
  corsOrigin: 'https://ebatt.ai',
  name: 'eBatt.ai',
};

function setupEnv(): void {
  (globalThis as any)[Symbol.for('__cloudflare-context__')] = { env: { DB: mockDB } };
}

function clearEnv(): void {
  delete (globalThis as any)[Symbol.for('__cloudflare-context__')];
}

function makeRequest(workflowId: string, pay?: string): NextRequest {
  let url = `https://ebatt.ai/api/v1/design-package/data?workflowId=${workflowId}`;
  if (pay) url += `&pay=${pay}`;
  return new NextRequest(url);
}

function actor(isOperatorStaff: boolean): ActorContext {
  return {
    org: null,
    membershipRole: null,
    projectAccess: null,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff,
  };
}

function authFor(tenant: Record<string, unknown>, opts: { role?: string; operator?: boolean } = {}): any {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: 'user-1',
      email: 'test@example.com',
      tenantId: String(tenant.id),
      role: opts.role ?? 'user',
      actor: actor(opts.operator ?? false),
      rateLimitTier: 'free',
    },
    tenant: tenant as any,
  };
}

const mockWorkflow = {
  id: 'wf-1',
  projectType: 'substation',
  requirements: null,
  sizingResult: null,
  spatialResult: null,
  quoteRequestId: null,
  steps: [],
  workflowState: 'active',
};

describe('GET /api/v1/design-package/data — EBATT-897 waiver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupEnv();
    mockAuth.mockResolvedValue(authFor(waivedTenant));
    mockGetWorkflow.mockResolvedValue(mockWorkflow as any);
    mockGetItems.mockReturnValue([]);
    mockGetPackageByWorkflow.mockResolvedValue(null);
    mockCreateDesignPackage.mockResolvedValue({
      id: 'pkg-test',
      projectId: 'wf-1',
      workflowId: 'wf-1',
      purchaseId: null,
      packageType: 'TECHNICAL_DOCS',
      status: 'PENDING',
      docCountExpected: 0,
      docCountGenerated: 0,
      createdBy: 'user-1',
      createdAt: Math.floor(Date.now() / 1000),
      completedAt: null,
      errorMessage: null,
    });
  });

  afterEach(() => {
    clearEnv();
  });

  it('(5) waived, not purchased, no pay: records a 0-credit purchase and returns data', async () => {
    mockHasPurchase.mockResolvedValue(false);
    mockUseCredits.mockResolvedValue({ success: true, credits_deducted: 0, remaining_balance: Infinity });

    const res = await GET(makeRequest('wf-1'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockUseCredits).toHaveBeenCalledWith('user-1', 'wf-1', { DB: mockDB }, { waived: true });
    expect(mockGetBalance).not.toHaveBeenCalled();
  });

  it('(6) waived and the purchase record fails: 500 without any payment body', async () => {
    mockHasPurchase.mockResolvedValue(false);
    mockUseCredits.mockResolvedValue({
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: 'x',
    });

    const res = await GET(makeRequest('wf-1'));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error.type).toBe('internal_error');
    expect(body.payment).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('creditPacks');
  });

  it('(7) not waived, no pay: today\'s 402 credit-pack offer, no purchase call', async () => {
    mockAuth.mockResolvedValue(authFor(ebattTenant));
    mockHasPurchase.mockResolvedValue(false);
    mockGetBalance.mockResolvedValue({
      user_id: 'user-1',
      total_credits: 0,
      free_credits: 0,
      purchased_credits: 0,
      used_credits: 0,
      expired_credits: 0,
    });

    const res = await GET(makeRequest('wf-1'));
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.payment.creditPacks.length).toBeGreaterThan(0);
    expect(mockUseCredits).not.toHaveBeenCalled();
  });

  it('(8) operator staff bypass on a waived tenant writes no purchase', async () => {
    mockAuth.mockResolvedValue(authFor(waivedTenant, { role: 'admin', operator: true }));
    mockHasPurchase.mockResolvedValue(false);

    const res = await GET(makeRequest('wf-1'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.packageId).toBeNull();
    expect(mockUseCredits).not.toHaveBeenCalled();
    expect(mockCreateDesignPackage).not.toHaveBeenCalled();
  });
});
