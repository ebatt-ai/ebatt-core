/**
 * EBATT-216 post-deploy #47 — POST /api/v1/project-context/ensure-default.
 *
 * Thin route tests — auth + wrapper correctness only. The underlying
 * ensureDefaultProject helper is covered by ensure-default.test.ts.
 *
 * Three cases per plan §Phase 2:
 *   (a) unauthenticated → 401
 *   (b) authenticated → 200 with {id, projectCode, created}
 *   (c) idempotency — second call returns the same id
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockEnsureDefault = vi.fn();
vi.mock('@/lib/project-context/ensure-default', () => ({
  ensureDefaultProject: (...args: unknown[]) => mockEnsureDefault(...args),
}));

// Minimal DB stub — route only checks existence of env.DB.
const mockDb = { prepare: vi.fn() };

function installCfContext(): void {
  (globalThis as unknown as Record<symbol, { env: { DB: unknown } }>)[
    Symbol.for('__cloudflare-context__')
  ] = { env: { DB: mockDb } };
}

function buildRequest(): NextRequest {
  return new NextRequest('https://ebatt.ai/api/v1/project-context/ensure-default', {
    method: 'POST',
  });
}

beforeEach(() => {
  mockAuth.mockReset();
  mockEnsureDefault.mockReset();
  installCfContext();
});

describe('POST /api/v1/project-context/ensure-default', () => {
  it('returns 401 when unauthenticated', async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: 'Unauthorized',
      status: 401,
    });

    const { POST } = await import(
      '@/app/api/v1/project-context/ensure-default/route'
    );
    const res = await POST(buildRequest());
    expect(res.status).toBe(401);
    expect(mockEnsureDefault).not.toHaveBeenCalled();
  });

  it('returns 200 with {id, projectCode, created} when authenticated', async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'user-1',
        email: 'a@b.com',
        tenantId: 'ebatt',
        role: 'user',
        rateLimitTier: 'free',
      },
      tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
    });
    mockEnsureDefault.mockResolvedValueOnce({
      id: 'proj-new',
      projectCode: 'PRJ-AB12CD',
      created: true,
    });

    const { POST } = await import(
      '@/app/api/v1/project-context/ensure-default/route'
    );
    const res = await POST(buildRequest());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      result: { id: string; projectCode: string; created: boolean };
    };
    expect(body.success).toBe(true);
    expect(body.result).toEqual({
      id: 'proj-new',
      projectCode: 'PRJ-AB12CD',
      created: true,
    });
    expect(mockEnsureDefault).toHaveBeenCalledWith(mockDb, 'ebatt', {
      kind: 'creator',
      userId: 'user-1',
    });
  });

  it('passes the org scope for a member actor (EBATT-673 D9)', async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'user-1',
        email: 'a@b.com',
        tenantId: 'ebatt',
        role: 'user',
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
      tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
    });
    mockEnsureDefault.mockResolvedValueOnce({
      id: 'proj-new',
      projectCode: 'PRJ-AB12CD',
      created: true,
    });

    const { POST } = await import(
      '@/app/api/v1/project-context/ensure-default/route'
    );
    const res = await POST(buildRequest());

    expect(res.status).toBe(200);
    expect(mockEnsureDefault).toHaveBeenCalledWith(mockDb, 'ebatt', {
      kind: 'org',
      userId: 'user-1',
      orgId: 'org_kereru',
      projectAccess: 'team',
      role: 'member',
    });
  });

  it('is idempotent — second call returns same id with created=false', async () => {
    mockAuth.mockResolvedValue({
      success: true,
      context: {
        authMethod: 'session',
        userId: 'user-1',
        email: 'a@b.com',
        tenantId: 'ebatt',
        role: 'user',
        rateLimitTier: 'free',
      },
      tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
    });
    mockEnsureDefault
      .mockResolvedValueOnce({ id: 'proj-same', projectCode: 'PRJ-XX0001', created: true })
      .mockResolvedValueOnce({ id: 'proj-same', projectCode: 'PRJ-XX0001', created: false });

    const { POST } = await import(
      '@/app/api/v1/project-context/ensure-default/route'
    );

    const res1 = await POST(buildRequest());
    const res2 = await POST(buildRequest());
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const body1 = (await res1.json()) as {
      result: { id: string; created: boolean };
    };
    const body2 = (await res2.json()) as {
      result: { id: string; created: boolean };
    };
    expect(body1.result.id).toBe(body2.result.id);
    expect(body1.result.created).toBe(true);
    expect(body2.result.created).toBe(false);
  });
});
