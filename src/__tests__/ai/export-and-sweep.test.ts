/**
 * EBATT-221 Sprint 5 / EBATT-268 Sprint 1 — export route + cron sweeper tests.
 *
 * The export route is now a *prepare* endpoint (EBATT-268): it returns the
 * assembled ChatTranscriptPDF render input and performs NO server-side render or
 * persist (renderToBuffer 500s on Workers — drawings-500 class, #321). The render
 * + upload move to the browser, so this test no longer mocks @react-pdf/renderer
 * or saveGeneratedDocument and asserts the prepared `input` shape instead.
 *
 * Covers (§5 / §8.1, plus the mandatory cross-user export 404 from the plan's
 * Test Requirements):
 *  1. export happy-path → 200 with result.input (thread/messages/project populated).
 *  1a. userName falls back to the email when first_name/last_name are null (EBATT-495 T2).
 *  1b. an absent users row yields 200 + the 'User' literal, never a 500 (EBATT-495 T3).
 *  1c. the users lookup projects no bare `name` column (EBATT-495 T4) — `users` has
 *      no such column and reading it 500'd both routes on any migrations-shaped D1 (#962).
 *  2. result.input.decisionsExtracted is an array (server-side extraction stays).
 *  3. no server render/save occurs (route returns input only).
 *  4. export 404 on a cross-user / cross-tenant thread (no input returned, no leak).
 *  4b. missing env (DB/PROJECT_DOCS) → 503.
 *  5. decisions JSON shape — parseDecisions yields a clean string[] (JSON + bullet fallback).
 *  6. sweep deletes only threads with deleted_at older than the 30-day window.
 *  7. sweep preserves active threads (selection is status='deleted'; no old rows → no DELETE).
 *  8. cross-tenant sweep isolation — DELETEs bind ONLY the selected ids.
 *
 * Export harness mirrors threads-archive-route.test.ts: hoisted auth mock +
 * SQL-substring-dispatched D1 mock on the cloudflare-context global. extractDecisions
 * is mocked so the test is deterministic and never calls a model.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { parseDecisions } from '@/lib/ai/chat-store';
import { sweepDeletedThreads } from '@/lib/cron/sweep-deleted-threads';

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockExtractDecisions = vi.fn(async (..._args: unknown[]) => ['Switched rear bank to lithium', 'Capped rack at 48V']);
vi.mock('@/lib/ai/chat-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/chat-store')>();
  return { ...actual, extractDecisions: (...args: unknown[]) => mockExtractDecisions(...args) };
});

const TENANT_X = 'tenant-x';
const USER_ID = 'user-u1';
const PROJECT_CTX = 'pc-001';
const THREAD_ID = 'th-1';

type FirstResolver = (sql: string, args: readonly unknown[]) => unknown;
type AllResolver = (sql: string, args: readonly unknown[]) => { results: unknown[] };

let firstResolver: FirstResolver = () => null;
let allResolver: AllResolver = () => ({ results: [] });
/** Captured prepared statements (EBATT-495 case 1c), mirroring queue-routes.test.ts. */
let prepareCalls: Array<{ sql: string; binds: readonly unknown[] }> = [];

function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        prepareCalls.push({ sql, binds: args });
        return {
          first: vi.fn(async () => firstResolver(sql, args)),
          all: vi.fn(async () => allResolver(sql, args)),
          run: vi.fn(async () => ({ success: true, meta: { changes: 1 } })),
        };
      },
    })),
  };
}

function authAs(userId = USER_ID, tenantId = TENANT_X) {
  return {
    success: true,
    context: { authMethod: 'session', userId, email: `${userId}@ex.com`, tenantId, role: 'user', rateLimitTier: 'free' },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

function threadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: THREAD_ID, tenant_id: TENANT_X, user_id: USER_ID, project_context_id: PROJECT_CTX,
    status: 'active', total_turns: 4, last_compacted_at: null, last_message_at: 1_700_000_500,
    created_at: 1_700_000_000, archived_at: null, deleted_at: null, ...overrides,
  };
}

function messageRow(turn: number, role: string, text: string) {
  return {
    id: `m-${turn}`, thread_id: THREAD_ID, turn_index: turn, role,
    content_json: JSON.stringify([{ type: 'text', text }]),
    tool_calls_json: null, tool_results_json: null, created_at: 1_700_000_000 + turn * 10,
  };
}

function wireHappyPath() {
  firstResolver = (sql) => {
    if (sql.includes('FROM ai_threads')) return threadRow();
    if (sql.includes('FROM project_contexts')) return { id: PROJECT_CTX, name: 'Data Center Alpha', project_code: 'DCA-01', stage: 9 };
    if (sql.includes('FROM users')) {
      return { email: 'u1@ex.com', first_name: 'Engineer', last_name: 'One' };
    }
    return null;
  };
  allResolver = (sql) => {
    if (sql.includes('FROM ai_messages')) {
      return { results: [messageRow(1, 'user', 'What chemistry?'), messageRow(2, 'assistant', 'Lithium.')] };
    }
    return { results: [] };
  };
}

beforeEach(() => {
  firstResolver = () => null;
  allResolver = () => ({ results: [] });
  prepareCalls = [];
  mockExtractDecisions.mockClear();
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mkDb(), PROJECT_DOCS: {}, ANTHROPIC_API_KEY: 'sk-test' },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
});

async function callExport(id = THREAD_ID) {
  const { POST } = await import('@/app/api/v1/ai/threads/[id]/export-pdf/route');
  return POST(
    new NextRequest(`http://localhost/api/v1/ai/threads/${id}/export-pdf`, { method: 'POST' }),
    { params: Promise.resolve({ id }) },
  );
}

describe('POST /api/v1/ai/threads/[id]/export-pdf (prepare endpoint)', () => {
  it('case 1 — happy path returns 200 with the assembled render input', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    const res = await callExport();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.input.thread.id).toBe(THREAD_ID);
    expect(Array.isArray(data.result.input.messages)).toBe(true);
    expect(data.result.input.messages.length).toBeGreaterThan(0);
    expect(data.result.input.project.code).toBe('DCA-01');
    expect(data.result.input.userName).toBe('Engineer One');
  });

  it('case 1a (EBATT-495 T2) — no first/last name falls back to the email', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    const inner = firstResolver;
    firstResolver = (sql, args) =>
      sql.includes('FROM users')
        ? { email: 'u1@ex.com', first_name: null, last_name: null }
        : inner(sql, args);

    const res = await callExport();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.input.userName).toBe('u1@ex.com');
  });

  it('case 1b (EBATT-495 T3) — an absent user row yields 200 with the literal fallback, not 500', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    const inner = firstResolver;
    firstResolver = (sql, args) => (sql.includes('FROM users') ? null : inner(sql, args));

    const res = await callExport();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.input.userName).toBe('User');
  });

  it('case 1c (EBATT-495 T4) — the user lookup projects no bare `name` column', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    await callExport();

    // Scoped to the `users` statement: the route ALSO selects a legitimate bare
    // `name` from project_contexts, which is a real column and must stay.
    const usersCall = prepareCalls.find((c) => c.sql.includes('FROM users'));
    expect(usersCall).toBeDefined();
    // Word-boundary, not .includes('name'): `first_name`/`last_name` contain
    // `name` as a substring, so a naive check passes vacuously. `_` is a word
    // character, so \bname\b matches the old `SELECT email, name` and not the
    // new projection. `users` has no `name` column (#962, migrations/0038a).
    expect(/\bname\b/.test(usersCall!.sql)).toBe(false);
  });

  it('case 2 — input.decisionsExtracted is an array (server-side extraction stays)', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    const res = await callExport();
    const data = await res.json();
    expect(Array.isArray(data.result.input.decisionsExtracted)).toBe(true);
    expect(mockExtractDecisions).toHaveBeenCalledOnce();
  });

  it('case 3 — returns input only; no server render/save fields in the response', async () => {
    mockAuth.mockResolvedValue(authAs());
    wireHappyPath();
    const res = await callExport();
    const data = await res.json();
    // The prepare endpoint must NOT persist: no docRegisterId / integrityHash leak.
    expect(data.result.docRegisterId).toBeUndefined();
    expect(data.result.integrityHash).toBeUndefined();
    expect(Object.keys(data.result)).toEqual(['input']);
  });

  it('case 4 — cross-user/cross-tenant thread returns 404 with no input (no leak)', async () => {
    mockAuth.mockResolvedValue(authAs('user-other'));
    firstResolver = () => null; // ai_threads scoped lookup misses
    const res = await callExport();
    const data = await res.json();
    expect(res.status).toBe(404);
    expect(data.success).toBe(false);
    expect(data.result?.input).toBeUndefined();
  });

  it('case 4b — missing env (DB/PROJECT_DOCS) returns 503', async () => {
    mockAuth.mockResolvedValue(authAs());
    (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
      env: { ANTHROPIC_API_KEY: 'sk-test' }, // no DB / PROJECT_DOCS
    };
    const res = await callExport();
    expect(res.status).toBe(503);
  });
});

describe('parseDecisions — decisions JSON shape', () => {
  it('case 5 — parses a JSON array and falls back to bullet lines', () => {
    expect(parseDecisions('["Switched to lithium", "Capped at 48V"]')).toEqual([
      'Switched to lithium',
      'Capped at 48V',
    ]);
    // Prose-wrapped JSON is still extracted.
    expect(parseDecisions('Here are the decisions:\n["A", "B"]')).toEqual(['A', 'B']);
    // Non-JSON bullet/numbered fallback.
    expect(parseDecisions('- First decision\n2. Second decision')).toEqual([
      'First decision',
      'Second decision',
    ]);
    // No decisions.
    expect(parseDecisions('[]')).toEqual([]);
  });
});

/* ─── Cron sweeper ─── */

type BatchCall = { sql: string; binds: readonly unknown[] };

function mkSweepDb(deletedIds: string[]) {
  const prepared: BatchCall[] = [];
  const batched: BatchCall[] = [];
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        const stmt = { sql, binds };
        prepared.push(stmt);
        return {
          ...stmt,
          all: vi.fn(async () => ({ results: deletedIds.map((id) => ({ id })) })),
          run: vi.fn(async () => ({ success: true, meta: { changes: 1 } })),
        };
      },
    })),
    batch: vi.fn(async (stmts: BatchCall[]) => {
      batched.push(...stmts);
      // Index-distinct change counts so a mis-indexed destructure inside
      // sweepDeletedThreads is caught rather than masked (EBATT-471 Sprint 3):
      // a uniform `changes: 1` lets sweptMessages silently report the feedback
      // count when a statement is prepended without widening the destructure.
      return stmts.map((_, i) => ({ success: true, meta: { changes: (i + 1) * 10 } }));
    }),
  };
  return { db, prepared, batched };
}

describe('sweepDeletedThreads', () => {
  const NOW = 1_700_000_000;
  const THIRTY_DAYS = 30 * 86400;

  it('case 6 — deletes selected (>30d-old) threads across all three ai_* tables', async () => {
    const { db, prepared, batched } = mkSweepDb(['th-old-1', 'th-old-2']);
    const result = await sweepDeletedThreads(db as never, { nowSeconds: NOW });

    expect(result.sweptThreads).toBe(2);
    expect(result.threadIds).toEqual(['th-old-1', 'th-old-2']);
    // Selection cutoff = now - 30d, filtering status='deleted'.
    const sel = prepared.find((c) => c.sql.includes('SELECT id FROM ai_threads'));
    expect(sel?.sql).toContain("status = 'deleted'");
    expect(sel?.binds[0]).toBe(NOW - THIRTY_DAYS);
    // All three tables purged.
    expect(batched.some((c) => c.sql.includes('DELETE FROM ai_messages'))).toBe(true);
    expect(batched.some((c) => c.sql.includes('DELETE FROM ai_thread_checkpoints'))).toBe(true);
    expect(batched.some((c) => c.sql.includes('DELETE FROM ai_threads'))).toBe(true);
  });

  it('case 7 — preserves active threads (no deleted rows → no DELETE batch)', async () => {
    const { db, batched } = mkSweepDb([]); // selection returns nothing eligible
    const result = await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    expect(result.sweptThreads).toBe(0);
    expect(db.batch).not.toHaveBeenCalled();
    expect(batched).toHaveLength(0);
  });

  it('case 8 — cross-tenant isolation: DELETEs bind only the selected ids', async () => {
    const { db, batched } = mkSweepDb(['th-old-1', 'th-old-2']);
    await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    // Every DELETE binds exactly the two selected ids — a thread NOT returned by
    // the retention selection (e.g. another tenant's recently-deleted thread) is
    // never in the bind list, so it cannot be touched.
    for (const c of batched) {
      expect(c.binds).toEqual(['th-old-1', 'th-old-2']);
      expect(c.binds).not.toContain('th-other-tenant');
    }
  });

  /* ── EBATT-471 Sprint 3 — ai_message_feedback retention-sweep repair ── */

  it('EBATT-471 case 1 — the batch includes DELETE FROM ai_message_feedback', async () => {
    const { db, batched } = mkSweepDb(['th-old-1', 'th-old-2']);
    await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    expect(batched.some((c) => c.sql.includes('DELETE FROM ai_message_feedback'))).toBe(true);
  });

  it('EBATT-471 case 2 — feedback is deleted BEFORE ai_messages (index comparison)', async () => {
    const { db, batched } = mkSweepDb(['th-old-1', 'th-old-2']);
    await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    const fbIndex = batched.findIndex((c) => c.sql.includes('DELETE FROM ai_message_feedback'));
    const msgIndex = batched.findIndex((c) => c.sql.includes('DELETE FROM ai_messages'));
    const threadIndex = batched.findIndex((c) => c.sql.includes('DELETE FROM ai_threads'));
    expect(fbIndex).toBeGreaterThanOrEqual(0);
    // ai_message_feedback is a child of BOTH ai_messages and ai_threads, so it
    // must precede both or the atomic batch can trip an FK violation.
    expect(fbIndex).toBeLessThan(msgIndex);
    expect(fbIndex).toBeLessThan(threadIndex);
  });

  it('EBATT-471 case 3 — the feedback DELETE binds the same thread ids as its siblings', async () => {
    const { db, batched } = mkSweepDb(['th-old-1', 'th-old-2']);
    await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    const fb = batched.find((c) => c.sql.includes('DELETE FROM ai_message_feedback'));
    expect(fb?.sql).toContain('WHERE thread_id IN (?,?)');
    expect(fb?.binds).toEqual(['th-old-1', 'th-old-2']);
  });

  it('EBATT-471 case 4 — swept counts read from distinct batch result indices', async () => {
    const { db } = mkSweepDb(['th-old-1', 'th-old-2']);
    const result = await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    // mkSweepDb returns (i + 1) * 10 changes per statement, so these three
    // values pin the destructure to indices 0, 1 and 2 respectively.
    expect(result.sweptFeedback).toBe(10);
    expect(result.sweptMessages).toBe(20);
    expect(result.sweptCheckpoints).toBe(30);
  });

  it('EBATT-471 case 5 — zero-threads early return reports sweptFeedback: 0', async () => {
    const { db } = mkSweepDb([]);
    const result = await sweepDeletedThreads(db as never, { nowSeconds: NOW });
    expect(result.sweptFeedback).toBe(0);
    expect(result).toEqual({
      sweptThreads: 0,
      sweptMessages: 0,
      sweptCheckpoints: 0,
      sweptFeedback: 0,
      threadIds: [],
    });
  });
});
