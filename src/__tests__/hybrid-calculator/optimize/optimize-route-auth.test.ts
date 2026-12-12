/**
 * EBATT-640 (BF-3) — optimize route auth gate and owner scoping.
 *
 * O1–O6 per SPEC §5 and operator amendment 2. The route under test is real;
 * `authenticateRequest`, the D1 ownership read, the optimizer and its preset
 * builder are mocked.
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

vi.mock('@/lib/hybrid-calculator/queries', () => ({
  getOwnedSimulationRow: vi.fn(),
}));

vi.mock('@/lib/hybrid-calculator/optimizer', () => ({ runOptimization: vi.fn() }));

vi.mock('@/lib/hybrid-calculator/optimizer/presets', () => ({
  buildOptimizerConfig: vi.fn(() => ({})),
  DEFAULT_CONSTRAINTS: {},
}));

// ── Route import (after mocks) ─────────────────────────────────────────
import { POST } from '@/app/api/v1/hybrid/optimize/route';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { getOwnedSimulationRow } from '@/lib/hybrid-calculator/queries';
import { runOptimization } from '@/lib/hybrid-calculator/optimizer';
import { buildOptimizerConfig } from '@/lib/hybrid-calculator/optimizer/presets';
import { projectScope } from '@/lib/data/project-scope';

const mockAuthenticateRequest = vi.mocked(authenticateRequest);
const mockGetOwnedSimulationRow = vi.mocked(getOwnedSimulationRow);
const mockRunOptimization = vi.mocked(runOptimization);
const mockBuildOptimizerConfig = vi.mocked(buildOptimizerConfig);

const DB = {};

const COMPLETED_ROW = {
  id: 'sim-1',
  user_id: 'user-1',
  status: 'completed',
  input_json: '{}',
};

const RUNNING_ROW = {
  ...COMPLETED_ROW,
  status: 'running',
};

const OPTIMIZATION_RESULT = {
  paretoFront: [],
  curatedScenarios: [],
  totalEvaluations: 1,
  cacheHits: 0,
  runtimeMs: 1,
  stageTiming: { samplingMs: 0, evolutionMs: 1, validationMs: 0 },
};

interface MockResponse {
  body: {
    success: boolean;
    result?: Record<string, unknown>;
    error?: { type: string; message: string };
  };
  status: number;
}

function responseOf(response: unknown): MockResponse {
  return response as MockResponse;
}

function makeRequest(body: unknown): {
  url: string;
  headers: Headers;
  json: () => Promise<unknown>;
} {
  return {
    url: 'https://x/api/v1/hybrid/optimize',
    headers: new Headers(),
    json: async () => body,
  };
}

describe('optimize route — auth gate and owner scoping (EBATT-640)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCloudflareEnv.mockReturnValue({ DB });
    mockBuildOptimizerConfig.mockReturnValue({} as never);
    mockRunOptimization.mockReturnValue(OPTIMIZATION_RESULT as never);
  });

  it('O1: signed-out caller gets 401 before the body is parsed or anything is loaded', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: false,
      status: 401,
      error: 'Authentication required. Please log in.',
    } as never);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(401);
    expect(response.body.error?.type).toBe('authentication_error');
    expect(mockGetOwnedSimulationRow).not.toHaveBeenCalled();
    expect(mockRunOptimization).not.toHaveBeenCalled();
  });

  it('O2: a throwing authenticateRequest is treated as unauthenticated', async () => {
    mockAuthenticateRequest.mockRejectedValue(new Error('boom'));

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(401);
    expect(response.body.error?.type).toBe('authentication_error');
    expect(mockGetOwnedSimulationRow).not.toHaveBeenCalled();
  });

  it('O3: another user’s simulation answers 404 and never runs the optimizer', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-2' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(null);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(404);
    expect(response.body.error?.message).toBe('Simulation not found');
    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(
      DB,
      'sim-1',
      projectScope({ userId: 'user-2' }),
    );
    expect(mockRunOptimization).not.toHaveBeenCalled();
  });

  it('O7: a teammate scope reaches the row; a scope that cannot see it still answers 404', async () => {
    const actor = {
      org: { id: 'org_kereru', slug: 'kereru', kind: 'business', name: 'Kereru Power' },
      membershipRole: 'member',
      projectAccess: 'team',
      canSeeCost: false,
      capabilities: [],
      isOperatorStaff: false,
    };
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-2', actor },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(null);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(404);
    expect(response.body.error?.message).toBe('Simulation not found');
    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(
      DB,
      'sim-1',
      {
        kind: 'org',
        userId: 'user-2',
        orgId: 'org_kereru',
        projectAccess: 'team',
        role: 'member',
      },
    );
    expect(mockRunOptimization).not.toHaveBeenCalled();
  });

  it('O4: the owner optimizes their own completed simulation', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-1' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(COMPLETED_ROW as never);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(200);
    expect(mockGetOwnedSimulationRow).toHaveBeenCalledWith(
      DB,
      'sim-1',
      projectScope({ userId: 'user-1' }),
    );
    expect(mockRunOptimization).toHaveBeenCalledTimes(1);
    expect(response.body.result?.simulationId).toBe('sim-1');
    expect(response.body.result?.preset).toBe('economy');
  });

  it('O5: an owned but running simulation still answers 400', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      context: { userId: 'user-1' },
    } as never);
    mockGetOwnedSimulationRow.mockResolvedValue(RUNNING_ROW as never);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(400);
    expect(response.body.error?.message).toBe(
      'Simulation must be completed before optimization',
    );
  });

  it('O6: a non-401 authenticateRequest failure status is forwarded (amendment 2)', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: false,
      status: 403,
      error: 'This API key is not valid on this site.',
    } as never);

    const response = responseOf(
      await POST(makeRequest({ simulationId: 'sim-1', preset: 'economy' }) as never),
    );

    expect(response.status).toBe(403);
    expect(response.body.error?.type).toBe('authentication_error');
  });
});
