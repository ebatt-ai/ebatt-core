/**
 * EBATT-224 Sprint 3 — vendor-clarification settle tests (FR-quote-4).
 *
 * Verifies both the manual-settle helper (settleClarificationThread) and the
 * auto-settle cron (autoSettleStaleClarifications). Mocks saveGeneratedDocument
 * only; the transcript is rendered by the real pdf-lib renderer (#1373 R1).
 *
 * 8 cases:
 *   (a) manual settle creates doc + UPDATEs settled_at
 *   (b) cross-user 403 (project_contexts ownership missing)
 *   (c) idempotent — second settle returns already_settled, no double-save
 *   (d) cron settles 14d-stale threads
 *   (e) cron skips threads with recent activity
 *   (f) cron saves under the project owner and tenant; settled_by stays
 *       'system:cron' (#1373 A1)
 *   (g) two tenants, each thread under its own project's tenant and owner
 *   (h) unresolvable project → skipped and logged, never defaulted
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const saveMock = vi.fn();
vi.mock('@/lib/doc-register/save', () => ({
  saveGeneratedDocument: (...args: unknown[]) => saveMock(...args),
  SaveValidationError: class extends Error {},
}));

import { settleClarificationThread } from '@/lib/comms/thread-queries';
import {
  autoSettleStaleClarifications,
  SYSTEM_ACTOR,
} from '@/lib/cron/auto-settle-stale-clarifications';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

const TENANT_ID = 'ebatt';
const USER_ID = 'user-owner-1';
const OTHER_USER = 'user-other-99';
const PROJECT_ID = 'proj-clar-001';
const THREAD_ID = 'thread-clar-001';

interface ThreadFixture {
  id: string;
  project_id: string;
  thread_type: string;
  subject: string;
  created_at: number;
  created_by: string;
  settled_at: number | null;
  settled_by: string | null;
}

function makeThread(overrides: Partial<ThreadFixture> = {}): ThreadFixture {
  return {
    id: THREAD_ID,
    project_id: PROJECT_ID,
    thread_type: 'VENDOR_CLARIFICATION',
    subject: 'Cable spec question',
    created_at: 1709827200,
    created_by: USER_ID,
    settled_at: null,
    settled_by: null,
    ...overrides,
  };
}

interface QueryConfig {
  threads: Map<string, ThreadFixture>;
  /** project_id → user_id allowed */
  ownership: Map<string, string>;
  /** Rows the cron's stale SELECT returns (tenant/owner NULL on a LEFT JOIN miss). */
  staleRows: Array<{ id: string; project_id: string; tenant_id: string | null; owner_user_id: string | null }>;
  attachments: Array<{ id: string; message_id: string; version_id: string; attachment_role: string; filename: string | null }>;
  messages: Array<{ id: string; thread_id: string; project_id: string; direction: string; channel: string; from_party_id: string; body: string; sent_at: number; created_by: string; in_reply_to_message_id: string | null }>;
  /** SQL → handler so individual cases can override behaviour. */
  capture: { updates: Array<{ sql: string; binds: unknown[] }>; staleSql: string[] };
}

function createMockDb(cfg: QueryConfig): D1Database {
  const make = (sql: string) => {
    const lowered = sql.replace(/\s+/g, ' ').trim();
    const stmt: { bind: (...vals: unknown[]) => unknown; first: () => Promise<unknown>; all: () => Promise<unknown>; run: () => Promise<unknown> } = {
      bind: (..._vals: unknown[]) => stmt,
      first: async () => null as unknown,
      all: async () => ({ results: [] as unknown[] }),
      run: async () => ({ success: true, meta: { changes: 1 } }),
    };
    let lastBinds: unknown[] = [];
    stmt.bind = (...vals: unknown[]) => {
      lastBinds = vals;
      return stmt;
    };
    stmt.first = async () => {
      if (/SELECT \* FROM threads WHERE id = \?/i.test(lowered)) {
        const id = lastBinds[0] as string;
        return cfg.threads.get(id) ?? null;
      }
      if (/FROM doc_register/i.test(lowered)) {
        return { id: 'dr-existing-001' };
      }
      if (/FROM project_contexts WHERE id = \? AND user_id = \?/i.test(lowered)) {
        const [pid, uid] = lastBinds as [string, string];
        const allowed = cfg.ownership.get(pid);
        return allowed && allowed === uid ? { id: pid } : null;
      }
      return null;
    };
    stmt.all = async () => {
      if (/FROM threads.*VENDOR_CLARIFICATION.*settled_at IS NULL/i.test(lowered)) {
        cfg.capture.staleSql.push(lowered);
        return { results: cfg.staleRows };
      }
      if (/FROM messages WHERE thread_id = \?/i.test(lowered)) {
        const tid = lastBinds[0] as string;
        return { results: cfg.messages.filter((m) => m.thread_id === tid) };
      }
      if (/FROM message_attachments/i.test(lowered)) {
        return { results: cfg.attachments };
      }
      return { results: [] };
    };
    stmt.run = async () => {
      if (/UPDATE threads SET settled_at/i.test(lowered)) {
        cfg.capture.updates.push({ sql: lowered, binds: [...lastBinds] });
        const [settledAt, settledBy, threadId] = lastBinds as [number, string, string];
        const t = cfg.threads.get(threadId);
        if (t && t.settled_at == null) {
          t.settled_at = settledAt;
          t.settled_by = settledBy;
        }
      }
      return { success: true, meta: { changes: 1 } };
    };
    return stmt as never;
  };
  return { prepare: (sql: string) => make(sql) } as unknown as D1Database;
}

const mockR2 = { put: vi.fn(), delete: vi.fn() } as unknown as R2Bucket;

beforeEach(() => {
  saveMock.mockReset();
  saveMock.mockResolvedValue({
    docRegisterId: 'dr-clar-001',
    docVersionId: 'dv-clar-001',
    revisionLetter: 'A',
    docNumber: 'PRJ-X-VENDOR_CLARIFICATION-001',
    sha256: 'a'.repeat(64),
    createdAt: '2026-05-06T00:00:00Z',
  });
});

function emptyCfg(overrides: Partial<QueryConfig> = {}): QueryConfig {
  return {
    threads: new Map(),
    ownership: new Map(),
    staleRows: [],
    attachments: [],
    messages: [],
    capture: { updates: [], staleSql: [] },
    ...overrides,
  };
}

describe('settleClarificationThread (manual + cron primitive)', () => {
  it('(a) manual settle creates a VENDOR_CLARIFICATION doc and sets settled_at', async () => {
    const cfg = emptyCfg();
    cfg.threads.set(THREAD_ID, makeThread());
    cfg.ownership.set(PROJECT_ID, USER_ID);
    cfg.messages.push({
      id: 'msg-1', thread_id: THREAD_ID, project_id: PROJECT_ID,
      direction: 'OUTBOUND', channel: 'PORTAL', from_party_id: 'party-1',
      body: 'Please confirm cable spec.', sent_at: 1709830000, created_by: USER_ID,
      in_reply_to_message_id: null,
    });
    const db = createMockDb(cfg);

    const out = await settleClarificationThread({
      db, r2: mockR2, threadId: THREAD_ID,
      ownerUserId: USER_ID, tenantId: TENANT_ID, actorId: USER_ID,
    });

    expect(out.kind).toBe('settled');
    expect(saveMock).toHaveBeenCalledTimes(1);
    const call = saveMock.mock.calls[0][0];
    expect(new TextDecoder().decode(new Uint8Array(call.pdfBytes, 0, 5))).toBe('%PDF-');
    expect(call.docType).toBe('VENDOR_CLARIFICATION');
    expect(call.projectId).toBe(PROJECT_ID);
    expect(call.userId).toBe(USER_ID);
    expect(call).not.toHaveProperty('authority'); // EBATT-505 T2.9, #1373: no authority is passed
    expect(call.status).toBe('S3');
    expect(call.isPro).toBe(false);
    expect(cfg.capture.updates).toHaveLength(1);
    expect(cfg.capture.updates[0].binds[1]).toBe(USER_ID);
    expect(cfg.threads.get(THREAD_ID)!.settled_at).not.toBeNull();
  });

  it('(b) cross-user → forbidden (no save, no UPDATE)', async () => {
    const cfg = emptyCfg();
    cfg.threads.set(THREAD_ID, makeThread());
    cfg.ownership.set(PROJECT_ID, USER_ID); // owner is USER_ID, caller is OTHER_USER
    const db = createMockDb(cfg);

    const out = await settleClarificationThread({
      db, r2: mockR2, threadId: THREAD_ID,
      ownerUserId: OTHER_USER, tenantId: TENANT_ID, actorId: OTHER_USER,
    });

    expect(out.kind).toBe('forbidden');
    expect(saveMock).not.toHaveBeenCalled();
    expect(cfg.capture.updates).toHaveLength(0);
    expect(cfg.threads.get(THREAD_ID)!.settled_at).toBeNull();
  });

  it('(c) idempotent — second call on already-settled thread returns already_settled with no double save', async () => {
    const cfg = emptyCfg();
    cfg.threads.set(THREAD_ID, makeThread({ settled_at: 1710000000, settled_by: USER_ID }));
    cfg.ownership.set(PROJECT_ID, USER_ID);
    const db = createMockDb(cfg);

    const out = await settleClarificationThread({
      db, r2: mockR2, threadId: THREAD_ID,
      ownerUserId: USER_ID, tenantId: TENANT_ID, actorId: USER_ID,
    });

    expect(out.kind).toBe('already_settled');
    if (out.kind === 'already_settled') {
      expect(out.settledAt).toBe(1710000000);
      expect(out.docRegisterId).toBe('dr-existing-001');
    }
    expect(saveMock).not.toHaveBeenCalled();
    expect(cfg.capture.updates).toHaveLength(0);
  });
});

describe('autoSettleStaleClarifications (cron)', () => {
  it('(d) settles every 14-day-stale VENDOR_CLARIFICATION returned by the SELECT', async () => {
    const cfg = emptyCfg();
    cfg.threads.set('thr-stale-1', makeThread({ id: 'thr-stale-1' }));
    cfg.threads.set('thr-stale-2', makeThread({ id: 'thr-stale-2', subject: 'Lead time?' }));
    // #1373 A1: the cron now passes the owner, so the owner check runs.
    cfg.ownership.set(PROJECT_ID, USER_ID);
    cfg.staleRows = ['thr-stale-1', 'thr-stale-2'].map((id) => ({
      id, project_id: PROJECT_ID, tenant_id: TENANT_ID, owner_user_id: USER_ID,
    }));
    const db = createMockDb(cfg);

    const result = await autoSettleStaleClarifications(db, mockR2, {
      nowSeconds: 1710000000, ageDays: 14,
    });

    expect(result.settled).toBe(2);
    expect(result.alreadySettled).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.threadIds).toEqual(['thr-stale-1', 'thr-stale-2']);
    expect(saveMock).toHaveBeenCalledTimes(2);
  });

  it('(e) skips threads with recent activity (SELECT returns empty list)', async () => {
    const cfg = emptyCfg();
    cfg.staleRows = []; // no stale rows
    const db = createMockDb(cfg);

    const result = await autoSettleStaleClarifications(db, mockR2, {
      nowSeconds: 1710000000, ageDays: 14,
    });

    expect(result.settled).toBe(0);
    expect(result.alreadySettled).toBe(0);
    expect(result.threadIds).toEqual([]);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("(f) cron saves under the project owner and tenant; settled_by stays 'system:cron' (#1373 A1)", async () => {
    // Premise fix: the old `userId: 'system:cron'` expectation encoded the
    // users-FK defect (0068:48,52) — 'system:cron' is not a users row.
    const cfg = emptyCfg();
    cfg.threads.set('thr-stale-3', makeThread({ id: 'thr-stale-3' }));
    cfg.ownership.set(PROJECT_ID, USER_ID);
    cfg.staleRows = [
      { id: 'thr-stale-3', project_id: PROJECT_ID, tenant_id: 'ebatt', owner_user_id: USER_ID },
    ];
    const db = createMockDb(cfg);

    await autoSettleStaleClarifications(db, mockR2, {
      nowSeconds: 1710000000, ageDays: 14,
    });

    expect(SYSTEM_ACTOR).toBe('system:cron');
    expect(cfg.capture.updates).toHaveLength(1);
    expect(cfg.capture.updates[0].binds[1]).toBe('system:cron');
    expect(saveMock).toHaveBeenCalledTimes(1);
    const call = saveMock.mock.calls[0][0];
    expect(call.userId).toBe(USER_ID);
    expect(call.tenantId).toBe('ebatt');
    expect(call).not.toHaveProperty('authority'); // EBATT-505 T2.9, #1373: no authority is passed
  });

  it("(g) two tenants: each thread is saved under its own project's tenant and owner", async () => {
    const cfg = emptyCfg();
    cfg.threads.set('thr-g-1', makeThread({ id: 'thr-g-1', project_id: 'proj-g-1' }));
    cfg.threads.set('thr-g-2', makeThread({ id: 'thr-g-2', project_id: 'proj-g-2' }));
    cfg.ownership.set('proj-g-1', 'user-g-1');
    cfg.ownership.set('proj-g-2', 'user-g-2');
    cfg.staleRows = [
      { id: 'thr-g-1', project_id: 'proj-g-1', tenant_id: 'ebatt', owner_user_id: 'user-g-1' },
      { id: 'thr-g-2', project_id: 'proj-g-2', tenant_id: 'ethospower', owner_user_id: 'user-g-2' },
    ];
    const db = createMockDb(cfg);

    const result = await autoSettleStaleClarifications(db, mockR2, {
      nowSeconds: 1710000000, ageDays: 14,
    });

    expect(result.settled).toBe(2);
    expect(result.failed).toBe(0);
    expect(saveMock).toHaveBeenCalledTimes(2);
    const byProject = new Map(
      saveMock.mock.calls.map(([c]) => [c.projectId as string, c as { tenantId: string; userId: string }]),
    );
    expect(byProject.get('proj-g-1')).toMatchObject({ tenantId: 'ebatt', userId: 'user-g-1' });
    expect(byProject.get('proj-g-2')).toMatchObject({ tenantId: 'ethospower', userId: 'user-g-2' });
    expect(cfg.capture.updates).toHaveLength(2);
    for (const u of cfg.capture.updates) expect(u.binds[1]).toBe('system:cron');
    expect(cfg.capture.staleSql[0]).toMatch(/LEFT JOIN project_contexts pc ON pc\.id = t\.project_id/);
  });

  it('(h) unresolvable project → skipped and logged, never defaulted', async () => {
    const cfg = emptyCfg();
    // Threads present so an accidental settle would be visible.
    cfg.threads.set('thr-h-1', makeThread({ id: 'thr-h-1', project_id: 'proj-h-1' }));
    cfg.threads.set('thr-h-2', makeThread({ id: 'thr-h-2', project_id: 'proj-h-2' }));
    cfg.staleRows = [
      { id: 'thr-h-1', project_id: 'proj-h-1', tenant_id: null, owner_user_id: null },
      { id: 'thr-h-2', project_id: 'proj-h-2', tenant_id: 'ebatt', owner_user_id: null },
    ];
    const db = createMockDb(cfg);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const result = await autoSettleStaleClarifications(db, mockR2, {
        nowSeconds: 1710000000, ageDays: 14,
      });

      expect(result.skipped).toBe(2);
      expect(result.settled).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.threadIds).toEqual(['thr-h-1', 'thr-h-2']);
      expect(saveMock).not.toHaveBeenCalled();
      expect(cfg.capture.updates).toHaveLength(0);
      const logged = spy.mock.calls
        .map(([arg]) => JSON.parse(String(arg)) as { event?: string })
        .filter((e) => e.event === 'auto_settle_tenant_unresolved');
      expect(logged).toEqual([
        { event: 'auto_settle_tenant_unresolved', threadId: 'thr-h-1', projectId: 'proj-h-1' },
        { event: 'auto_settle_tenant_unresolved', threadId: 'thr-h-2', projectId: 'proj-h-2' },
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});
