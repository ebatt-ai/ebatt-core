/**
 * Tests for POST /api/v1/logistics/calculate (EBATT-042 Sprint 3 Phase 3).
 * Covers: auth, validation, full pipeline (3 sections), partial pipeline (2 sections), rate limit.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(userId = 'user-calc-1') {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId,
      email: 'test@example.com',
      tenantId: 'ebatt',
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function authFailure() {
  return {
    success: false,
    error: 'Authentication required',
    status: 401,
  };
}

const VALID_PARTIAL_BODY = {
  chemistry: 'VRLA',
  batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
  batteryWeightKg: 25,
  quantity: 100,
};

const VALID_FULL_BODY = {
  ...VALID_PARTIAL_BODY,
  originCountry: 'CN',
  destinationCountry: 'US',
  baseFreightUsd: 3000,
  cifValueUsd: 50000,
};

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] = { env: { DB: mockDb } };
  mockAuth.mockResolvedValue(authSuccess());
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
  vi.clearAllMocks();
});

describe('POST /api/v1/logistics/calculate', () => {
  async function callCalculate(body: unknown): Promise<Response> {
    const { POST } = await import('@/app/api/v1/logistics/calculate/route');
    const req = new NextRequest('https://ebatt.ai/api/v1/logistics/calculate', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return POST(req);
  }

  it('should return 401 for unauthenticated request', async () => {
    mockAuth.mockResolvedValue(authFailure());
    const res = await callCalculate(VALID_PARTIAL_BODY);
    expect(res.status).toBe(401);
  });

  it('should return 400 for invalid JSON body', async () => {
    const { POST } = await import('@/app/api/v1/logistics/calculate/route');
    const req = new NextRequest('https://ebatt.ai/api/v1/logistics/calculate', {
      method: 'POST',
      body: 'not-json',
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.message).toContain('Invalid JSON');
  });

  it('should return 400 for Zod validation failure', async () => {
    const res = await callCalculate({ chemistry: 'INVALID', quantity: -5 });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.details.issues.length).toBeGreaterThan(0);
  });

  it('should return 200 with hazmat + containerization when cost params omitted', async () => {
    const res = await callCalculate(VALID_PARTIAL_BODY);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.hazmat).toBeDefined();
    expect(json.result.hazmat.unNumber).toBe('UN2800');
    expect(json.result.containerization).toBeDefined();
    expect(json.result.containerization.containersRequired).toBeGreaterThan(0);
    expect(json.result.landedCost).toBeUndefined();
  });

  it('should return 200 with all 3 sections when cost params provided', async () => {
    const res = await callCalculate(VALID_FULL_BODY);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.hazmat).toBeDefined();
    expect(json.result.containerization).toBeDefined();
    expect(json.result.landedCost).toBeDefined();
    expect(json.result.landedCost.totalLandedCostUsd).toBeGreaterThan(0);
    expect(json.result.landedCost.lineItems.length).toBeGreaterThan(0);
    expect(json.result.landedCost.hsCode).toBeDefined();
  });

  it('should compute landed cost from a goodsValueUsd anchor alone (EBATT-809)', async () => {
    const res = await callCalculate({
      ...VALID_FULL_BODY,
      cifValueUsd: undefined,
      goodsValueUsd: 90450,
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.landedCost).toBeDefined();
    const duty = json.result.landedCost.lineItems.find(
      (li: { component: string }) => li.component === 'Import Duty'
    );
    // 3.5% of goods 90450; the US is a FOB-basis destination.
    expect(duty.amount).toBe(3165.75);
  });

  it('should reject both valuation anchors with the refine message (EBATT-809)', async () => {
    const res = await callCalculate({ ...VALID_FULL_BODY, goodsValueUsd: 90450 });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe('validation_error');
    expect(
      json.error.details.issues.some(
        (issue: { message: string }) =>
          issue.message === 'Supply either cifValueUsd or goodsValueUsd, not both'
      )
    ).toBe(true);
  });

  it('should return a partial landed cost when a goods anchor has no base freight (EBATT-814)', async () => {
    const res = await callCalculate({
      ...VALID_FULL_BODY,
      baseFreightUsd: undefined,
      cifValueUsd: undefined,
      goodsValueUsd: 90450,
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.landedCost).toBeDefined();
    expect(json.result.landedCost.estimateComplete).toBe(false);
    expect(json.result.landedCost.totalLandedCostUsd).toBeNull();
    const freight = json.result.landedCost.lineItems.find(
      (li: { component: string }) => li.component === 'Base Freight'
    );
    expect(freight.amount).toBeNull();
  });

  it('should still skip landed cost when a CIF anchor has no base freight (EBATT-814 regression)', async () => {
    const res = await callCalculate({ ...VALID_FULL_BODY, baseFreightUsd: undefined });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.landedCost).toBeUndefined();
  });

  it('should include standard and requestId in metadata', async () => {
    const res = await callCalculate(VALID_PARTIAL_BODY);
    const json = await res.json();
    expect(json.metadata.standard).toBe('IMDG/ADR/IATA DGR + ISO 668');
    expect(json.metadata.requestId).toBeDefined();
    expect(json.metadata.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it('should return 429 after 20 requests from same user', async () => {
    const uniqueUserId = `rate-limit-calc-${Date.now()}`;
    mockAuth.mockResolvedValue(authSuccess(uniqueUserId));

    for (let i = 0; i < 20; i++) {
      const res = await callCalculate(VALID_PARTIAL_BODY);
      expect(res.status).toBe(200);
    }

    const res = await callCalculate(VALID_PARTIAL_BODY);
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error.message).toContain('rate limit');
  });
});

describe('POST /api/v1/logistics/calculate — quote-currency anchor (EBATT-810 cases 9–11)', () => {
  async function callCalculateForEbatt810(body: unknown): Promise<Response> {
    const { POST } = await import('@/app/api/v1/logistics/calculate/route');
    const req = new NextRequest('https://ebatt.ai/api/v1/logistics/calculate', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return POST(req);
  }

  it('should convert an NZD goodsValueAmount and return fxConversion (case 9)', async () => {
    const res = await callCalculateForEbatt810({
      ...VALID_FULL_BODY,
      cifValueUsd: undefined,
      goodsValueAmount: 100000,
      goodsValueCurrency: 'NZD',
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.fxConversion).toEqual({
      currency: 'NZD',
      amount: 100000,
      usdPerUnit: 0.544798,
      usdAmount: 54479.8,
      date: '2026-11-23',
      source: 'European Central Bank euro foreign exchange reference rates',
    });
    const goods = json.result.landedCost.lineItems.find(
      (li: { component: string }) => li.component === 'Goods Value'
    );
    expect(goods.amount).toBe(54479.8);
    expect(goods.description).toContain('goods value converted from NZD 100000.00');
    expect(goods.description).toContain('2026-11-23');
  });

  it('should reject goodsValueAmount without goodsValueCurrency (case 10)', async () => {
    const res = await callCalculateForEbatt810({
      ...VALID_FULL_BODY,
      cifValueUsd: undefined,
      goodsValueAmount: 100000,
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe('validation_error');
    expect(
      json.error.details.issues.some(
        (issue: { message: string }) =>
          issue.message === 'goodsValueCurrency is required with goodsValueAmount'
      )
    ).toBe(true);
  });

  it('should reject goodsValueCurrency without goodsValueAmount (case 10)', async () => {
    const res = await callCalculateForEbatt810({
      ...VALID_FULL_BODY,
      cifValueUsd: undefined,
      goodsValueCurrency: 'NZD',
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe('validation_error');
    expect(
      json.error.details.issues.some(
        (issue: { message: string }) =>
          issue.message === 'goodsValueCurrency requires goodsValueAmount'
      )
    ).toBe(true);
  });

  it('should reject goodsValueAmount together with a USD anchor (case 10)', async () => {
    const res = await callCalculateForEbatt810({
      ...VALID_FULL_BODY,
      goodsValueAmount: 100000,
      goodsValueCurrency: 'NZD',
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.type).toBe('validation_error');
    expect(
      json.error.details.issues.some(
        (issue: { message: string }) =>
          issue.message === 'Supply goodsValueAmount or a USD anchor, not both'
      )
    ).toBe(true);
  });

  it('should keep the existing USD bodies byte-identical, with no fxConversion key (case 11)', async () => {
    const cifBody = await callCalculateForEbatt810(VALID_FULL_BODY);
    expect(cifBody.status).toBe(200);
    const cifJson = await cifBody.json();
    expect(cifJson.result.landedCost.totalLandedCostUsd).toBeGreaterThan(0);
    expect('fxConversion' in cifJson.result).toBe(false);

    const goodsBody = await callCalculateForEbatt810({
      ...VALID_FULL_BODY,
      cifValueUsd: undefined,
      goodsValueUsd: 90450,
    });
    expect(goodsBody.status).toBe(200);
    const goodsJson = await goodsBody.json();
    const duty = goodsJson.result.landedCost.lineItems.find(
      (li: { component: string }) => li.component === 'Import Duty'
    );
    expect(duty.amount).toBe(3165.75);
    expect('fxConversion' in goodsJson.result).toBe(false);
  });
});
