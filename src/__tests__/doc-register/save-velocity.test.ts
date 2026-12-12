/**
 * EBATT-216 Sprint 6: save-route velocity cap tests.
 *
 * Verifies per-user rolling-window limit on POST /api/v1/doc-register/save:
 *   case 1: 20 saves within 60s from same user → all 201
 *   case 2: 21st save → 429 + Retry-After
 *   case 3: two distinct users each have independent 20-save quotas
 *
 * Mocks auth + ownership + orchestrator so we exercise the gate only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { _resetRollingWindow } from '@/lib/rate-limit/rolling-window';

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockVerifyOwnership = vi.fn();
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyOwnership(...args),
}));

const mockSaveGenerated = vi.fn();
vi.mock('@/lib/doc-register/save', async () => {
  const actual = await vi.importActual<typeof import('@/lib/doc-register/save')>(
    '@/lib/doc-register/save',
  );
  return {
    ...actual,
    saveGeneratedDocument: (...args: unknown[]) => mockSaveGenerated(...args),
  };
});

const mockEnsureDefault = vi.fn();
vi.mock('@/lib/project-context/ensure-default', () => ({
  ensureDefaultProject: (...args: unknown[]) => mockEnsureDefault(...args),
}));

// Bypass SHA-256 integrity re-compute by returning the test sha directly.
vi.mock('@/lib/doc-register/storage', async () => {
  const actual = await vi.importActual<typeof import('@/lib/doc-register/storage')>(
    '@/lib/doc-register/storage',
  );
  return {
    ...actual,
    computeSha256: vi.fn().mockResolvedValue('f'.repeat(64)),
  };
});

const mockDb = { prepare: vi.fn() };
const mockR2 = { put: vi.fn() };

function authSuccess(userId: string) {
  return {
    success: true,
    context: {
      authMethod: 'session' as const,
      userId,
      email: `${userId}@ebatt.ai`,
      tenantId: 'ebatt',
      role: 'user' as const,
      rateLimitTier: 'free' as const,
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function buildSaveRequest(projectId: string): NextRequest {
  const form = new FormData();
  const pdfBlob = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], {
    type: 'application/pdf',
  });
  form.append('pdfBlob', pdfBlob, 'test.pdf');
  form.append('projectId', projectId);
  form.append('docType', 'IEEE485');
  form.append('status', 'S0');
  form.append('sha256', 'f'.repeat(64));
  // NextRequest constructor accepts body/headers via Request; we create a Request
  // and cast to NextRequest because next/server supports this pattern.
  const req = new Request('https://ebatt.ai/api/v1/doc-register/save', {
    method: 'POST',
    body: form,
  });
  return req as unknown as NextRequest;
}

beforeEach(() => {
  _resetRollingWindow();
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] = { env: { DB: mockDb, PROJECT_DOCS: mockR2 } };
  mockVerifyOwnership.mockResolvedValue(true);
  mockSaveGenerated.mockResolvedValue({
    docRegisterId: 'dr-001',
    docVersionId: 'dv-001',
    docNumber: 'PRJ-ABCDEF-IEEE485-001',
    revisionLetter: 'A',
    sha256: 'f'.repeat(64),
    createdAt: '2026-04-22T00:00:00Z',
  });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ];
  vi.clearAllMocks();
});

describe('POST /api/v1/doc-register/save — velocity cap (EBATT-216 Sprint 6)', () => {
  it('case 1: 20 saves from same user within 60s all return 201', async () => {
    mockAuth.mockImplementation(async () => authSuccess('userA'));
    const { POST } = await import('@/app/api/v1/doc-register/save/route');

    for (let i = 0; i < 20; i++) {
      const res = await POST(buildSaveRequest('proj-001'));
      expect(res.status).toBe(201);
    }
    expect(mockSaveGenerated).toHaveBeenCalledTimes(20);
  });

  it('case 2: 21st save returns 429 with Retry-After >= 1', async () => {
    mockAuth.mockImplementation(async () => authSuccess('userA'));
    const { POST } = await import('@/app/api/v1/doc-register/save/route');

    for (let i = 0; i < 20; i++) {
      const res = await POST(buildSaveRequest('proj-001'));
      expect(res.status).toBe(201);
    }
    const res21 = await POST(buildSaveRequest('proj-001'));
    expect(res21.status).toBe(429);
    const retryAfter = parseInt(res21.headers.get('Retry-After') ?? '0', 10);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    const body = (await res21.json()) as {
      success: boolean;
      error: { type: string; message: string };
    };
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('rate_limit_exceeded');
    // Orchestrator was NOT called for the denied request.
    expect(mockSaveGenerated).toHaveBeenCalledTimes(20);
  });

  it('case 3: two distinct users each get independent 20-save quotas', async () => {
    const { POST } = await import('@/app/api/v1/doc-register/save/route');

    // userA burns quota
    mockAuth.mockImplementation(async () => authSuccess('userA'));
    for (let i = 0; i < 20; i++) {
      const res = await POST(buildSaveRequest('proj-001'));
      expect(res.status).toBe(201);
    }
    const userA21 = await POST(buildSaveRequest('proj-001'));
    expect(userA21.status).toBe(429);

    // userB is still unrestricted
    mockAuth.mockImplementation(async () => authSuccess('userB'));
    const userBFirst = await POST(buildSaveRequest('proj-001'));
    expect(userBFirst.status).toBe(201);
  });
});
