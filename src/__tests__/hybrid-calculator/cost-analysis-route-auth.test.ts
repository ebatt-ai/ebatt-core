/**
 * EBATT-640 (BF-3) — cost-analysis route owner scoping.
 *
 * C1–C5 per SPEC §5 and operator amendment 1. The route under test is real;
 * `authenticateRequest` and the D1 ownership read are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Module mocks (must declare before importing the route) ─────────────

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));

vi.mock('@/lib/build-version', () => ({ BUILD_VERSION: 'test-version' }));
vi.mock('server-only', () => ({}));

const mockGetCloudflareEnv = vi.fn();
const mockIsLocalDev = vi.fn().mockReturnValue(false);
vi.mock('@/lib/cloudflare-env', () => ({
  getCloudflareEnv: () => mockGetCloudflareEnv(),
  isLocalDev: () => mockIsLocalDev(),
  DEV_MODE_MESSAGE: 'dev mode',
}));

vi.mock('@/lib/api/auth-middleware', () => ({ authenticateRequest: vi.fn() }));

// EBATT-896: the route now resolves the tenant for the site-vendor scope; the request stubs
// carry no headers, so this mock keeps the read at the setting-off default (tenant ebatt).
vi.mock('@/lib/api/tenant', () => ({ resolveTenant: vi.fn(async () => ({ id: 'ebatt' })) }));

vi.mock('@/lib/hybrid-calculator/queries', () => ({
  getOwnedSimulationRow: vi.fn(),
}));

vi.mock('@/lib/hybrid-calculator/storage', () => ({
  retrieveSimulationOutput: vi.fn(),
}));

// ── Route import (after mocks) ─────────────────────────────────────────
import { GET, POST } from '@/app/api/v1/hybrid/cost-analysis/route';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { getOwnedSimulationRow } from '@/lib/hybrid-calculator/queries';
import { retrieveSimulationOutput } from '@/lib/hybrid-calculator/storage';

const mockAuthenticateRequest = vi.mocked(authenticateRequest);
const mockGetOwnedSimulationRow = vi.mocked(getOwnedSimulationRow);
const mockRetrieveSimulationOutput = vi.mocked(retrieveSimulationOutput);

// ── Test fixtures ──────────────────────────────────────────────────────

const OWNER_ROW = {
  id: 'sim-1',
  status: 'completed',
  user_id: 'user-1',
};

const ANONYMOUS_ROW = {
  id: 'sim-1',
  status: 'completed',
  user_id: 'anonymous',
};

const SIM_INPUT_JSON = JSON.stringify({
  system: { topology: 4, controlMode: 1, latitude: -1.3 },
  load: {
    summerLoad: Array(24).fill(5),
    winterLoad: Array(24).fill(4),
    summerSigma: 0.5,
    winterSigma: 0.4,
    hemisphere: 'north',
  },
  pv: {
    monthlyKtm: Array(12).fill(0.5),
    ambientTemp: Array(12).fill(25),
    kE: 0.9, kM: 0.95, pStc: 10000, pInv: 10000,
    gamma: -0.004, effPv: 0.85, pvCoupling: 'DC',
    tilt: 15, azimuth: 0, albedo: 0.2,
  },
  battery: {
    nBatt: 4, vDc: 48, currents: [10, 20], times: [20, 10],
    socMin: 0.2, socCyc: 0.8, soc0: 0.5, effConv: 0.95,
    pSet: 0, tSet: [0, 0],
  },
  generator: { nGen: 1, pGen: 30, lMin: 0.3, eFuel: 0.3, chgEff: 0.8, cFuel: 0.65 },
  seed: 42,
});

const SIM_OUTPUT = {
  summary: {
    totalEnergyDemand: 40000,
    energyUnsupplied: 200,
    unsuppliedPercent: 0.5,
    pvOutput: { totalGHI: 60000, totalIncident: 55000, totalPV: 18000, usefulPV: 14000, excessPV: 4000 },
    batterySupplied: 6000,
    generatorOutput: { loadSupplied: 20000, excessGen: 1000, fuelUsed: 6000 },
  },
};

function createDbMock() {
  const prepare = vi.fn(() => {
    const stmt = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn(async () => ({ r2_key: 'r2-key', input_json: SIM_INPUT_JSON })),
      all: vi.fn(async () => ({ results: [], success: true, meta: {} })),
      run: vi.fn().mockResolvedValue({ success: true, meta: {} }),
    };
    return stmt;
  });
  return { db: { prepare } as never };
}

function makeEnv() {
  const { db } = createDbMock();
  return {
    env: { DB: db, WORKFLOW_OUTPUTS: {} as never, AI_CACHE: null },
    db,
  };
}

interface MockResponse {
  body: {
    success: boolean;
    result?: Record<string, unknown>;
    error?: { type: string; message: string };
    metadata?: Record<string, unknown>;
  };
  status: number;
}

function responseOf(response: unknown): MockResponse {
  return response as MockResponse;
}

function withoutRequestId(body: {
  metadata?: Record<string, unknown>;
}): Record<string, unknown> {
  const copy = JSON.parse(JSON.stringify(body)) as { metadata?: Record<string, unknown> };
  if (copy.metadata) delete copy.metadata.requestId;
  return copy;
}

function getRequest(simulationId: string): { url: string } {
  return { url: `https://x/api/v1/hybrid/cost-analysis?simulationId=${simulationId}` };
}

function postRequest(body: unknown): { url: string; json: () => Promise<unknown> } {
  return {
    url: 'https://x/api/v1/hybrid/cost-analysis',
    json: async () => body,
  };
}

describe('cost-analysis route — owner scoping (EBATT-640)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRetrieveSimulationOutput.mockResolvedValue(SIM_OUTPUT as never);
  });

  it('C1: signed-in owner reaches their own completed simulation', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-1' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(OWNER_ROW as never);

    const response = responseOf(await GET(getRequest('sim-1') as never));

    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(env.DB, 'sim-1', {
      kind: 'creator',
      userId: 'user-1',
    });
    expect(response.status).toBe(200);
    expect(response.body.result?.simulationId).toBe('sim-1');
  });

  it('C2: another user’s id gets the same 404 as an unknown id and no R2 read', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-2' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(null);

    const foreign = responseOf(await GET(getRequest('sim-1') as never));

    expect(foreign.status).toBe(404);
    expect(foreign.body.error?.type).toBe('validation_error');
    expect(foreign.body.error?.message).toBe('Simulation not found');
    expect(mockRetrieveSimulationOutput).not.toHaveBeenCalled();

    const unknown = responseOf(await GET(getRequest('never-created') as never));

    expect(unknown.status).toBe(404);
    expect(withoutRequestId(foreign.body)).toEqual(withoutRequestId(unknown.body));
  });

  it('C3: signed-out caller resolves to the shared anonymous id', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: false,
      status: 401,
      error: 'Authentication required',
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(ANONYMOUS_ROW as never);

    const response = responseOf(await GET(getRequest('sim-1') as never));

    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(env.DB, 'sim-1', 'anonymous');
    expect(response.status).toBe(200);
  });

  it('C4: a throwing authenticateRequest also resolves to anonymous (no 500)', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockRejectedValue(new Error('boom'));
    mockGetOwnedSimulationRow.mockResolvedValue(ANONYMOUS_ROW as never);

    const response = responseOf(await GET(getRequest('sim-1') as never));

    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(env.DB, 'sim-1', 'anonymous');
    expect(response.status).not.toBe(500);
  });

  // Spec test 8b (EBATT-681): an org actor passes projectScope, and the not-completed branch is 400.
  it('C6: an org_kereru team member reaches the not-completed branch with its org scope', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: {
        userId: 'user-org',
        actor: {
          org: { id: 'org_kereru', slug: 'kereru', kind: 'business', name: 'Kereru Power' },
          membershipRole: 'member',
          projectAccess: 'team',
          canSeeCost: false,
          capabilities: [],
          isOperatorStaff: false,
        },
      },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue({
      id: 'sim-1',
      status: 'pending',
      user_id: 'someone-else',
    } as never);

    const response = responseOf(await GET(getRequest('sim-1') as never));

    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(env.DB, 'sim-1', {
      kind: 'org',
      userId: 'user-org',
      orgId: 'org_kereru',
      projectAccess: 'team',
      role: 'member',
    });
    expect(response.status).toBe(400);
    expect(response.body.error?.message).toContain('Simulation has not completed');
  });

  it('C7: an org actor that cannot see the row gets 404 and no R2 read', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: {
        userId: 'user-org',
        actor: {
          org: { id: 'org_kereru', slug: 'kereru', kind: 'business', name: 'Kereru Power' },
          membershipRole: 'member',
          projectAccess: 'team',
          canSeeCost: false,
          capabilities: [],
          isOperatorStaff: false,
        },
      },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(null);

    const response = responseOf(await GET(getRequest('sim-1') as never));

    expect(response.status).toBe(404);
    expect(response.body.error?.message).toBe('Simulation not found');
    expect(mockRetrieveSimulationOutput).not.toHaveBeenCalled();
  });

  it('C5: the POST handler scopes to the signed-in non-owner', async () => {
    const { env } = makeEnv();
    mockGetCloudflareEnv.mockReturnValue(env);
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-2' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(null);

    const response = responseOf(
      await POST(postRequest({ simulationId: 'sim-1' }) as never),
    );

    expect(response.status).toBe(404);
    expect(response.body.error?.message).toBe('Simulation not found');
    expect(mockGetOwnedSimulationRow).toHaveBeenCalledTimes(1);
    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(env.DB, 'sim-1', {
      kind: 'creator',
      userId: 'user-2',
    });
  });
});
