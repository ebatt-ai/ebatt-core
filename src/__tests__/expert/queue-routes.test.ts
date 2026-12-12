/**
 * Route handler tests for the consultant queue endpoints (EBATT-225 Sprint 3).
 *
 * Cases:
 *   1. GET happy path: 2 pending + 1 own in-progress + 1 other-expert in-progress.
 *   2. requireExpert blocks role='user' on GET.
 *   3. GET cross-tenant isolation.
 *   4. POST claim happy path.
 *   5. POST claim already-claimed-by-another → 409.
 *   6. POST claim idempotent for self → 200.
 *   7. POST reply happy path (EBATT-269): multipart upload, persist-first;
 *      doc S0→S3, thread + message rows, expert_requests answered, dispatch invoked.
 *   8. POST reply orphan-row regression: saveGeneratedDocument throws →
 *      error response AND no thread/message INSERT prepared (persist-first).
 *   9. POST reply SHA-256 mismatch → 400, no persist, no writes.
 *  10. POST reply missing pdfBlob → 400.
 *  11. POST reply concurrent-reply race: losing flip (meta.changes===0) does
 *      not re-dispatch Resend.
 *  12. POST reply 404-no-leak: wrong expert / tenant / status → single 404.
 *
 * EBATT-287 (widened gate: expert OR super_admin allowlist, admin DENIED):
 *  13. GET as super_admin → 200 (owner admitted; in-progress query binds owner id).
 *  14. GET as admin → 403 expert_role_required (admin denied; no query prepared).
 *  15. POST claim as super_admin → 200, expert_user_id bound to owner id.
 *  16. POST claim as admin → 403, no row read / no UPDATE prepared.
 *  17. POST reply as super_admin → 200 on an owner-claimed request (gate passes).
 *  18. POST reply as admin → 403, saveGeneratedDocument NOT called.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// --- Mocks: hoisted ---
const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock('@/lib/api/tenant', () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai',
  }),
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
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

const TENANT_X = 'tenant-x';
const TENANT_Y = 'tenant-y';
const EXPERT_ID = 'expert-A';
const OTHER_EXPERT = 'expert-B';
const USER_ID = 'user-u1';
const OWNER_ID = 'owner-1'; // EBATT-287: a super_admin (platform owner) userId
const ADMIN_ID = 'admin-1'; // EBATT-287: an admin — must stay DENIED (allowlist)
const REQ_PENDING_1 = 'req-p1';
const REQ_PENDING_2 = 'req-p2';
const REQ_OWN_INPROG = 'req-own';
const REQ_OTHER_INPROG = 'req-other';
const PROJECT_CTX = 'pc-001';
const DOC_PLACEHOLDER = 'doc-placeholder-1';
const DOC_VERSION = 'docv-1';

// --- D1 mock harness: dispatches by SQL substring + bind args. ---
type RunResult = { success: true; meta: { changes: number } };
type FirstResolver = (sql: string, args: readonly unknown[]) => unknown;
type AllResolver = (sql: string, args: readonly unknown[]) => { results: unknown[] };
type RunResolver = (sql: string, args: readonly unknown[]) => RunResult;

let firstResolver: FirstResolver = () => null;
let allResolver: AllResolver = () => ({ results: [] });
let runResolver: RunResolver = () => ({ success: true, meta: { changes: 1 } });
let prepareCalls: Array<{ sql: string; binds: readonly unknown[] }> = [];

function mkDb() {
  return {
    prepare: vi.fn((sql: string) => {
      const stmt = {
        bind: (...args: unknown[]) => {
          prepareCalls.push({ sql, binds: args });
          return {
            first: vi.fn(async () => firstResolver(sql, args)),
            all: vi.fn(async () => allResolver(sql, args)),
            run: vi.fn(async () => runResolver(sql, args)),
          };
        },
      };
      return stmt;
    }),
    batch: vi.fn().mockResolvedValue([]),
  };
}

function authAs(
  role: 'expert' | 'user' | 'admin' | 'super_admin' | 'recipient',
  userId = EXPERT_ID,
  tenantId = TENANT_X,
) {
  return {
    success: true,
    context: {
      authMethod: 'session', userId, email: `${userId}@ex.com`,
      tenantId, role, rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function buildRow(overrides: Partial<Record<string, unknown>>) {
  return {
    id: 'r', tenant_id: TENANT_X, user_id: USER_ID,
    project_context_id: PROJECT_CTX, thread_id: null, doc_register_id: DOC_PLACEHOLDER,
    status: 'pending', question_body: 'Q'.repeat(80), include_chat_transcript: 0,
    credits_charged: 5, expert_user_id: null,
    submitted_at: 1700000000, claimed_at: null, answered_at: null, cancelled_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  prepareCalls = [];
  const db = mkDb();
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: db, PROJECT_DOCS: { put: vi.fn(), delete: vi.fn() }, RESEND_API_KEY: 'rk_test' },
  };
  // default
  firstResolver = () => null;
  allResolver = () => ({ results: [] });
  runResolver = () => ({ success: true, meta: { changes: 1 } });
  global.fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }),
  );
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

describe('GET /api/v1/expert-queue', () => {
  it('case 1 — happy path returns 2 pending + 1 own in-progress, excludes other-expert in-progress', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    allResolver = (sql) => {
      if (sql.includes("status = 'pending'")) {
        return {
          results: [
            { ...buildRow({ id: REQ_PENDING_1, submitted_at: 1700000000 }), project_name: 'Alpha', project_code: 'PRJ-A', project_stage: 9 },
            { ...buildRow({ id: REQ_PENDING_2, submitted_at: 1700001000 }), project_name: 'Beta', project_code: 'PRJ-B', project_stage: 5 },
          ],
        };
      }
      if (sql.includes("status = 'in-progress'")) {
        return {
          results: [
            { ...buildRow({ id: REQ_OWN_INPROG, status: 'in-progress', expert_user_id: EXPERT_ID, claimed_at: 1700002000 }), project_name: 'Gamma', project_code: 'PRJ-G', project_stage: 7 },
          ],
        };
      }
      return { results: [] };
    };
    const { GET } = await import('@/app/api/v1/expert-queue/route');
    const res = await GET(new NextRequest('http://localhost/api/v1/expert-queue'));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.pending).toHaveLength(2);
    expect(data.result.pending[0].request.id).toBe(REQ_PENDING_1);
    expect(data.result.inProgressByMe).toHaveLength(1);
    expect(data.result.inProgressByMe[0].request.id).toBe(REQ_OWN_INPROG);
    // Confirm pending SQL is filtered by status='pending' (excludes other-expert in-progress).
    const pendingSql = prepareCalls.find((c) => c.sql.includes("status = 'pending'"));
    expect(pendingSql).toBeDefined();
  });

  it("case 2 — requireExpert blocks role='user' with 403 expert_role_required", async () => {
    mockAuth.mockResolvedValue(authAs('user', 'user-x'));
    const { GET } = await import('@/app/api/v1/expert-queue/route');
    const res = await GET(new NextRequest('http://localhost/api/v1/expert-queue'));
    const data = await res.json();
    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
    expect(data.error.message).toBe('expert_role_required');
  });

  it('case 3 — cross-tenant isolation: tenant_id always bound to caller tenant', async () => {
    mockAuth.mockResolvedValue(authAs('expert', EXPERT_ID, TENANT_X));
    allResolver = () => ({ results: [] }); // no tenant-Y rows visible
    const { GET } = await import('@/app/api/v1/expert-queue/route');
    const res = await GET(new NextRequest('http://localhost/api/v1/expert-queue'));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.pending).toHaveLength(0);
    // Every prepare() call binds tenant_id=TENANT_X (never TENANT_Y).
    const pendingCall = prepareCalls.find((c) => c.sql.includes("status = 'pending'"));
    expect(pendingCall?.binds).toEqual([TENANT_X]);
    expect(prepareCalls.every((c) => !c.binds.includes(TENANT_Y))).toBe(true);
  });

  // EBATT-287: widened gate — super_admin ALLOWED, admin DENIED (allowlist, not
  // a hierarchy minimum; admin outranks expert in ROLE_HIERARCHY but is excluded).
  it('case 13 — GET as super_admin → 200 (owner admitted)', async () => {
    mockAuth.mockResolvedValue(authAs('super_admin', OWNER_ID));
    allResolver = (sql) => {
      if (sql.includes("status = 'pending'")) {
        return {
          results: [
            { ...buildRow({ id: REQ_PENDING_1, submitted_at: 1700000000 }), project_name: 'Alpha', project_code: 'PRJ-A', project_stage: 9 },
          ],
        };
      }
      return { results: [] };
    };
    const { GET } = await import('@/app/api/v1/expert-queue/route');
    const res = await GET(new NextRequest('http://localhost/api/v1/expert-queue'));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.pending).toHaveLength(1);
    // in-progress query binds the owner's userId (not an expert's).
    const inProgressCall = prepareCalls.find((c) => c.sql.includes("status = 'in-progress'"));
    expect(inProgressCall?.binds).toEqual([TENANT_X, OWNER_ID]);
  });

  it('case 14 — GET as admin → 403 expert_role_required (admin denied despite outranking expert)', async () => {
    mockAuth.mockResolvedValue(authAs('admin', ADMIN_ID));
    const { GET } = await import('@/app/api/v1/expert-queue/route');
    const res = await GET(new NextRequest('http://localhost/api/v1/expert-queue'));
    const data = await res.json();
    expect(res.status).toBe(403);
    expect(data.success).toBe(false);
    expect(data.error.message).toBe('expert_role_required');
    // Gate fired before any query was prepared.
    expect(prepareCalls).toHaveLength(0);
  });
});

describe('POST /api/v1/expert-queue/[id]/claim', () => {
  it('case 4 — happy path: pending row flips to in-progress with claimed_at + expert_user_id', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    let claimed = false;
    firstResolver = (sql) => {
      if (sql.includes('SELECT * FROM expert_requests')) {
        return claimed
          ? buildRow({ id: REQ_PENDING_1, status: 'in-progress', expert_user_id: EXPERT_ID, claimed_at: 1700009999 })
          : buildRow({ id: REQ_PENDING_1, status: 'pending' });
      }
      return null;
    };
    runResolver = (sql) => {
      if (sql.includes('UPDATE expert_requests') && sql.includes("status = 'in-progress'")) {
        claimed = true;
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 1 } };
    };
    const { POST } = await import('@/app/api/v1/expert-queue/[id]/claim/route');
    const res = await POST(
      new NextRequest('http://localhost/api/v1/expert-queue/req-p1/claim', { method: 'POST' }),
      { params: Promise.resolve({ id: REQ_PENDING_1 }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.request.status).toBe('in-progress');
    expect(data.result.request.expert_user_id).toBe(EXPERT_ID);
    // Ensure UPDATE bound (expert_user_id, id, tenant_id).
    const updateCall = prepareCalls.find((c) => c.sql.includes("status = 'in-progress'"));
    expect(updateCall?.binds).toEqual([EXPERT_ID, REQ_PENDING_1, TENANT_X]);
  });

  it('case 5 — already-claimed-by-another returns 409 expert_request_already_claimed_by_another', async () => {
    mockAuth.mockResolvedValue(authAs('expert', EXPERT_ID));
    firstResolver = () =>
      buildRow({ id: REQ_OTHER_INPROG, status: 'in-progress', expert_user_id: OTHER_EXPERT, claimed_at: 1700005000 });
    const { POST } = await import('@/app/api/v1/expert-queue/[id]/claim/route');
    const res = await POST(
      new NextRequest('http://localhost/api/v1/expert-queue/req-other/claim', { method: 'POST' }),
      { params: Promise.resolve({ id: REQ_OTHER_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.error.message).toBe('expert_request_already_claimed_by_another');
    // Importantly: no UPDATE was issued (status was already in-progress for someone else).
    expect(prepareCalls.some((c) => c.sql.includes("status = 'in-progress'") && c.sql.includes('UPDATE'))).toBe(false);
  });

  it('case 6 — idempotent for same consultant: returns 200 + current row, no UPDATE', async () => {
    mockAuth.mockResolvedValue(authAs('expert', EXPERT_ID));
    firstResolver = () =>
      buildRow({ id: REQ_OWN_INPROG, status: 'in-progress', expert_user_id: EXPERT_ID, claimed_at: 1700004000 });
    const { POST } = await import('@/app/api/v1/expert-queue/[id]/claim/route');
    const res = await POST(
      new NextRequest('http://localhost/api/v1/expert-queue/req-own/claim', { method: 'POST' }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.request.expert_user_id).toBe(EXPERT_ID);
    expect(data.result.request.claimed_at).toBe(1700004000);
    expect(prepareCalls.some((c) => c.sql.includes('UPDATE expert_requests'))).toBe(false);
  });

  // EBATT-287: super_admin can claim — the UPDATE binds the owner's userId to
  // expert_user_id (FK to users(id) holds for a super_admin id).
  it('case 15 — claim as super_admin → 200, expert_user_id bound to owner id', async () => {
    mockAuth.mockResolvedValue(authAs('super_admin', OWNER_ID));
    let claimed = false;
    firstResolver = (sql) => {
      if (sql.includes('SELECT * FROM expert_requests')) {
        return claimed
          ? buildRow({ id: REQ_PENDING_1, status: 'in-progress', expert_user_id: OWNER_ID, claimed_at: 1700009999 })
          : buildRow({ id: REQ_PENDING_1, status: 'pending' });
      }
      return null;
    };
    runResolver = (sql) => {
      if (sql.includes('UPDATE expert_requests') && sql.includes("status = 'in-progress'")) {
        claimed = true;
      }
      return { success: true, meta: { changes: 1 } };
    };
    const { POST } = await import('@/app/api/v1/expert-queue/[id]/claim/route');
    const res = await POST(
      new NextRequest('http://localhost/api/v1/expert-queue/req-p1/claim', { method: 'POST' }),
      { params: Promise.resolve({ id: REQ_PENDING_1 }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.request.status).toBe('in-progress');
    expect(data.result.request.expert_user_id).toBe(OWNER_ID);
    const updateCall = prepareCalls.find((c) => c.sql.includes("status = 'in-progress'"));
    expect(updateCall?.binds).toEqual([OWNER_ID, REQ_PENDING_1, TENANT_X]);
  });

  it('case 16 — claim as admin → 403 expert_role_required, no UPDATE prepared', async () => {
    mockAuth.mockResolvedValue(authAs('admin', ADMIN_ID));
    firstResolver = () => buildRow({ id: REQ_PENDING_1, status: 'pending' });
    const { POST } = await import('@/app/api/v1/expert-queue/[id]/claim/route');
    const res = await POST(
      new NextRequest('http://localhost/api/v1/expert-queue/req-p1/claim', { method: 'POST' }),
      { params: Promise.resolve({ id: REQ_PENDING_1 }) },
    );
    const data = await res.json();
    expect(res.status).toBe(403);
    expect(data.error.message).toBe('expert_role_required');
    // Gate fired before the row was read or any UPDATE prepared.
    expect(prepareCalls).toHaveLength(0);
  });
});

describe('POST /api/v1/expert-queue/[id]/reply', () => {
  // EBATT-269: the consultant renders the PDF in the browser and uploads it as
  // multipart/form-data; the route re-computes the SHA-256 over the uploaded
  // bytes and persists FIRST. These helpers build that upload and a matching SHA.
  const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4

  async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const buf = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function buildReplyRequest(opts: {
    replyText?: string;
    sha256?: string;
    pdf?: Uint8Array | null;
  }): NextRequest {
    const fd = new FormData();
    if (opts.replyText !== undefined) fd.append('replyText', opts.replyText);
    if (opts.sha256 !== undefined) fd.append('sha256', opts.sha256);
    if (opts.pdf) {
      fd.append('pdfBlob', new File([opts.pdf as BlobPart], 'expert-advice.pdf', { type: 'application/pdf' }));
    }
    return new NextRequest('http://localhost/api/v1/expert-queue/req-own/reply', {
      method: 'POST',
      body: fd,
    });
  }

  function setReplyRows(rowOverrides: Partial<Record<string, unknown>> = {}) {
    firstResolver = (sql) => {
      if (sql.includes('FROM expert_requests') && sql.includes("status = 'in-progress'")) {
        return buildRow({
          id: REQ_OWN_INPROG, status: 'in-progress', expert_user_id: EXPERT_ID,
          claimed_at: 1700001000, doc_register_id: DOC_PLACEHOLDER, ...rowOverrides,
        });
      }
      if (sql.includes('FROM users') && sql.includes('SELECT id, email')) {
        return { id: USER_ID, email: 'requester@ex.com' };
      }
      if (sql.includes('FROM project_contexts')) {
        // Serves BOTH the route's name-lookup SELECT and applyStageProgress's
        // `SELECT stage, stage_statuses_json …` pre-read (EBATT-327 S3b) — the
        // latter needs stage_statuses_json to parse the stored map.
        return {
          id: PROJECT_CTX, name: 'Telecom-Hub-12', project_code: 'PRJ-T12',
          stage: 9, stage_statuses_json: '{}',
        };
      }
      return null;
    };
  }

  const okSave = {
    docRegisterId: DOC_PLACEHOLDER, docVersionId: DOC_VERSION, revisionLetter: 'A',
    docNumber: 'PRJ-T12-EXPERT_ADVICE-001', sha256: 'a'.repeat(64),
    createdAt: '2026-06-16T00:00:00.000Z',
  };

  it('case 7 — happy path (multipart, persist-first): doc S0→S3, thread+message inserted, status→answered, dispatch invoked', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    runResolver = () => ({ success: true, meta: { changes: 1 } });
    mockSaveGenerated.mockResolvedValue(okSave);
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.docRegisterId).toBe(DOC_PLACEHOLDER);
    expect(data.result.docVersionId).toBe(DOC_VERSION);
    expect(data.result.notifiedUser).toBe(true);

    // (a) saveGeneratedDocument called once with the privileged params + uploaded bytes.
    expect(mockSaveGenerated).toHaveBeenCalledOnce();
    const saveArgs = mockSaveGenerated.mock.calls[0][0];
    expect(saveArgs.isProUpgrade).toBe(true);
    expect(saveArgs.parentDocRegisterId).toBe(DOC_PLACEHOLDER);
    expect(saveArgs.status).toBe('S3');
    expect(saveArgs.docType).toBe('EXPERT_ADVICE');
    expect(saveArgs.userId).toBe(USER_ID); // requester — NOT the consultant caller
    expect(saveArgs.clientSha).toBe(sha);
    expect(saveArgs.pdfBytes.byteLength).toBe(PDF_BYTES.byteLength);

    // (b) thread + message inserted.
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO threads'))).toBe(true);
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO messages'))).toBe(true);

    // (c) expert_requests flipped to answered.
    expect(prepareCalls.some((c) => c.sql.includes("status = 'answered'"))).toBe(true);

    // (d) dispatchExpertReplyNotification → POST resend with requester email.
    expect(global.fetch).toHaveBeenCalled();
    const fetchCall = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(fetchCall[0]).toBe('https://api.resend.com/emails');
    const fetchBody = JSON.parse(fetchCall[1].body);
    expect(fetchBody.to).toBe('requester@ex.com');

    // (e) EBATT-327 S3b: the winning flip stamps stage 6 (Risk) 'complete' on
    // the OWNER's project — applyStageProgress is user-scoped to row.user_id
    // (the requester), NOT the consultant caller (§5 S3b scoping requirement).
    const stageEmit = prepareCalls.find(
      (c) => c.sql.includes('UPDATE project_contexts SET') && c.sql.includes('stage = MAX(stage, ?)'),
    );
    expect(stageEmit).toBeDefined();
    expect(stageEmit?.binds).toContain(PROJECT_CTX); // id = row.project_context_id
    expect(stageEmit?.binds).toContain(USER_ID); // user_id = row.user_id (owner)
    expect(stageEmit?.binds).not.toContain(EXPERT_ID); // never scoped to the consultant
  });

  it('case 7b (EBATT-495 T6) — the requester lookup projects no bare `name` column', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    runResolver = () => ({ success: true, meta: { changes: 1 } });
    mockSaveGenerated.mockResolvedValue(okSave);
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );

    // Scoped to the `users` statement: the route ALSO selects a legitimate bare
    // `name` from project_contexts, which is a real column and must stay.
    const usersCall = prepareCalls.find((c) => c.sql.includes('FROM users'));
    expect(usersCall).toBeDefined();
    // Word-boundary, not .includes('name'): `first_name`/`last_name` contain
    // `name` as a substring, so a naive check passes vacuously. `_` is a word
    // character, so \bname\b matches the old `SELECT id, email, name` and not
    // a qualified column. `users` has no `name` column (#962, migrations/0038a).
    expect(/\bname\b/.test(usersCall!.sql)).toBe(false);
  });

  it('case 8 — orphan-row regression: saveGeneratedDocument throws → error response AND no thread/message INSERT prepared', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    mockSaveGenerated.mockRejectedValue(new Error('persist boom'));
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    expect(res.status).toBe(500);
    expect(mockSaveGenerated).toHaveBeenCalledOnce();
    // Persist-first: the conversation rows are NEVER written when the save fails.
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO threads'))).toBe(false);
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO messages'))).toBe(false);
    expect(prepareCalls.some((c) => c.sql.includes("status = 'answered'"))).toBe(false);
  });

  it('case 9 — SHA-256 mismatch → 400, no persist, no writes', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    mockSaveGenerated.mockResolvedValue(okSave);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      // Well-formed but WRONG sha (does not match PDF_BYTES).
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: 'b'.repeat(64), pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.message).toBe('SHA-256 integrity check failed');
    expect(mockSaveGenerated).not.toHaveBeenCalled();
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO threads'))).toBe(false);
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO messages'))).toBe(false);
  });

  it('case 10 — missing pdfBlob → 400', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    mockSaveGenerated.mockResolvedValue(okSave);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: 'a'.repeat(64), pdf: null }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.error.message).toBe('Missing pdfBlob field');
    expect(mockSaveGenerated).not.toHaveBeenCalled();
  });

  it('case 11 — concurrent-reply race: losing flip (meta.changes===0) does not re-dispatch Resend', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    setReplyRows();
    mockSaveGenerated.mockResolvedValue(okSave);
    // The answered flip loses the race; every other write succeeds.
    runResolver = (sql) =>
      sql.includes("status = 'answered'")
        ? { success: true, meta: { changes: 0 } }
        : { success: true, meta: { changes: 1 } };
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.notifiedUser).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
    // EBATT-327 S3b: the stage-6 'complete' emit is inside the winning-flip
    // guard, so a losing flip (changes===0) must NOT stamp the project either.
    expect(
      prepareCalls.some(
        (c) => c.sql.includes('UPDATE project_contexts SET') && c.sql.includes('stage = MAX(stage, ?)'),
      ),
    ).toBe(false);
  });

  it('case 12 — 404-no-leak: wrong expert / tenant / status collapse into a single 404', async () => {
    mockAuth.mockResolvedValue(authAs('expert'));
    firstResolver = () => null; // row not claimable by this caller
    mockSaveGenerated.mockResolvedValue(okSave);
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(404);
    expect(data.error.message).toBe('expert_request_not_claimable');
    expect(mockSaveGenerated).not.toHaveBeenCalled();
  });

  // EBATT-287: super_admin passes the gate and the full reply happy-path runs on
  // a request the owner claimed (the SELECT scopes by expert_user_id = ownerId).
  it('case 17 — reply as super_admin → 200 (owner-claimed request), gate passes', async () => {
    mockAuth.mockResolvedValue(authAs('super_admin', OWNER_ID));
    setReplyRows({ expert_user_id: OWNER_ID });
    runResolver = () => ({ success: true, meta: { changes: 1 } });
    mockSaveGenerated.mockResolvedValue(okSave);
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mockSaveGenerated).toHaveBeenCalledOnce();
    expect(prepareCalls.some((c) => c.sql.includes("status = 'answered'"))).toBe(true);
  });

  it('case 18 — reply as admin → 403 expert_role_required, saveGeneratedDocument NOT called', async () => {
    mockAuth.mockResolvedValue(authAs('admin', ADMIN_ID));
    setReplyRows();
    mockSaveGenerated.mockResolvedValue(okSave);
    const sha = await sha256Hex(PDF_BYTES);

    const { POST } = await import('@/app/api/v1/expert-queue/[id]/reply/route');
    const res = await POST(
      buildReplyRequest({ replyText: 'A'.repeat(50), sha256: sha, pdf: PDF_BYTES }),
      { params: Promise.resolve({ id: REQ_OWN_INPROG }) },
    );
    const data = await res.json();
    expect(res.status).toBe(403);
    expect(data.error.message).toBe('expert_role_required');
    expect(mockSaveGenerated).not.toHaveBeenCalled();
    expect(prepareCalls.some((c) => c.sql.includes('INSERT INTO threads'))).toBe(false);
  });
});
