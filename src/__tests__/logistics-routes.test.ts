/**
 * Tests for logistics API routes (EBATT-042 Sprint 2).
 * Covers: POST /api/v1/logistics/classify, POST /api/v1/logistics/containerize.
 * Auth, validation, success, and edge cases.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Mock server-only (required by hazmat-classifier.ts and containerizer.ts)
vi.mock('server-only', () => ({}));

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock session (required by auth-middleware)
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(userId = 'user-1') {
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

// --- POST /api/v1/logistics/classify ---

describe('POST /api/v1/logistics/classify', () => {
  async function callClassify(body: unknown): Promise<Response> {
    const { POST } = await import('@/app/api/v1/logistics/classify/route');
    const req = new NextRequest('https://ebatt.ai/api/v1/logistics/classify', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return POST(req);
  }

  it('should return 401 for unauthenticated request', async () => {
    mockAuth.mockResolvedValue(authFailure());
    const res = await callClassify({ chemistry: 'VRLA' });
    expect(res.status).toBe(401);
  });

  it('should return 400 for missing chemistry', async () => {
    const res = await callClassify({});
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe('validation_error');
  });

  it('should return 400 for invalid chemistry', async () => {
    const res = await callClassify({ chemistry: 'INVALID' });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.details.issues).toBeDefined();
  });

  it('should return 200 with UN2800 for VRLA', async () => {
    const res = await callClassify({ chemistry: 'VRLA' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.unNumber).toBe('UN2800');
    expect(data.result.hazardClass).toBe('8');
    expect(data.result.advisories).toBeInstanceOf(Array);
    expect(data.metadata.standard).toBe('IMDG/ADR/IATA DGR');
  });

  it('should return 200 with UN3480 for LiFePO4', async () => {
    const res = await callClassify({ chemistry: 'LiFePO4' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.unNumber).toBe('UN3480');
    expect(data.result.hazardClass).toBe('9');
  });

  it('should return 200 with UN3480 for Li-ion NMC', async () => {
    const res = await callClassify({ chemistry: 'Li-ion NMC' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.unNumber).toBe('UN3480');
  });

  it('should return 200 with UN2795 for NiCd', async () => {
    const res = await callClassify({ chemistry: 'NiCd' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.unNumber).toBe('UN2795');
    expect(data.result.hazardClass).toBe('8');
  });

  it('should classify lithium Section II for wattHours <= 100', async () => {
    const res = await callClassify({ chemistry: 'LiFePO4', wattHours: 50 });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.lithiumSection).toBe('section_II');
  });

  it('should classify lithium Section I for wattHours > 100', async () => {
    const res = await callClassify({ chemistry: 'LiFePO4', wattHours: 200 });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.lithiumSection).toBe('section_I');
  });

  it('should accept optional packingType for lithium', async () => {
    const res = await callClassify({
      chemistry: 'Li-ion NMC',
      packingType: 'packed_with_equipment',
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.unNumber).toBe('UN3481');
  });

  it('should include transport mode documents when provided', async () => {
    const res = await callClassify({
      chemistry: 'VRLA',
      transportMode: 'air',
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.transportMode).toBe('air');
    expect(data.result.modeDocuments).toBeInstanceOf(Array);
    expect(data.result.modeRestriction).toBeDefined();
  });

  it('should include response envelope with requestId and responseTimeMs', async () => {
    const res = await callClassify({ chemistry: 'VRLA' });
    const data = await res.json();
    expect(data.metadata.requestId).toBeDefined();
    expect(typeof data.metadata.responseTimeMs).toBe('number');
    expect(data.metadata.apiVersion).toBeDefined();
  });
});

// --- POST /api/v1/logistics/containerize ---

describe('POST /api/v1/logistics/containerize', () => {
  const validBody = {
    chemistry: 'VRLA',
    batteryDimensions: { lengthMm: 520, widthMm: 268, heightMm: 220 },
    batteryWeightKg: 60,
    quantity: 100,
  };

  async function callContainerize(body: unknown): Promise<Response> {
    const { POST } = await import('@/app/api/v1/logistics/containerize/route');
    const req = new NextRequest('https://ebatt.ai/api/v1/logistics/containerize', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return POST(req);
  }

  it('should return 401 for unauthenticated request', async () => {
    mockAuth.mockResolvedValue(authFailure());
    const res = await callContainerize(validBody);
    expect(res.status).toBe(401);
  });

  it('should return 400 for missing batteryDimensions', async () => {
    const res = await callContainerize({
      chemistry: 'VRLA',
      batteryWeightKg: 60,
      quantity: 100,
    });
    expect(res.status).toBe(400);
  });

  it('should return 400 for quantity 0', async () => {
    const res = await callContainerize({ ...validBody, quantity: 0 });
    expect(res.status).toBe(400);
  });

  it('should return 400 for quantity > 10000', async () => {
    const res = await callContainerize({ ...validBody, quantity: 10001 });
    expect(res.status).toBe(400);
  });

  it('should return 400 for negative weight', async () => {
    const res = await callContainerize({ ...validBody, batteryWeightKg: -5 });
    expect(res.status).toBe(400);
  });

  it('should return 200 with auto container selection', async () => {
    const res = await callContainerize(validBody);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.containerType).toBeDefined();
    expect(data.result.batteriesPerPallet).toBeGreaterThan(0);
    expect(data.result.palletsRequired).toBeGreaterThan(0);
    expect(data.result.containersRequired).toBeGreaterThan(0);
    expect(data.result.totalBatteriesLoaded).toBeGreaterThanOrEqual(validBody.quantity);
    expect(data.metadata.standard).toBe('ISO 668');
  });

  it('should accept explicit 40ft container', async () => {
    const res = await callContainerize({ ...validBody, containerType: '40ft' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.containerType).toBe('40ft');
  });

  it('should accept US pallet type', async () => {
    const res = await callContainerize({ ...validBody, palletType: 'US' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.palletsPerContainer).toBeGreaterThan(0);
  });

  it('should accept maxStackingLevels override', async () => {
    const res = await callContainerize({ ...validBody, maxStackingLevels: 2 });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.stackingLevels).toBeLessThanOrEqual(2);
  });

  it('should handle large quantity (10000)', async () => {
    const res = await callContainerize({ ...validBody, quantity: 10000 });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.containersRequired).toBeGreaterThan(1);
  });

  it('should return utilization metrics', async () => {
    const res = await callContainerize(validBody);
    const data = await res.json();
    expect(typeof data.result.volumeUtilizationPercent).toBe('number');
    expect(typeof data.result.weightUtilizationPercent).toBe('number');
    expect(typeof data.result.wastedCapacity).toBe('number');
  });

  it('should include response envelope with requestId', async () => {
    const res = await callContainerize(validBody);
    const data = await res.json();
    expect(data.metadata.requestId).toBeDefined();
    expect(typeof data.metadata.responseTimeMs).toBe('number');
  });
});
