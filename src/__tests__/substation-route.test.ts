/**
 * Tests for POST /api/v1/substation/design route (EBATT-012 Sprint 1).
 * Covers: auth, rate limiting, JSON parsing, Zod validation,
 * success response, metadata.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockDb = { prepare: vi.fn() };

const VALID_INPUT = {
  voltageClass: '132kV',
  breakerCount: 20,
  backupTimeHours: 8,
};

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/substation/design', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeInvalidJsonRequest(): NextRequest {
  return new NextRequest('http://localhost/api/v1/substation/design', {
    method: 'POST',
    body: 'not valid json{{{',
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] = {
    env: { DB: mockDb },
  };

  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: 'session',
      userId: 'user-1',
      email: 'test@example.com',
      tenantId: 'ebatt',
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: {
      id: 'ebatt',
      domain: 'ebatt.ai',
      corsOrigin: 'https://ebatt.ai',
    },
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
  vi.clearAllMocks();
});

// Import AFTER mocks are set up
const { POST } = await import('@/app/api/v1/substation/design/route');

describe('POST /api/v1/substation/design', () => {
  it('should return 401 for unauthenticated requests', async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: 'Authentication required',
      status: 401,
    });

    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(401);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it('should return 400 for invalid JSON body', async () => {
    const response = await POST(makeInvalidJsonRequest());
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toContain('Invalid JSON');
  });

  it('should return 400 for missing required fields', async () => {
    const response = await POST(makeRequest({ voltageClass: '132kV' }));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
    expect(data.error.details.issues.length).toBeGreaterThan(0);
  });

  it('should return 400 for invalid voltage class', async () => {
    const input = { ...VALID_INPUT, voltageClass: '999kV' };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.success).toBe(false);
  });

  it('should return 400 for breaker count out of range', async () => {
    const input = { ...VALID_INPUT, breakerCount: 0 };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
  });

  it('should return 400 for backup time out of range', async () => {
    const input = { ...VALID_INPUT, backupTimeHours: 25 };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(400);
  });

  it('should return 200 with valid calculation result', async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);

    const result = data.result;
    expect(result.config).toBeDefined();
    expect(result.config.voltageClass).toBe('132kV');
    expect(result.config.dcSystemVoltage).toBe(125);
    expect(result.config.breakerCount).toBe(20);
    expect(result.config.environment).toBe('indoor');
    expect(result.config.backupTimeHours).toBe(8);

    expect(result.loadProfile).toBeDefined();
    expect(result.loadProfile.continuous.totalContinuousA).toBeGreaterThan(0);
    expect(result.loadProfile.momentary.tripCoilA).toBeGreaterThan(0);

    expect(result.ieee485Summary).toBeDefined();
    expect(result.ieee485Summary.requiredCapacityAh).toBeGreaterThan(0);
    expect(result.ieee485Summary.cellsInSeries).toBeGreaterThan(0);
    expect(result.ieee485Summary.energyCapacityKwh).toBeGreaterThan(0);

    expect(Array.isArray(result.recommendations)).toBe(true);
    expect(result.recommendations.length).toBeGreaterThan(0);
  });

  it('should accept optional parameters', async () => {
    const input = {
      ...VALID_INPUT,
      environment: 'outdoor',
      temperatureCelsius: 35,
      designMargin: 1.15,
      dcSystemVoltageOverride: 110,
    };
    const response = await POST(makeRequest(input));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.result.config.environment).toBe('outdoor');
    expect(data.result.config.dcSystemVoltage).toBe(110);
  });

  it('should include metadata standard IEEE 485 in response', async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(data.metadata.standard).toBe('IEEE 485');
  });

  it('should include response time in metadata', async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(typeof data.metadata.responseTimeMs).toBe('number');
    expect(data.metadata.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it('should return 503 when DB env is missing', async () => {
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for('__cloudflare-context__')
    ] = { env: {} };

    const response = await POST(makeRequest(VALID_INPUT));
    expect(response.status).toBe(503);
  });

  it('should work for all voltage classes', async () => {
    for (const vc of ['11kV', '33kV', '66kV', '132kV', '220kV', '500kV']) {
      const input = { voltageClass: vc, breakerCount: 10, backupTimeHours: 4 };
      const response = await POST(makeRequest(input));
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.result.config.voltageClass).toBe(vc);
    }
  });

  it('should return warnings array in ieee485 result', async () => {
    const response = await POST(makeRequest(VALID_INPUT));
    const data = await response.json();
    expect(Array.isArray(data.result.ieee485Summary.warnings)).toBe(true);
    expect(Array.isArray(data.result.ieee485Summary.complianceNotes)).toBe(true);
  });

  it('should include temperature factor for cold environments', async () => {
    const input = {
      ...VALID_INPUT,
      temperatureCelsius: -10,
    };
    const response = await POST(makeRequest(input));
    const data = await response.json();
    expect(data.result.ieee485Summary.temperatureFactor).toBeGreaterThan(1);
  });
});
