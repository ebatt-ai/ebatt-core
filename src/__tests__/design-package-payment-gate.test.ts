/**
 * Tests for design package payment gate on GET /api/v1/design-package/data.
 * EBATT-053 Sprint 1.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { ActorContext } from '@/lib/orgs/actor-context';

// Mock dependencies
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

function setupEnv(): void {
  (globalThis as any)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDB },
  };
}

function clearEnv(): void {
  delete (globalThis as any)[Symbol.for('__cloudflare-context__')];
}

function makeRequest(workflowId: string, pay?: string): NextRequest {
  let url = `https://ebatt.ai/api/v1/design-package/data?workflowId=${workflowId}`;
  if (pay) url += `&pay=${pay}`;
  return new NextRequest(url);
}

/** The neutral ActorContext (src/__tests__/authorization.test.ts:19-26), toggled per case. */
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

function charged402(body: any): void {
  expect(body.success).toBe(false);
  expect(body.error.type).toBe('payment_required');
  expect(body.error.message).toBe('Design package requires payment');
  expect(body.payment.creditCost).toBe(3);
  expect(body.payment.creditsAvailable).toBe(0);
  expect(body.result).toBeUndefined();
  expect(mockCreateDesignPackage).not.toHaveBeenCalled();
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

describe('GET /api/v1/design-package/data payment gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupEnv();
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'user-1',
        email: 'test@example.com',
        tenantId: 't-1',
        role: 'user',
        actor: actor(false),
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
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

  it('should return 402 when user has not purchased', async () => {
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
    expect(res.status).toBe(402);

    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.payment.creditCost).toBe(3);
    expect(body.payment.creditsAvailable).toBe(0);
    expect(body.payment.creditPacks).toBeDefined();
    expect(body.payment.creditPacks.length).toBeGreaterThan(0);
    expect(body.payment.directPurchasePrice).toBeUndefined();
    expect(body.payment.checkoutUrl).toBeUndefined();
  });

  it('should return data when user already purchased', async () => {
    mockHasPurchase.mockResolvedValue(true);

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('should bypass payment when the admin is operator staff', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'admin-1',
        email: 'admin@example.com',
        tenantId: 't-1',
        role: 'admin',
        actor: actor(true),
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
    mockHasPurchase.mockResolvedValue(false);

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.packageId).toBeNull();
    expect(mockCreateDesignPackage).not.toHaveBeenCalled();
  });

  it('should bypass payment when the super_admin is operator staff', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'sadmin-1',
        email: 'sadmin@example.com',
        tenantId: 't-1',
        role: 'super_admin',
        actor: actor(true),
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
    mockHasPurchase.mockResolvedValue(false);

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.packageId).toBeNull();
    expect(mockCreateDesignPackage).not.toHaveBeenCalled();
  });

  it('should charge a non-operator admin instead of bypassing', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'admin-1',
        email: 'admin@example.com',
        tenantId: 't-1',
        role: 'admin',
        actor: actor(false),
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
    mockHasPurchase.mockResolvedValue(false);
    mockGetBalance.mockResolvedValue({
      user_id: 'admin-1', total_credits: 0, free_credits: 0,
      purchased_credits: 0, used_credits: 0, expired_credits: 0,
    });

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(402);
    charged402(await res.json());
  });

  it('should charge a non-operator super_admin instead of bypassing', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'sadmin-1',
        email: 'sadmin@example.com',
        tenantId: 't-1',
        role: 'super_admin',
        actor: actor(false),
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
    mockHasPurchase.mockResolvedValue(false);
    mockGetBalance.mockResolvedValue({
      user_id: 'sadmin-1', total_credits: 0, free_credits: 0,
      purchased_credits: 0, used_credits: 0, expired_credits: 0,
    });

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(402);
    charged402(await res.json());
  });

  it('should fail closed and charge when the context has no actor', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'admin-2',
        email: 'admin2@example.com',
        tenantId: 't-1',
        role: 'admin',
        rateLimitTier: 'free',
      },
      tenant: { id: 't-1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', name: 'eBatt.ai' } as any,
    });
    mockHasPurchase.mockResolvedValue(false);
    mockGetBalance.mockResolvedValue({
      user_id: 'admin-2', total_credits: 0, free_credits: 0,
      purchased_credits: 0, used_credits: 0, expired_credits: 0,
    });

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(402);
    charged402(await res.json());
  });

  it('should deduct credits and return data when pay=credits with sufficient balance', async () => {
    mockHasPurchase.mockResolvedValue(false);
    mockUseCredits.mockResolvedValue({
      success: true,
      credits_deducted: 2,
      remaining_balance: 3,
    });

    const res = await GET(makeRequest('wf-1', 'credits'));
    expect(res.status).toBe(200);
    expect(mockUseCredits).toHaveBeenCalledWith('user-1', 'wf-1', { DB: mockDB });
  });

  it('should return 402 when pay=credits with insufficient balance', async () => {
    mockHasPurchase.mockResolvedValue(false);
    mockUseCredits.mockResolvedValue({
      success: false,
      credits_deducted: 0,
      remaining_balance: 0,
      error: 'Insufficient credits',
    });

    const res = await GET(makeRequest('wf-1', 'credits'));
    expect(res.status).toBe(402);

    const body = await res.json();
    expect(body.payment.creditCost).toBe(3);
  });

  it('should return 401 for unauthenticated users', async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: 'Not authenticated',
      status: 401,
    });

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(401);
  });

  it('should return 404 for non-existent workflow', async () => {
    mockGetWorkflow.mockResolvedValue(null);
    mockHasPurchase.mockResolvedValue(false);

    const res = await GET(makeRequest('wf-missing'));
    expect(res.status).toBe(404);
  });

  it('should include creditPacks in 402 response', async () => {
    mockHasPurchase.mockResolvedValue(false);
    mockGetBalance.mockResolvedValue({
      user_id: 'user-1',
      total_credits: 5,
      free_credits: 0,
      purchased_credits: 5,
      used_credits: 0,
      expired_credits: 0,
    });

    const res = await GET(makeRequest('wf-1'));
    expect(res.status).toBe(402);

    const body = await res.json();
    expect(body.payment.creditPacks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'single', credits: 1 }),
      ]),
    );
    expect(body.payment.creditsAvailable).toBe(5);
    expect(body.payment.checkoutUrl).toBeUndefined();
  });
});
