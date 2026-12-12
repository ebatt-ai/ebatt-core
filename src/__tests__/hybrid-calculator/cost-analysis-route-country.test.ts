/**
 * EBATT-227 Sprint 2 — cost-analysis route country resolution tests.
 *
 * Exercises the GET handler with a mocked Cloudflare env (D1 + R2 + KV).
 * 6 cases per SPEC §8.1.B.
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

const mockGetOwnedSimulationRow = vi.fn();
vi.mock('@/lib/hybrid-calculator/queries', () => ({
  getOwnedSimulationRow: (...args: unknown[]) => mockGetOwnedSimulationRow(...args),
}));

vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn().mockResolvedValue({ success: true, context: { userId: 'user-1' } }),
}));

// EBATT-896: the route now resolves the tenant for the site-vendor scope; the request stubs
// carry no headers, so this mock keeps the read at the setting-off default (tenant ebatt).
vi.mock('@/lib/api/tenant', () => ({ resolveTenant: vi.fn(async () => ({ id: 'ebatt' })) }));

const mockRetrieveSimulationOutput = vi.fn();
vi.mock('@/lib/hybrid-calculator/storage', () => ({
  retrieveSimulationOutput: (...args: unknown[]) => mockRetrieveSimulationOutput(...args),
}));

// ── Route import (after mocks) ─────────────────────────────────────────
import { GET } from '@/app/api/v1/hybrid/cost-analysis/route';

// ── Test fixtures ──────────────────────────────────────────────────────

const COMPLETED_SIM = {
  id: 'sim-1',
  status: 'completed',
  userId: 'user-1',
  user_id: 'user-1',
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

interface DbScript {
  /** Row returned by `SELECT r2_key, input_json FROM hybrid_simulations`. */
  r2Row?: { r2_key: string | null; input_json: string | null };
  /** Row returned by `SELECT project_context_id FROM hybrid_simulations`. */
  projectContextIdRow?: { project_context_id: string | null };
  /** Row returned by `SELECT location_json FROM project_contexts`. */
  locationJsonRow?: { location_json: string | null };
  /** Rows returned by `SELECT * FROM cost_benchmarks ...` (resolver). */
  benchmarkRows?: unknown[];
}

function createDbMock(script: DbScript) {
  const calls: string[] = [];
  const prepare = vi.fn((sql: string) => {
    calls.push(sql);
    const stmt = {
      bind: vi.fn().mockReturnThis(),
      first: vi.fn(async () => {
        if (sql.includes('r2_key, input_json')) {
          return script.r2Row ?? { r2_key: 'r2-key', input_json: SIM_INPUT_JSON };
        }
        if (sql.includes('project_context_id FROM hybrid_simulations')) {
          return script.projectContextIdRow ?? { project_context_id: null };
        }
        if (sql.includes('location_json FROM project_contexts')) {
          return script.locationJsonRow ?? { location_json: null };
        }
        return null;
      }),
      all: vi.fn(async () => ({
        results: script.benchmarkRows ?? [],
        success: true,
        meta: {},
      })),
      run: vi.fn().mockResolvedValue({ success: true, meta: {} }),
    };
    return stmt;
  });
  return { db: { prepare } as never, prepare, calls };
}

function makeEnv(dbMock: ReturnType<typeof createDbMock>['db']) {
  return {
    DB: dbMock,
    WORKFLOW_OUTPUTS: {} as never,
    AI_CACHE: null,
  };
}

function makeRequest(url: string): { url: string } {
  return { url };
}

async function readResultBody(response: unknown): Promise<{ success: boolean; result?: Record<string, unknown> }> {
  const r = response as { body: { success: boolean; result?: Record<string, unknown> } };
  return r.body;
}

describe('GET /api/v1/hybrid/cost-analysis — country resolution (EBATT-227)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOwnedSimulationRow.mockResolvedValue(COMPLETED_SIM);
    mockRetrieveSimulationOutput.mockResolvedValue(SIM_OUTPUT);
  });

  // Case 1 — explicit query param overrides project_context.
  it('explicit ?countryCode= overrides project_context auto-detect', async () => {
    const { db } = createDbMock({
      r2Row: { r2_key: 'r2-key', input_json: SIM_INPUT_JSON },
      projectContextIdRow: { project_context_id: 'ctx-nz' },
      locationJsonRow: { location_json: JSON.stringify({ country: 'NZ', region: 'NI' }) },
      benchmarkRows: [],
    });
    mockGetCloudflareEnv.mockReturnValue(makeEnv(db));

    const res = await GET(
      makeRequest('https://x/api/v1/hybrid/cost-analysis?simulationId=sim-1&countryCode=AU&regionCode=NSW') as never,
    );
    const body = await readResultBody(res);

    expect(body.success).toBe(true);
    expect(body.result?.resolvedCountry).toBe('AU');
    expect(body.result?.resolvedRegion).toBe('NSW');
    expect(body.result?.detectedFromProjectContext).toBe(false);
  });

  // Case 2 — project_context auto-detect (NZ-NI) with no query param.
  it('auto-detects country/region from project_context when no query param is set', async () => {
    const { db } = createDbMock({
      r2Row: { r2_key: 'r2-key', input_json: SIM_INPUT_JSON },
      projectContextIdRow: { project_context_id: 'ctx-nz' },
      locationJsonRow: { location_json: JSON.stringify({ country: 'NZ', region: 'North Island' }) },
      benchmarkRows: [],
    });
    mockGetCloudflareEnv.mockReturnValue(makeEnv(db));

    const res = await GET(
      makeRequest('https://x/api/v1/hybrid/cost-analysis?simulationId=sim-1') as never,
    );
    const body = await readResultBody(res);

    expect(body.success).toBe(true);
    expect(body.result?.resolvedCountry).toBe('NZ');
    expect(body.result?.resolvedRegion).toBe('NI');
    expect(body.result?.detectedFromProjectContext).toBe(true);
  });

  // Case 3 — project_context with country=null falls back to legacy regionId.
  it('falls back to regionId when project_context has no country', async () => {
    const { db } = createDbMock({
      r2Row: { r2_key: 'r2-key', input_json: SIM_INPUT_JSON },
      projectContextIdRow: { project_context_id: 'ctx-old' },
      locationJsonRow: { location_json: JSON.stringify({ country: null, region: null }) },
      benchmarkRows: [],
    });
    mockGetCloudflareEnv.mockReturnValue(makeEnv(db));

    const res = await GET(
      makeRequest('https://x/api/v1/hybrid/cost-analysis?simulationId=sim-1&regionId=sub-saharan-africa') as never,
    );
    const body = await readResultBody(res);

    expect(body.success).toBe(true);
    expect(body.result?.resolvedCountry).toBeNull();
    expect(body.result?.detectedFromProjectContext).toBe(false);
    expect(body.result?.regionId).toBe('sub-saharan-africa');
  });

  // Case 4 — simulation has no project_context_id at all.
  it('treats missing project_context_id as "no detection"', async () => {
    const { db } = createDbMock({
      r2Row: { r2_key: 'r2-key', input_json: SIM_INPUT_JSON },
      projectContextIdRow: { project_context_id: null },
      benchmarkRows: [],
    });
    mockGetCloudflareEnv.mockReturnValue(makeEnv(db));

    const res = await GET(
      makeRequest('https://x/api/v1/hybrid/cost-analysis?simulationId=sim-1') as never,
    );
    const body = await readResultBody(res);

    expect(body.success).toBe(true);
    expect(body.result?.resolvedCountry).toBeNull();
    expect(body.result?.detectedFromProjectContext).toBe(false);
  });

  // Case 5 — response includes a non-empty attributions array.
  it('response includes attributions[] and overallConfidence', async () => {
    const { db } = createDbMock({
      r2Row: { r2_key: 'r2-key', input_json: SIM_INPUT_JSON },
      projectContextIdRow: { project_context_id: null },
      benchmarkRows: [],
    });
    mockGetCloudflareEnv.mockReturnValue(makeEnv(db));

    const res = await GET(
      makeRequest('https://x/api/v1/hybrid/cost-analysis?simulationId=sim-1') as never,
    );
    const body = await readResultBody(res);

    const attributions = body.result?.attributions as Array<unknown> | undefined;
    expect(Array.isArray(attributions)).toBe(true);
    expect((attributions ?? []).length).toBeGreaterThan(0);
    expect(body.result?.overallConfidence).toBeDefined();
  });

  // Case 6 — AI tool input schema accepts countryCode (Zod parses optional countryCode).
  it('costAnalysisRequestSchema accepts countryCode + regionCode', async () => {
    const { costAnalysisRequestSchema } = await import('@/lib/hybrid-calculator/cost-model/schemas');
    const parsed = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-1',
      countryCode: 'AU',
      regionCode: 'NSW',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.countryCode).toBe('AU');
      expect(parsed.data.regionCode).toBe('NSW');
    }
  });
});
