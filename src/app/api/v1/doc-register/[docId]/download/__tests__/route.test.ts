/**
 * EBATT-322 Sprint 1 — GET /api/v1/doc-register/[docId]/download route tests (§5).
 *
 * The route streams a doc's current-version PDF from PROJECT_DOCS, owner +
 * tenant + project scoped, with `inline` disposition. The mocking idiom is
 * copied from projects/[id]/drawings/__tests__/route.test.ts: mock
 * authenticateRequest, set the `__cloudflare-context__` symbol with a D1 + R2
 * stub, clean up in afterEach.
 *
 * The one non-obvious bit (R2 in the plan): the happy path issues TWO D1
 * `.prepare().bind().first()` calls returning DIFFERENT shapes — ownership
 * ({id}) then the version JOIN ({r2_key, filename, file_type}). The D1 stub
 * therefore branches on SQL content (project_contexts vs doc_versions), which is
 * order-independent; a single fixed first() mock would silently mis-test case 7.
 *
 * Cases (§5 Sprint 1):
 *  1. Missing DB/PROJECT_DOCS binding → 503.
 *  2. Unauthenticated → 401.
 *  3. Missing projectId query param → 400.
 *  4. Project not owned by session user → 403.
 *  5. docId not in project/tenant → 404.
 *  6. r2.get miss (dangling r2_key) → 404 + r2_miss warn.
 *  7. Happy path → 200, Content-Type application/pdf, Content-Disposition inline,
 *     body is the stubbed R2 stream.
 *  8. An org `team` actor passes the read gate and binds the org scope
 *     (EBATT-673 Sprint 4).
 *  9. An actor-less auth context keeps the creator rule and its three binds.
 * 10. The gate SQL carries `pc.tenant_id = ?` (A11 narrowing pinned).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_ID = 'pc-001';
const DOC_ID = 'dr-FLOOR';
const R2_KEY = 'projects/pc-001/dr-FLOOR/rev-A.pdf';

const DEFAULT_VERSION = { r2_key: R2_KEY, filename: 'floor.pdf', file_type: 'application/pdf' };
const R2_BODY = '%PDF-1.4 stubbed-bytes';

function authAs(userId = USER_ID, tenantId = TENANT_X, actor?: unknown) {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId,
      email: `${userId}@ex.com`,
      tenantId,
      role: 'user',
      rateLimitTier: 'free',
      ...(actor ? { actor } : {}),
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

const TEAM_ACTOR = {
  org: { id: 'org_kereru', slug: 'kereru', kind: 'business', name: 'Kereru Power' },
  membershipRole: 'member',
  projectAccess: 'team',
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

interface Prepared {
  sql: string;
  args: unknown[];
}

/** D1 stub — branches on SQL so ownership (project_contexts) and the version
 *  JOIN (doc_versions) return their two DIFFERENT row shapes. Order-independent.
 *  `prepared` records every (sql, bind args) pair for bind-order assertions. */
function mkDb(opts: { owns?: unknown; version?: unknown } = {}, prepared: Prepared[] = []) {
  const owns = 'owns' in opts ? opts.owns : { id: PROJECT_ID };
  const version = 'version' in opts ? opts.version : DEFAULT_VERSION;
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        prepared.push({ sql, args });
        return {
          first: vi.fn(async () => {
            if (sql.includes('project_contexts')) return owns;
            if (sql.includes('doc_versions')) return version;
            return null;
          }),
        };
      },
    })),
  };
}

let mockGet: ReturnType<typeof vi.fn>;

function setEnv(env: unknown) {
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = env;
}

function mkReq(opts: { projectId?: string | null } = {}) {
  const projectId = 'projectId' in opts ? opts.projectId : PROJECT_ID;
  const qs = projectId != null ? `?projectId=${encodeURIComponent(projectId)}` : '';
  return new NextRequest(`http://localhost/api/v1/doc-register/${DOC_ID}/download${qs}`, {
    method: 'GET',
  });
}

async function callDownload(req: NextRequest, docId = DOC_ID) {
  const { GET } = await import('@/app/api/v1/doc-register/[docId]/download/route');
  return GET(req, { params: Promise.resolve({ docId }) });
}

beforeEach(() => {
  mockAuth.mockResolvedValue(authAs());
  mockGet = vi.fn(async () => ({ body: R2_BODY }));
  setEnv({ env: { DB: mkDb(), PROJECT_DOCS: { get: mockGet } } });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('GET /api/v1/doc-register/[docId]/download', () => {
  it('case 1 — missing DB/PROJECT_DOCS binding returns 503', async () => {
    setEnv({ env: {} });
    const res = await callDownload(mkReq());
    expect(res.status).toBe(503);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('case 2 — unauthenticated returns 401 with no R2 read', async () => {
    mockAuth.mockResolvedValue({ success: false, error: 'unauthorized', status: 401 });
    const res = await callDownload(mkReq());
    expect(res.status).toBe(401);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('case 3 — missing projectId query param returns 400', async () => {
    const res = await callDownload(mkReq({ projectId: null }));
    expect(res.status).toBe(400);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('case 4 — project not owned by session user returns 403', async () => {
    setEnv({ env: { DB: mkDb({ owns: null }), PROJECT_DOCS: { get: mockGet } } });
    const res = await callDownload(mkReq());
    expect(res.status).toBe(403);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('case 5 — docId not in project/tenant returns 404', async () => {
    setEnv({ env: { DB: mkDb({ version: null }), PROJECT_DOCS: { get: mockGet } } });
    const res = await callDownload(mkReq());
    expect(res.status).toBe(404);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('case 6 — r2.get miss returns 404 and logs the r2_miss warn', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGet.mockResolvedValue(null);
    const res = await callDownload(mkReq());
    expect(res.status).toBe(404);
    expect(mockGet).toHaveBeenCalledWith(R2_KEY);
    expect(warnSpy).toHaveBeenCalledWith('[doc-download] r2_miss', { docId: DOC_ID, r2Key: R2_KEY });
  });

  it('case 7 — happy path returns 200 inline PDF streamed from R2', async () => {
    const res = await callDownload(mkReq());
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toBe('inline; filename="floor.pdf"');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=900');
    expect(mockGet).toHaveBeenCalledWith(R2_KEY);
    expect(await res.text()).toBe(R2_BODY);
  });

  it('case 8 — an org team actor passes the read gate and binds the org scope', async () => {
    const prepared: Prepared[] = [];
    mockAuth.mockResolvedValue(authAs(USER_ID, TENANT_X, TEAM_ACTOR));
    setEnv({ env: { DB: mkDb({}, prepared), PROJECT_DOCS: { get: mockGet } } });

    const res = await callDownload(mkReq());

    expect(res.status).toBe(200);
    expect(mockGet).toHaveBeenCalledWith(R2_KEY);
    const gate = prepared.find((p) => p.sql.includes('project_contexts'));
    expect(gate).toBeDefined();
    expect(gate?.args).toEqual([PROJECT_ID, TENANT_X, 'org_kereru', USER_ID, USER_ID]);
    // The route proceeded past the gate to the version lookup.
    expect(prepared.some((p) => p.sql.includes('doc_versions'))).toBe(true);
  });

  it('case 9 — an actor-less context keeps the creator rule bind order', async () => {
    const prepared: Prepared[] = [];
    setEnv({ env: { DB: mkDb({}, prepared), PROJECT_DOCS: { get: mockGet } } });

    const res = await callDownload(mkReq());

    expect(res.status).toBe(200);
    const gate = prepared.find((p) => p.sql.includes('project_contexts'));
    expect(gate?.args).toEqual([PROJECT_ID, TENANT_X, USER_ID]);
  });

  it('case 10 — the gate SQL pins the tenant predicate (A11 narrowing)', async () => {
    const prepared: Prepared[] = [];
    setEnv({ env: { DB: mkDb({}, prepared), PROJECT_DOCS: { get: mockGet } } });

    await callDownload(mkReq());

    const gate = prepared.find((p) => p.sql.includes('project_contexts'));
    expect(gate?.sql).toContain('pc.tenant_id = ?');
    expect(gate?.sql).toContain('(pc.user_id = ?)');
  });
});
