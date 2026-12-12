/**
 * EBATT-672 Sprint 3 — GET /api/v1/projects/[id]/drawings/compose-input (§5 tests 1-5).
 *
 * Dependencies are mocked at the module boundary (auth, ownership, project read, R2 read);
 * the route's own control flow — 503/401/404/200 ordering and the one-404 contract — is what
 * these cases pin. Case 2 also asserts the R2 read never happens for a non-owner.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockOwns = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockOwns(...args),
}));

const mockCtx = vi.fn();
vi.mock('@/lib/project-context/queries', () => ({
  getProjectContext: (...args: unknown[]) => mockCtx(...args),
}));

const mockLoad = vi.fn();
vi.mock('@/lib/packages/drawing-source', () => ({
  loadDrawingComposeInput: (...args: unknown[]) => mockLoad(...args),
}));

/** EBATT-719 Sprint 6: the route replaces the stored status with a read made now; default null. */
const mockReviewStatus = vi.fn(async (..._args: unknown[]) => null as BatteryReviewState | null);
vi.mock('@/lib/batteries/review-status-lookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/batteries/review-status-lookup')>()),
  getSelectedBatteryReviewStatus: (...args: unknown[]) => mockReviewStatus(...args),
}));

const TENANT = 'ebatt';
const USER_ID = 'user-u1';
const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const HASH = 'hash-abc';
const COMPOSE_INPUT = {
  systemData: { chemistry: 'VRLA' },
  room: { lengthM: 5 },
  electrical: { voltage: 48 },
};

function authAs() {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: USER_ID,
      email: 'u1@ex.com',
      tenantId: TENANT,
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: TENANT, domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function setEnv(env: Record<string, unknown>): void {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = { env };
}

async function call(id = PROJECT_ID) {
  const { GET } = await import('@/app/api/v1/projects/[id]/drawings/compose-input/route');
  return GET(
    new NextRequest(`http://localhost/api/v1/projects/${id}/drawings/compose-input`),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  mockAuth.mockResolvedValue(authAs());
  mockOwns.mockResolvedValue(true);
  mockCtx.mockResolvedValue({ id: PROJECT_ID, drawingSet: { inputsHash: HASH } });
  mockLoad.mockResolvedValue(COMPOSE_INPUT);
  mockReviewStatus.mockResolvedValue(null);
  setEnv({ DB: {}, PROJECT_DOCS: {} });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('GET /api/v1/projects/[id]/drawings/compose-input', () => {
  it('case 1 — no auth returns 401 and reads nothing', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('authentication_error');
    expect(mockOwns).not.toHaveBeenCalled();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('case 2 — non-owner returns 404 Project not found and never reads R2', async () => {
    mockOwns.mockResolvedValue(false);
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(404);
    // The whole absent-project 404 envelope, not just the message: a non-owner gets the
    // same body a missing project would, apart from the per-request id.
    expect(body).toEqual({
      success: false,
      error: { type: 'validation_error', message: 'Project not found' },
      metadata: { apiVersion: '1.0.0', requestId: expect.any(String) },
    });
    expect(mockCtx).not.toHaveBeenCalled();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('case 3 — owner with no drawingSet returns 404 No persisted drawing input', async () => {
    mockCtx.mockResolvedValue({ id: PROJECT_ID, drawingSet: null });
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.message).toBe('No persisted drawing input');
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('case 4 — loader returns null → 404 No persisted drawing input', async () => {
    mockLoad.mockResolvedValue(null);
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.message).toBe('No persisted drawing input');
  });

  it('case 5 — owner with input returns 200 and reads (PROJECT_DOCS, id, inputsHash)', async () => {
    const env = (globalThis as Record<symbol, { env: Record<string, unknown> }>)[
      Symbol.for('__cloudflare-context__')
    ].env;
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ composeInput: COMPOSE_INPUT, inputsHash: HASH });
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockLoad).toHaveBeenCalledWith(env.PROJECT_DOCS, PROJECT_ID, HASH);
  });

  it('case 6 — missing PROJECT_DOCS binding returns 503', async () => {
    setEnv({ DB: {} });
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.error.message).toBe('Service temporarily unavailable');
  });

  it('case 7 — loader throw returns 500 and logs one structured error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockRejectedValue(new Error('r2 exploded'));
    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error.type).toBe('internal_error');
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0][0])).toContain('drawing_compose_input_read_failed');
    errorSpy.mockRestore();
  });
});

// --- EBATT-719 Sprint 6: the stored status is replaced by a read made now (A2, §4.7) ----------
//
// The persisted input names the status of ITS save; the response names the current one and keeps
// `inputsHash` (it identifies which persisted input was loaded; the upgrade never re-hashes it).
describe('EBATT-719 Sprint 6 — current battery review status', () => {
  const STORED_UNREVIEWED = { ...COMPOSE_INPUT, batteryReviewStatus: 'unreviewed' };

  it('case 8 — stored unreviewed + current verified → verified in the response, same inputsHash', async () => {
    mockLoad.mockResolvedValue(STORED_UNREVIEWED);
    mockReviewStatus.mockResolvedValue('verified');

    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result.composeInput.batteryReviewStatus).toBe('verified');
    expect(body.result.inputsHash).toBe(HASH);
    const { batteryReviewStatus: _status, ...rest } = body.result.composeInput as Record<string, unknown>;
    expect(rest).toEqual(COMPOSE_INPUT);
  });

  it('case 9 — current null → the stored key is removed, never null', async () => {
    mockLoad.mockResolvedValue(STORED_UNREVIEWED);
    mockReviewStatus.mockResolvedValue(null);

    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect('batteryReviewStatus' in body.result.composeInput).toBe(false);
    expect(body.result.composeInput).toEqual(COMPOSE_INPUT);
  });

  it('case 10 — stored without a status + current flagged → flagged in the response', async () => {
    mockReviewStatus.mockResolvedValue('flagged');

    const res = await call();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.result.composeInput.batteryReviewStatus).toBe('flagged');
  });

  it('case 11 — the read uses the project context batteryId; a non-owner never reads', async () => {
    mockCtx.mockResolvedValue({
      id: PROJECT_ID,
      drawingSet: { inputsHash: HASH },
      selectedBattery: { batteryId: '812' },
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(mockReviewStatus).toHaveBeenCalledWith(expect.anything(), TENANT, '812');

    vi.clearAllMocks();
    mockOwns.mockResolvedValue(false);
    mockAuth.mockResolvedValue(authAs());
    const denied = await call();
    expect(denied.status).toBe(404);
    expect(mockReviewStatus).not.toHaveBeenCalled();
  });
});
