/**
 * EBATT-280 Sprint 1 — GET /api/v1/projects success-log tests (SPEC §5/§8).
 *
 * Proves the new `project_list_ok` structured log on the 200 path:
 *  1. Authenticated GET (items===total) → 200, envelope { projects, total },
 *     and a parsed `project_list_ok` line with returned===total, durationMs>=0.
 *  2. Truncation-visible case (returned < total) → the logged line carries
 *     returned===2 / total===9 (the field that makes a short-but-200 list — the
 *     #201 incident class — detectable).
 *  3. Unauthenticated GET → structured 401 and NO `project_list_ok` line.
 *
 * Harness mirrors the EBATT-257 drawings route test: vi.mock the auth middleware
 * and the queries module, and inject DB via the Cloudflare-context Symbol global
 * that getEnv() reads.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockList = vi.fn();
vi.mock('@/lib/project-context/queries', () => ({
  listProjectContexts: (...args: unknown[]) => mockList(...args),
  createProjectContext: vi.fn(),
}));

const USER_ID = 'user-u1';
const TENANT_X = 'tenant-x';

function authAs(userId = USER_ID, tenantId = TENANT_X) {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId,
      email: `${userId}@ex.com`,
      tenantId,
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function mkRow(id: string) {
  return {
    id,
    name: `Project ${id}`,
    application: 'telecom',
    projectType: 'battery',
    stage: 2,
    updatedAt: '2026-06-18T00:00:00.000Z',
    archivedAt: null,
  };
}

function mkReq(query = '') {
  return new NextRequest(`http://localhost/api/v1/projects${query}`, {
    method: 'GET',
  });
}

async function callGet(req: NextRequest) {
  const { GET } = await import('@/app/api/v1/projects/route');
  return GET(req);
}

let logSpy: ReturnType<typeof vi.spyOn>;

/** Parse every project_list_ok line the route emitted via console.log. */
function loggedOkLines(): Array<Record<string, unknown>> {
  return logSpy.mock.calls
    .map((c: unknown[]) => {
      try {
        return JSON.parse(c[0] as string) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter(
      (o: Record<string, unknown> | null): o is Record<string, unknown> =>
        !!o && o.event === 'project_list_ok',
    );
}

beforeEach(() => {
  mockAuth.mockResolvedValue(authAs());
  mockList.mockResolvedValue({ items: [], total: 0 });
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: {} },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('GET /api/v1/projects — project_list_ok success log', () => {
  it('case 1 — authenticated GET returns 200 and emits project_list_ok (returned===total)', async () => {
    mockList.mockResolvedValue({ items: [mkRow('p1'), mkRow('p2'), mkRow('p3')], total: 3 });

    const res = await callGet(mkReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.result.projects).toHaveLength(3);
    expect(body.result.total).toBe(3);

    const lines = loggedOkLines();
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(line.requestId).toEqual(expect.any(String));
    expect(line.userId).toBe(USER_ID);
    expect(line.returned).toBe(3);
    expect(line.total).toBe(3);
    expect(typeof line.durationMs).toBe('number');
    expect(line.durationMs as number).toBeGreaterThanOrEqual(0);
  });

  it('case 2 — truncation-visible: returned < total is logged (returned===2, total===9)', async () => {
    mockList.mockResolvedValue({ items: [mkRow('p1'), mkRow('p2')], total: 9 });

    const res = await callGet(mkReq());
    expect(res.status).toBe(200);

    const lines = loggedOkLines();
    expect(lines).toHaveLength(1);
    expect(lines[0].returned).toBe(2);
    expect(lines[0].total).toBe(9);
  });

  it('case 3 — unauthenticated GET returns 401 and emits NO project_list_ok line', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });

    const res = await callGet(mkReq());
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(loggedOkLines()).toHaveLength(0);
    expect(mockList).not.toHaveBeenCalled();
  });
});
