/**
 * Unit tests for EBATT-101 Sprint 2:
 * - input-converter.ts (form string → engine numeric)
 * - POST/GET /api/v1/hybrid/simulations (route tests)
 * - GET/DELETE /api/v1/hybrid/simulations/[id] (route tests)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { convertFormToSimulationInput } from '@/lib/hybrid-calculator/input-converter';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { HybridSimulation } from '@/lib/hybrid-calculator/types';

// ── Input Converter Tests ─────────────────────────────────────────────────

describe('convertFormToSimulationInput', () => {
  let form: HybridFormState;

  beforeEach(() => {
    form = createDefaultFormState();
  });

  it('should convert Generator-Only topology correctly', () => {
    form.topology = TopologyType.GENERATOR_ONLY;
    form.latitude = '-33.8';
    const result = convertFormToSimulationInput(form, 42);

    expect(result.system.topology).toBe(TopologyType.GENERATOR_ONLY);
    expect(result.system.latitude).toBe(-33.8);
    expect(result.seed).toBe(42);
    expect(result.load.summerLoad).toHaveLength(24);
    expect(result.load.winterLoad).toHaveLength(24);
    expect(result.load.hemisphere).toBe('south');
    expect(result.generator).toBeDefined();
    expect(result.pv).toBeUndefined();
    expect(result.battery).toBeUndefined();
  });

  it('should convert PV-Generator topology correctly', () => {
    form.topology = TopologyType.PV_GENERATOR;
    form.latitude = '10.5';
    const result = convertFormToSimulationInput(form, 100);

    expect(result.system.topology).toBe(TopologyType.PV_GENERATOR);
    expect(result.load.hemisphere).toBe('north');
    expect(result.pv).toBeDefined();
    expect(result.generator).toBeDefined();
    expect(result.battery).toBeUndefined();
  });

  it('should convert PV-Battery topology correctly', () => {
    form.topology = TopologyType.PV_BATTERY;
    form.latitude = '0';
    const result = convertFormToSimulationInput(form, 200);

    expect(result.pv).toBeDefined();
    expect(result.battery).toBeDefined();
    expect(result.generator).toBeUndefined();
    expect(result.load.hemisphere).toBe('north');
  });

  it('should convert PV-Battery-Generator topology correctly', () => {
    form.topology = TopologyType.PV_BATTERY_GENERATOR;
    form.latitude = '-10';
    const result = convertFormToSimulationInput(form, 300);

    expect(result.pv).toBeDefined();
    expect(result.battery).toBeDefined();
    expect(result.generator).toBeDefined();
  });

  it('should parse PV percentage fields correctly (divide by 100)', () => {
    form.topology = TopologyType.PV_BATTERY;
    form.pv.environmentalDerating = '90';
    form.pv.manufacturerToleranceDerating = '95';
    form.pv.efficiency = '95';
    form.pv.powerTempCoefficient = '0.38';
    form.pv.albedo = '20';

    const result = convertFormToSimulationInput(form, 42);
    expect(result.pv!.kE).toBeCloseTo(0.9);
    expect(result.pv!.kM).toBeCloseTo(0.95);
    expect(result.pv!.effPv).toBeCloseTo(0.95);
    expect(result.pv!.gamma).toBeCloseTo(0.0038);
    expect(result.pv!.albedo).toBeCloseTo(0.2);
  });

  it('should parse battery percentage fields correctly', () => {
    form.topology = TopologyType.PV_BATTERY;
    form.battery.initialCharge = '100';
    form.battery.minCharge = '30';
    form.battery.chargeSetpoint = '80';
    form.battery.efficiency = '94';

    const result = convertFormToSimulationInput(form, 42);
    expect(result.battery!.soc0).toBeCloseTo(1.0);
    expect(result.battery!.socMin).toBeCloseTo(0.3);
    expect(result.battery!.socCyc).toBeCloseTo(0.8);
    expect(result.battery!.effConv).toBeCloseTo(0.94);
  });

  it('should parse battery tSet as tuple', () => {
    form.topology = TopologyType.PV_BATTERY;
    form.battery.rampStartTime = '9';
    form.battery.rampStopTime = '15';

    const result = convertFormToSimulationInput(form, 42);
    expect(result.battery!.tSet).toEqual([9, 15]);
  });

  it('should parse generator percentage fields correctly', () => {
    form.topology = TopologyType.GENERATOR_ONLY;
    form.generator.minLoading = '40';
    form.generator.chargerEfficiency = '95';

    const result = convertFormToSimulationInput(form, 42);
    expect(result.generator!.lMin).toBeCloseTo(0.4);
    expect(result.generator!.chgEff).toBeCloseTo(0.95);
  });

  it('should generate random seed when not provided', () => {
    form.topology = TopologyType.GENERATOR_ONLY;
    const result = convertFormToSimulationInput(form);

    expect(result.seed).toBeDefined();
    expect(typeof result.seed).toBe('number');
    expect(result.seed).toBeGreaterThanOrEqual(0);
  });

  it('should parse monthlyClearness and monthlyTemps as 12-element arrays', () => {
    form.topology = TopologyType.PV_BATTERY;
    const result = convertFormToSimulationInput(form, 42);

    expect(result.pv!.monthlyKtm).toHaveLength(12);
    expect(result.pv!.ambientTemp).toHaveLength(12);
    expect(result.pv!.monthlyKtm[0]).toBeCloseTo(0.448);
    expect(result.pv!.ambientTemp[0]).toBeCloseTo(25.59);
  });

  it('should parse discharge arrays correctly', () => {
    form.topology = TopologyType.PV_BATTERY;
    const result = convertFormToSimulationInput(form, 42);

    expect(result.battery!.currents).toHaveLength(5);
    expect(result.battery!.times).toHaveLength(5);
    expect(result.battery!.currents[0]).toBe(600);
    expect(result.battery!.times[0]).toBe(1);
  });

  it('should preserve controlMode from form', () => {
    form.topology = TopologyType.PV_BATTERY_GENERATOR;
    form.controlMode = 3;

    const result = convertFormToSimulationInput(form, 42);
    expect(result.system.controlMode).toBe(3);
  });
});

// ── Route Mock Setup ──────────────────────────────────────────────────────

vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock('@/lib/api/authorization', () => ({
  requireRole: vi.fn(),
}));

vi.mock('@/lib/hybrid-calculator/queries', () => ({
  createSimulation: vi.fn(),
  listSimulations: vi.fn(),
  getSimulation: vi.fn(),
  deleteSimulation: vi.fn(),
  markSimulationRunning: vi.fn(),
  updateSimulationResult: vi.fn(),
  failSimulation: vi.fn(),
}));

vi.mock('@/lib/hybrid-calculator/storage', () => ({
  storeSimulationOutput: vi.fn(),
  retrieveSimulationOutput: vi.fn(),
  deleteSimulationOutput: vi.fn(),
}));

vi.mock('@/lib/hybrid-calculator/engine/chron-sim', () => ({
  runSimulation: vi.fn(),
}));

// The route imports BatteryFitError from the server-only sim-helpers module (EBATT-685 A10).
vi.mock('server-only', () => ({}));

// Import mocked modules
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { requireRole } from '@/lib/api/authorization';
import {
  createSimulation,
  listSimulations,
  getSimulation,
  deleteSimulation,
  markSimulationRunning,
  updateSimulationResult,
  failSimulation,
} from '@/lib/hybrid-calculator/queries';
import {
  storeSimulationOutput,
  deleteSimulationOutput,
} from '@/lib/hybrid-calculator/storage';
import { runSimulation } from '@/lib/hybrid-calculator/engine/chron-sim';
import { BatteryFitError } from '@/lib/hybrid-calculator/engine/sim-helpers';
import { projectScope } from '@/lib/data/project-scope';

const mockAuth = vi.mocked(authenticateRequest);
const mockRequireRole = vi.mocked(requireRole);
const mockCreateSim = vi.mocked(createSimulation);
const mockListSims = vi.mocked(listSimulations);
const mockGetSim = vi.mocked(getSimulation);
const mockDeleteSim = vi.mocked(deleteSimulation);
const mockMarkRunning = vi.mocked(markSimulationRunning);
const mockUpdateResult = vi.mocked(updateSimulationResult);
const mockFailSim = vi.mocked(failSimulation);
const mockStoreOutput = vi.mocked(storeSimulationOutput);
const mockDeleteOutput = vi.mocked(deleteSimulationOutput);
const mockRunSim = vi.mocked(runSimulation);

// CF context mock
const mockDb = {
  prepare: vi.fn().mockReturnValue({
    bind: vi.fn().mockReturnValue({
      first: vi.fn().mockResolvedValue(null),
      all: vi.fn().mockResolvedValue({ results: [] }),
      run: vi.fn().mockResolvedValue({ meta: { changes: 0 } }),
    }),
  }),
  dump: vi.fn(),
  batch: vi.fn(),
  exec: vi.fn(),
};

const mockR2 = {
  put: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDb, WORKFLOW_OUTPUTS: mockR2 },
  };
});

function authSuccess(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: { userId: 'user-001', email: 'test@test.com', tenantId: 't1', role: 'admin', authMethod: 'session', rateLimitTier: 'free' },
    tenant: { id: 't1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', cookieDomain: 'ebatt.ai', name: 'eBatt.ai', displayName: 'eBatt.ai', fromEmail: 'reports@ebatt.ai', replyToEmail: 'support@ebatt.ai', stripeProductPrefix: 'ebatt', sourceSite: 'ebatt.ai' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  mockRequireRole.mockReturnValue({ authorized: true });
}

function authFailure(): void {
  mockAuth.mockResolvedValue({
    success: false,
    error: 'Authentication required',
    status: 401,
  });
}

/** A signed-in `org_kereru` member with `team` access (EBATT-681 org rule). */
function authActorSuccess(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      userId: 'user-001',
      email: 'test@test.com',
      tenantId: 't1',
      role: 'member',
      authMethod: 'session',
      rateLimitTier: 'free',
      actor: {
        org: { id: 'org_kereru', slug: 'kereru', kind: 'business', name: 'Kereru Power' },
        membershipRole: 'member',
        projectAccess: 'team',
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      },
    },
    tenant: { id: 't1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', cookieDomain: 'ebatt.ai', name: 'eBatt.ai', displayName: 'eBatt.ai', fromEmail: 'reports@ebatt.ai', replyToEmail: 'support@ebatt.ai', stripeProductPrefix: 'ebatt', sourceSite: 'ebatt.ai' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  mockRequireRole.mockReturnValue({ authorized: true });
}

function authzFailure(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: { userId: 'user-001', email: 'test@test.com', tenantId: 't1', role: 'user', authMethod: 'session', rateLimitTier: 'free' },
    tenant: { id: 't1', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai', cookieDomain: 'ebatt.ai', name: 'eBatt.ai', displayName: 'eBatt.ai', fromEmail: 'reports@ebatt.ai', replyToEmail: 'support@ebatt.ai', stripeProductPrefix: 'ebatt', sourceSite: 'ebatt.ai' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  mockRequireRole.mockReturnValue({ authorized: false, error: 'Requires admin role', status: 403 });
}

const VALID_POST_BODY = {
  topology: 1,
  controlMode: 1,
  latitude: -33.8,
  load: {
    summerLoad: Array(24).fill(40),
    winterLoad: Array(24).fill(35),
    summerSigma: 0.1,
    winterSigma: 0.1,
    hemisphere: 'south' as const,
  },
  generator: {
    nGen: 1,
    pGen: 60,
    lMin: 0.4,
    eFuel: 0.27,
    chgEff: 0.95,
    cFuel: 1.5,
  },
};

/** Every mock POST needs to reach its 200: `beforeEach`'s `vi.clearAllMocks()`
 *  wipes the queries/engine/storage doubles, and an unset `runSimulation`
 *  returns `undefined`, so `output.summary` throws and the route answers 500. */
function engineMocksForSuccessfulRun(simId: string): void {
  mockCreateSim.mockResolvedValue(simId);
  mockMarkRunning.mockResolvedValue(undefined);
  mockRunSim.mockReturnValue({
    topology: { id: 1, name: 'Generator only' },
    hourlyLoad: Array(8760).fill(40000),
    summary: { totalEnergyDemand: 350400, energyUnsupplied: 0, unsuppliedPercent: 0 },
  });
  mockStoreOutput.mockResolvedValue(`simulations/${simId}.json.gz`);
  mockUpdateResult.mockResolvedValue(undefined);
}

/** A completed simulation row as `mapRow` produces it, owned by `user-other`
 *  and carrying real lead PII. Overrides let each #618 case vary only the
 *  field under test (owner, PII, status). */
function simulationRow(overrides: Partial<HybridSimulation> = {}): HybridSimulation {
  return {
    id: 'sim-other',
    userId: 'user-other',
    projectWorkflowId: null,
    projectContextId: null,
    topology: TopologyType.PV_BATTERY,
    controlMode: 1,
    latitude: -33.8,
    seed: 42,
    status: 'completed',
    summary: { totalEnergyDemand: 1000, energyUnsupplied: 50, unsuppliedPercent: 5 },
    errorMessage: null,
    createdAt: '2026-01-01',
    completedAt: null,
    contactEmail: 'lead@example.com',
    contactName: 'A Lead',
    contactCompany: 'LeadCo',
    contactPhone: '+64 21 000 000',
    requestDiscussion: false,
    requestQuote: false,
    leadCaptured: false,
    ...overrides,
  };
}

// ── POST /api/v1/hybrid/simulations ───────────────────────────────────────

describe('POST /api/v1/hybrid/simulations', () => {
  // 2f0c278b made every hybrid route public. The two cases below pin that
  // contract: an unauthenticated (or non-admin) caller is SERVED — recorded as
  // 'anonymous' when there is no session — not rejected. Re-gating the route
  // fails here, which is the point.
  it('serves an unauthenticated POST (public since 2f0c278b), recorded as anonymous', async () => {
    authFailure();
    engineMocksForSuccessfulRun('sim-anon-001');

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);

    expect(res.status).toBe(200);
    expect(mockCreateSim).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      expect.objectContaining({ userId: 'anonymous' }),
      null,
    );
  });

  it('stamps the acting org on a signed-in run (EBATT-681)', async () => {
    authActorSuccess();
    engineMocksForSuccessfulRun('sim-org-001');

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);

    expect(res.status).toBe(200);
    expect(mockCreateSim).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      expect.objectContaining({ userId: 'user-001' }),
      'org_kereru',
    );
  });

  it('serves a non-admin POST (the route never calls requireRole)', async () => {
    authzFailure();
    engineMocksForSuccessfulRun('sim-nonadmin-001');

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);

    expect(res.status).toBe(200);
    expect(mockRequireRole).not.toHaveBeenCalled();
  });

  it('should return 400 for invalid body', async () => {
    authSuccess();
    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify({ topology: 'invalid' }),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);
    expect(res.status).toBe(400);
  });

  it('should create and run simulation successfully', async () => {
    authSuccess();
    mockCreateSim.mockResolvedValue('sim-new-001');
    mockMarkRunning.mockResolvedValue(undefined);
    mockRunSim.mockReturnValue({
      topology: { id: 1, name: 'Generator only' },
      hourlyLoad: Array(8760).fill(40000),
      summary: { totalEnergyDemand: 350400, energyUnsupplied: 0, unsuppliedPercent: 0 },
    });
    mockStoreOutput.mockResolvedValue('simulations/sim-new-001.json.gz');
    mockUpdateResult.mockResolvedValue(undefined);

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.id).toBe('sim-new-001');
    expect(data.result.status).toBe('completed');
    expect(data.result.summary).toBeDefined();
    expect(mockCreateSim).toHaveBeenCalledOnce();
    expect(mockRunSim).toHaveBeenCalledOnce();
    expect(mockStoreOutput).toHaveBeenCalledOnce();
  });

  it('should mark simulation failed when engine throws', async () => {
    authSuccess();
    mockCreateSim.mockResolvedValue('sim-fail-001');
    mockMarkRunning.mockResolvedValue(undefined);
    mockRunSim.mockImplementation(() => { throw new Error('Engine exploded'); });
    mockFailSim.mockResolvedValue(undefined);

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);

    expect(res.status).toBe(500);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(mockFailSim).toHaveBeenCalledWith(expect.anything() as any, 'sim-fail-001', 'Engine exploded');
  });

  it('should answer a battery fit failure with 400 validation_error at the battery path', async () => {
    const fitMsg = 'Battery rated capacity needs a positive fitted capacity at the longest discharge time';
    authSuccess();
    mockCreateSim.mockResolvedValue('sim-fit-001');
    mockMarkRunning.mockResolvedValue(undefined);
    mockRunSim.mockImplementation(() => { throw new BatteryFitError(fitMsg); });
    mockFailSim.mockResolvedValue(undefined);

    const { POST } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations', {
      method: 'POST',
      body: JSON.stringify(VALID_POST_BODY),
      headers: { 'Content-Type': 'application/json' },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await POST(req as any);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('validation_error');
    expect(body.error.details.issues[0].path).toEqual(['battery']);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(mockFailSim).toHaveBeenCalledWith(expect.anything() as any, 'sim-fit-001', fitMsg);
  });
});

// ── GET /api/v1/hybrid/simulations ────────────────────────────────────────

describe('GET /api/v1/hybrid/simulations', () => {
  // Public since 2f0c278b: an unauthenticated list request is scoped to the
  // shared 'anonymous' userId rather than rejected.
  it('serves an unauthenticated list request, scoped to anonymous', async () => {
    authFailure();
    mockListSims.mockResolvedValue([]);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any);

    expect(res.status).toBe(200);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(mockListSims).toHaveBeenCalledWith(expect.anything() as any, 'anonymous', undefined);
  });

  it('should list simulations for authenticated admin', async () => {
    authSuccess();
    mockListSims.mockResolvedValue([
      { id: 'sim-1', topology: 1 as TopologyType, controlMode: 1 as 1, latitude: -33.8, status: 'completed' as const, summary: null, errorMessage: null, createdAt: '2026-01-01', completedAt: null },
    ]);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.simulations).toHaveLength(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(mockListSims).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      projectScope({ userId: 'user-001' }),
      undefined,
    );
  });

  it('passes the acting org scope for an org member (EBATT-681)', async () => {
    authActorSuccess();
    mockListSims.mockResolvedValue([]);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any);

    expect(res.status).toBe(200);
    expect(mockListSims).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      {
        kind: 'org',
        userId: 'user-001',
        orgId: 'org_kereru',
        projectAccess: 'team',
        role: 'member',
      },
      undefined,
    );
  });

  it('should pass projectWorkflowId filter when provided', async () => {
    authSuccess();
    mockListSims.mockResolvedValue([]);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations?projectWorkflowId=wf-001');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any);

    expect(res.status).toBe(200);
    expect(mockListSims).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      projectScope({ userId: 'user-001' }),
      'wf-001',
    );
  });
});

// ── GET /api/v1/hybrid/simulations/[id] ───────────────────────────────────

describe('GET /api/v1/hybrid/simulations/[id]', () => {
  // Public since 2f0c278b: no session means the lookup still runs, so a missing
  // row answers 404 rather than 401. That difference is what proved the gate was
  // absent in production (#618).
  it('serves an unauthenticated detail request (404 for a missing row, never 401)', async () => {
    authFailure();
    mockGetSim.mockResolvedValue(null);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-001' }) });

    expect(res.status).toBe(404);
  });

  it('should return 404 for non-existent simulation', async () => {
    authSuccess();
    mockGetSim.mockResolvedValue(null);

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-missing');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-missing' }) });
    expect(res.status).toBe(404);
  });

  // #618 — the route is public, so a non-owner still gets 200 with the engineering
  // payload. What they must NOT get is the lead's contact details. Asserting the
  // withholding (not a 403) is the post-2f0c278b form of the same protection.
  it("withholds another user's contact PII (#618)", async () => {
    authSuccess(); // authenticates as user-001; the row below belongs to user-other
    mockGetSim.mockResolvedValue(simulationRow());

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-other');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-other' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.simulation.contactEmail).toBeNull();
    expect(data.result.simulation.contactName).toBeNull();
    expect(data.result.simulation.contactCompany).toBeNull();
    expect(data.result.simulation.contactPhone).toBeNull();
    // the engineering payload is still public
    expect(data.result.simulation.id).toBe('sim-other');
    expect(data.result.simulation.summary).toEqual({
      totalEnergyDemand: 1000,
      energyUnsupplied: 50,
      unsuppliedPercent: 5,
    });
  });

  it('serves an unauthenticated caller the row with contact PII nulled (#618)', async () => {
    // The anonymous-vs-anonymous case: `isOwner` is TRUE here ('anonymous'
    // matches 'anonymous'), which is exactly why PII uses the stricter
    // `isAuthenticatedOwner` predicate instead.
    authFailure();
    mockGetSim.mockResolvedValue(simulationRow({ id: 'sim-anon', userId: 'anonymous' }));

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-anon');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-anon' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.simulation.contactEmail).toBeNull();
    expect(data.result.simulation.contactName).toBeNull();
    expect(data.result.simulation.contactCompany).toBeNull();
    expect(data.result.simulation.contactPhone).toBeNull();
    expect(data.result.simulation.id).toBe('sim-anon');
  });

  it('returns contact PII to the authenticated owner (#618 does not over-block)', async () => {
    authSuccess();
    mockGetSim.mockResolvedValue(simulationRow({ id: 'sim-001', userId: 'user-001' }));

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-001' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.simulation.contactEmail).toBe('lead@example.com');
    expect(data.result.simulation.contactName).toBe('A Lead');
    expect(data.result.simulation.contactCompany).toBe('LeadCo');
    expect(data.result.simulation.contactPhone).toBe('+64 21 000 000');
  });

  it('refuses ?download=true for a simulation the caller does not own (#618)', async () => {
    authSuccess(); // user-001 asking for user-other's completed run
    mockGetSim.mockResolvedValue(simulationRow());

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request(
      'https://ebatt.ai/api/v1/hybrid/simulations/sim-other?download=true',
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-other' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.output).toBeUndefined();
    expect(data.result.simulation.id).toBe('sim-other');
    // the R2 key lookup is never even reached for a non-owner
    expect(mockDb.prepare).not.toHaveBeenCalled();
  });

  it('should return simulation detail for owner', async () => {
    authSuccess();
    mockGetSim.mockResolvedValue({
      id: 'sim-001',
      userId: 'user-001',
      projectWorkflowId: null,
      projectContextId: null,
      topology: TopologyType.PV_BATTERY,
      controlMode: 1 as 1,
      latitude: -33.8,
      seed: 42,
      status: 'completed',
      summary: { totalEnergyDemand: 1000, energyUnsupplied: 50, unsuppliedPercent: 5 },
      errorMessage: null,
      createdAt: '2026-01-01',
      completedAt: null,
      contactEmail: null,
      contactName: null,
      contactCompany: null,
      contactPhone: null,
      requestDiscussion: false,
      requestQuote: false,
      leadCaptured: false,
    });

    const { GET } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await GET(req as any, { params: Promise.resolve({ id: 'sim-001' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.simulation.id).toBe('sim-001');
  });
});

// ── DELETE /api/v1/hybrid/simulations/[id] ────────────────────────────────

describe('DELETE /api/v1/hybrid/simulations/[id]', () => {
  // Public since 2f0c278b: an unauthenticated DELETE reaches the query scoped to
  // 'anonymous', so a signed-in user's row is still out of reach (the query is
  // `WHERE id = ? AND user_id = ?`) — but the caller is not rejected up front.
  it('serves an unauthenticated DELETE, scoped to anonymous', async () => {
    authFailure();
    mockDeleteSim.mockResolvedValue({ deleted: true, r2Key: null });

    const { DELETE } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001', { method: 'DELETE' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await DELETE(req as any, { params: Promise.resolve({ id: 'sim-001' }) });

    expect(res.status).toBe(200);
    expect(mockDeleteSim).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      'sim-001',
      'anonymous',
    );
  });

  it('passes the acting org scope to deleteSimulation (EBATT-681)', async () => {
    authActorSuccess();
    mockDeleteSim.mockResolvedValue({ deleted: true, r2Key: null });

    const { DELETE } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001', { method: 'DELETE' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await DELETE(req as any, { params: Promise.resolve({ id: 'sim-001' }) });

    expect(res.status).toBe(200);
    expect(mockDeleteSim).toHaveBeenCalledWith(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect.anything() as any,
      'sim-001',
      {
        kind: 'org',
        userId: 'user-001',
        orgId: 'org_kereru',
        projectAccess: 'team',
        role: 'member',
      },
    );
  });

  it('should return 404 for non-existent or unowned simulation', async () => {
    authSuccess();
    mockDeleteSim.mockResolvedValue({ deleted: false, r2Key: null });

    const { DELETE } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-missing', { method: 'DELETE' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await DELETE(req as any, { params: Promise.resolve({ id: 'sim-missing' }) });
    expect(res.status).toBe(404);
  });

  it('should delete simulation and clean up R2', async () => {
    authSuccess();
    mockDeleteSim.mockResolvedValue({ deleted: true, r2Key: 'simulations/sim-001.json.gz' });
    mockDeleteOutput.mockResolvedValue(undefined);

    const { DELETE } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-001', { method: 'DELETE' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await DELETE(req as any, { params: Promise.resolve({ id: 'sim-001' }) });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.deleted).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(mockDeleteOutput).toHaveBeenCalledWith(expect.anything() as any, 'simulations/sim-001.json.gz');
  });

  it('should delete simulation without R2 cleanup if no r2Key', async () => {
    authSuccess();
    mockDeleteSim.mockResolvedValue({ deleted: true, r2Key: null });

    const { DELETE } = await import('@/app/api/v1/hybrid/simulations/[id]/route');
    const req = new Request('https://ebatt.ai/api/v1/hybrid/simulations/sim-pending', { method: 'DELETE' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await DELETE(req as any, { params: Promise.resolve({ id: 'sim-pending' }) });

    expect(res.status).toBe(200);
    expect(mockDeleteOutput).not.toHaveBeenCalled();
  });
});
