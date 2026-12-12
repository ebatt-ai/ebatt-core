/**
 * EBATT-221 Sprint 1: chat-store unit tests.
 * Mocked D1 — exercises function shape, idempotency, UNIQUE-retry, archive,
 * soft-delete, cross-tenant isolation, tool roles, and the compile-time
 * guard that prevents anonymous callers from reaching the API (§2.9).
 */
import { describe, it, expect, vi } from 'vitest';
import {
  getOrCreateActiveThread, appendTurn, archiveThread, softDeleteThread,
  loadActiveThreadForUser, loadActiveThreadPage, listRecentThreadsForUser,
  type AiThreadRow, type AiMessageRow,
} from '@/lib/ai/chat-store';
import type { D1Database } from '@/lib/cloudflare-types';

const T = 'tenant-x';
const U = 'user-1';
const P = 'project-1';
const NOW = 1_700_000_000;

function thread(overrides: Partial<AiThreadRow> = {}): AiThreadRow {
  return {
    id: 'th-1', tenant_id: T, user_id: U, project_context_id: P, status: 'active',
    total_turns: 0, last_compacted_at: null, last_message_at: null,
    created_at: NOW, archived_at: null, deleted_at: null, ...overrides,
  };
}

interface MockState {
  // Successive `.first()` returns for SELECT * FROM ai_threads (active filter).
  selectActiveQueue?: (AiThreadRow | null)[];
  insertReturning?: AiThreadRow | null;
  insertThrows?: Error;
  batchResult?: unknown[];
  runChanges?: number;
}

function mockDb(state: MockState = {}) {
  const queue = [...(state.selectActiveQueue ?? [])];
  return {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn(() => ({
        first: vi.fn(async () => {
          if (sql.includes('INSERT INTO ai_threads') && sql.includes('RETURNING')) {
            if (state.insertThrows) throw state.insertThrows;
            return state.insertReturning ?? null;
          }
          if (sql.includes('SELECT * FROM ai_threads')) return queue.shift() ?? null;
          if (sql.includes('SELECT * FROM ai_thread_checkpoints')) return null;
          return null;
        }),
        all: vi.fn(async () => ({ results: [] })),
        run: vi.fn(async () => ({ meta: { changes: state.runChanges ?? 1 } })),
      })),
    })),
    batch: vi.fn(async () => state.batchResult ?? [{ results: [] }, { meta: { changes: 1 } }]),
  } as unknown as D1Database;
}

describe('chat-store', () => {
  it('getOrCreateActiveThread is idempotent when an active thread exists', async () => {
    const db = mockDb({ selectActiveQueue: [thread()] });
    const t = await getOrCreateActiveThread(db, T, U, P);
    expect(t.id).toBe('th-1');
    // Only the SELECT was prepared; no INSERT.
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });

  it('getOrCreateActiveThread inserts a new row when none active exists', async () => {
    const fresh = thread({ id: 'th-new' });
    const db = mockDb({ selectActiveQueue: [null], insertReturning: fresh });
    const t = await getOrCreateActiveThread(db, T, U, P);
    expect(t.id).toBe('th-new');
  });

  it('getOrCreateActiveThread re-selects on UNIQUE conflict (FR-mem-6 partial-unique)', async () => {
    const raced = thread({ id: 'th-raced' });
    const db = mockDb({
      selectActiveQueue: [null, raced],
      insertThrows: new Error('UNIQUE constraint failed: idx_ai_threads_active_per_project'),
    });
    const t = await getOrCreateActiveThread(db, T, U, P);
    expect(t.id).toBe('th-raced');
  });

  it('appendTurn writes role/turn_index/content_json shape', async () => {
    const inserted: AiMessageRow = {
      id: 'm-1', thread_id: 'th-1', turn_index: 1, role: 'user',
      content_json: '"hi"', tool_calls_json: null, tool_results_json: null,
      model_id: null, created_at: NOW,
    };
    const db = mockDb({ batchResult: [{ results: [inserted] }, { meta: { changes: 1 } }] });
    const m = await appendTurn(db, thread(), { role: 'user', content: 'hi' });
    expect(m.turn_index).toBe(1);
    expect(m.role).toBe('user');
    expect(m.content_json).toBe('"hi"');
  });

  it('appendTurn supports tool roles via options.role + tool_results_json', async () => {
    const inserted: AiMessageRow = {
      id: 'm-2', thread_id: 'th-1', turn_index: 3, role: 'tool',
      content_json: '[]', tool_calls_json: null, tool_results_json: '[{"x":1}]',
      model_id: null, created_at: NOW,
    };
    const db = mockDb({ batchResult: [{ results: [inserted] }, { meta: { changes: 1 } }] });
    const m = await appendTurn(
      db, thread({ total_turns: 2 }),
      { role: 'tool', content: [] },
      { role: 'tool', toolResultsJson: '[{"x":1}]' },
    );
    expect(m.role).toBe('tool');
    expect(m.tool_results_json).toBe('[{"x":1}]');
  });

  // EBATT-471 Sprint 4: `model_id` is the 8th INSERT column and therefore the
  // 8th bind. A bind/column mis-alignment writes the wrong value into every
  // column after position 6, which no return-shape assertion would catch —
  // these three cases are that regression fence.
  const INSERT_SQL_CALL = 0; // appendTurn prepares the ai_messages INSERT first.

  // appendTurn throws unless the batch returns a row, so these cases need a
  // stub row; they assert on the binds, never on this value.
  function bindProbeDb(): D1Database {
    const row: AiMessageRow = {
      id: 'm-probe', thread_id: 'th-1', turn_index: 1, role: 'user',
      content_json: '"hi"', tool_calls_json: null, tool_results_json: null,
      model_id: null, created_at: NOW,
    };
    return mockDb({ batchResult: [{ results: [row] }, { meta: { changes: 1 } }] });
  }

  function insertSql(db: D1Database): string {
    return (db.prepare as unknown as { mock: { calls: [string][] } })
      .mock.calls[INSERT_SQL_CALL][0];
  }

  function insertBindArgs(db: D1Database): unknown[] {
    return (db.prepare as unknown as {
      mock: { results: { value: { bind: { mock: { calls: unknown[][] } } } }[] };
    }).mock.results[INSERT_SQL_CALL].value.bind.mock.calls[0];
  }

  it('appendTurn INSERT names model_id and binds exactly 8 arguments', async () => {
    const db = bindProbeDb();
    await appendTurn(db, thread(), { role: 'user', content: 'hi' });
    expect(insertSql(db)).toContain('INSERT INTO ai_messages');
    expect(insertSql(db)).toContain('model_id');
    expect(insertBindArgs(db)).toHaveLength(8);
  });

  it('appendTurn binds null in position 8 when no modelId option is given', async () => {
    const db = bindProbeDb();
    await appendTurn(db, thread(), { role: 'user', content: 'hi' });
    expect(insertBindArgs(db)[7]).toBeNull();
  });

  it('appendTurn binds the supplied modelId in position 8', async () => {
    const db = bindProbeDb();
    await appendTurn(
      db, thread(), { role: 'assistant', content: 'ok' },
      { role: 'assistant', modelId: 'claude-haiku-4-5-20251001' },
    );
    expect(insertBindArgs(db)[7]).toBe('claude-haiku-4-5-20251001');
  });

  it('archiveThread flips status to archived and inserts a fresh active thread', async () => {
    const archived = thread({ status: 'archived', archived_at: NOW });
    const db = mockDb({
      selectActiveQueue: [thread()],
      batchResult: [{ results: [archived] }, { meta: { changes: 1 } }],
    });
    const a = await archiveThread(db, T, U, 'th-1');
    expect(a.status).toBe('archived');
    expect(db.batch).toHaveBeenCalledOnce();
    const stmts = (db.batch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0];
    expect(stmts).toHaveLength(2); // UPDATE archived + INSERT new active
  });

  it('softDeleteThread sets deleted_at when row matches owner+tenant', async () => {
    const db = mockDb({ runChanges: 1 });
    const r = await softDeleteThread(db, T, U, 'th-1');
    expect(r.deleted).toBe(true);
    expect(typeof r.deletedAt).toBe('number');
  });

  it('loadActiveThreadForUser returns null thread on cross-tenant lookup', async () => {
    const db = mockDb({ selectActiveQueue: [null] });
    const r = await loadActiveThreadForUser(db, 'tenant-other', U, P);
    expect(r).toEqual({ thread: null, messages: [], checkpoint: null });
  });

  // Compile-time guard (§2.9): anonymous callers cannot reach this API
  // because `userId: string` is non-optional. tsc enforces it; verified
  // here by `@ts-expect-error` over an undersized call.
  it('signatures require userId — anonymous path is blocked at compile time', () => {
    if ((false as boolean)) {
      // @ts-expect-error userId/projectContextId are required (FR-mem-1 §2.9).
      void getOrCreateActiveThread(mockDb(), T);
    }
    expect(typeof getOrCreateActiveThread).toBe('function');
  });
});

// EBATT-536: SQL-SHAPE pins only. Mocks cannot prove SQL semantics — RA-536e
// (latest-20 window) and RA-536f (excerpt skips tool rows) do, on real SQLite.
function recordingDb(checkpoint: { through_turn_index: number } | null = null) {
  const calls: { sql: string; args: unknown[] }[] = [];
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...args: unknown[]) => {
        calls.push({ sql, args });
        return {
          first: vi.fn(async () => {
            if (sql.includes('SELECT * FROM ai_threads')) return thread();
            if (sql.includes('FROM ai_thread_checkpoints')) return checkpoint;
            return null;
          }),
          all: vi.fn(async () => ({ results: [] })),
        };
      }),
    })),
  } as unknown as D1Database;
  const messagesCall = () => calls.find((c) => c.sql.includes('FROM ai_messages'));
  return { db, calls, messagesCall };
}

describe('chat-store EBATT-536 SQL shape', () => {
  it('loadActiveThreadForUser selects the LATEST 20 rows, returned oldest-first', async () => {
    const rec = recordingDb();
    await loadActiveThreadForUser(rec.db, T, U, P);
    const call = rec.messagesCall();
    expect(call).toBeDefined();
    expect(call!.sql).toMatch(/ORDER BY turn_index DESC LIMIT \?\)\s*ORDER BY turn_index ASC\s*$/);
    expect(call!.args).toEqual(['th-1', 0, 20]);
  });

  it('loadActiveThreadForUser binds the checkpoint boundary into the latest-20 window', async () => {
    const rec = recordingDb({ through_turn_index: 7 });
    await loadActiveThreadForUser(rec.db, T, U, P);
    expect(rec.messagesCall()!.args).toEqual(['th-1', 7, 20]);
  });

  it('listRecentThreadsForUser excerpt subquery skips role:tool rows', async () => {
    const rec = recordingDb();
    await listRecentThreadsForUser(rec.db, T, U, U, 20, 0);
    const sql = rec.calls.find((c) => c.sql.includes('latest_excerpt'))!.sql;
    const from = sql.indexOf('FROM ai_messages m');
    const filter = sql.indexOf("m.role <> 'tool'");
    const order = sql.indexOf('ORDER BY m.turn_index DESC LIMIT 1');
    expect(from).toBeGreaterThan(-1);
    expect(filter).toBeGreaterThan(from);
    expect(order).toBeGreaterThan(filter);
  });
});

// EBATT-926 (#3089): SQL-SHAPE pins. The mock has no engine, so these prove the predicate is
// bound on both the page and the count; the org-A-excluded-for-org-B behaviour is RA-926b's
// job on a real preview (Sprint 4).
describe('chat-store EBATT-926 acting-org scope', () => {
  const ORG_SCOPE = {
    kind: 'org' as const,
    userId: U,
    orgId: 'org_b',
    role: 'member' as const,
    projectAccess: 'team' as const,
  };

  function pageCall(rec: ReturnType<typeof recordingDb>) {
    return rec.calls.find((c) => c.sql.includes('latest_excerpt'))!;
  }
  function countCall(rec: ReturnType<typeof recordingDb>) {
    return rec.calls.find((c) => c.sql.includes('COUNT(*)'))!;
  }

  it('binds the org predicate on the page query', async () => {
    const rec = recordingDb();
    await listRecentThreadsForUser(rec.db, T, U, ORG_SCOPE, 20, 0);
    const page = pageCall(rec);
    expect(page.sql).toContain('p.org_id = ?');
    expect(page.sql).toContain('EXISTS (SELECT 1 FROM memberships psm');
    expect(page.args).toEqual([T, U, 'org_b', U, U, 20, 0]);
  });

  it('binds the same org predicate on the count, which now joins project_contexts p', async () => {
    const rec = recordingDb();
    await listRecentThreadsForUser(rec.db, T, U, ORG_SCOPE, 20, 0);
    const count = countCall(rec);
    expect(count.sql).toContain('JOIN project_contexts p');
    expect(count.sql).toContain('p.org_id = ?');
    expect(count.args).toEqual([T, U, 'org_b', U, U]);
  });

  it('the creator scope adds no org restriction (p.user_id = ?)', async () => {
    const rec = recordingDb();
    await listRecentThreadsForUser(rec.db, T, U, U, 20, 0);
    const page = pageCall(rec);
    expect(page.sql).not.toContain('p.org_id = ?');
    expect(page.sql).toContain('(p.user_id = ?)');
    expect(page.args).toEqual([T, U, U, 20, 0]);
    expect(countCall(rec).args).toEqual([T, U, U]);
  });

  it('page and count carry the org clause after the status filter', async () => {
    const rec = recordingDb();
    await listRecentThreadsForUser(rec.db, T, U, ORG_SCOPE, 5, 10);
    const statusAt = (sql: string) => sql.indexOf("t.status = 'active'");
    const orgAt = (sql: string) => sql.indexOf('p.org_id = ?');
    expect(orgAt(pageCall(rec).sql)).toBeGreaterThan(statusAt(pageCall(rec).sql));
    expect(orgAt(countCall(rec).sql)).toBeGreaterThan(statusAt(countCall(rec).sql));
  });
});

// EBATT-972: the paged active-thread read. The mock has no engine, so these pin
// the SQL shape and the binds; RA-972a–c prove the semantics on real SQLite.
describe('chat-store EBATT-972 paged active thread', () => {
  function pageRow(turnIndex: number): AiMessageRow {
    return {
      id: `m-${turnIndex}`,
      thread_id: 'th-1',
      turn_index: turnIndex,
      role: turnIndex % 2 === 0 ? 'assistant' : 'user',
      content_json: JSON.stringify(`turn ${turnIndex}`),
      tool_calls_json: null,
      tool_results_json: null,
      model_id: null,
      created_at: NOW,
    };
  }

  function pageDb(opts: {
    window?: AiMessageRow[];
    older?: { older: number } | null;
    total?: number | null;
    checkpoint?: { through_turn_index: number } | null;
  } = {}) {
    const calls: { sql: string; args: unknown[] }[] = [];
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: unknown[]) => {
          calls.push({ sql, args });
          return {
            first: vi.fn(async () => {
              if (sql.includes('SELECT * FROM ai_threads')) return thread();
              if (sql.includes('FROM ai_thread_checkpoints')) return opts.checkpoint ?? null;
              if (sql.includes('SELECT 1 AS older')) return opts.older ?? null;
              if (sql.includes('COUNT(*)')) {
                return opts.total === undefined || opts.total === null ? null : { total: opts.total };
              }
              return null;
            }),
            all: vi.fn(async () => ({ results: opts.window ?? [] })),
          };
        }),
      })),
    } as unknown as D1Database;
    const windowCall = () => calls.find((c) => c.sql.includes('ORDER BY turn_index DESC LIMIT'));
    return { db, calls, windowCall };
  }

  it('without before binds the newest-20 window and keeps the EBATT-536 SQL shape', async () => {
    const rec = pageDb({ window: [pageRow(25), pageRow(26)], older: { older: 1 }, total: 42 });
    const page = await loadActiveThreadPage(rec.db, T, U, P);
    const call = rec.windowCall();
    expect(call).toBeDefined();
    expect(call!.sql).toMatch(/ORDER BY turn_index DESC LIMIT \?\)\s*ORDER BY turn_index ASC\s*$/);
    expect(call!.sql).not.toContain('turn_index < ?');
    expect(call!.args).toEqual(['th-1', 0, 20]);
    expect(page.messages.map((m) => m.turn_index)).toEqual([25, 26]);
    expect(page.hasOlder).toBe(true);
    expect(page.conversationTurns).toBe(42);
  });

  it('with before binds the strict ceiling as a parameter', async () => {
    const rec = pageDb({ window: [pageRow(5), pageRow(6)], older: { older: 1 }, total: 42 });
    await loadActiveThreadPage(rec.db, T, U, P, { before: 25 });
    const call = rec.windowCall();
    expect(call!.sql).toContain('turn_index < ?');
    expect(call!.args).toEqual(['th-1', 0, 25, 20]);
  });

  it('reports hasOlder false when the older probe finds no row, and defaults the count to 0', async () => {
    const rec = pageDb({ window: [pageRow(1), pageRow(2)], older: null, total: null });
    const page = await loadActiveThreadPage(rec.db, T, U, P, { before: 5 });
    expect(page.hasOlder).toBe(false);
    expect(page.conversationTurns).toBe(0);
    const olderCall = rec.calls.find((c) => c.sql.includes('SELECT 1 AS older'));
    expect(olderCall!.args).toEqual(['th-1', 0, 1]);
  });

  it('returns the empty shape without a window query when no active thread exists', async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({ first: vi.fn(async () => null), all: vi.fn(async () => ({ results: [] })) })),
      })),
    } as unknown as D1Database;
    const page = await loadActiveThreadPage(db, T, U, P);
    expect(page).toEqual({
      thread: null, messages: [], checkpoint: null, hasOlder: false, conversationTurns: 0,
    });
    expect(db.prepare).toHaveBeenCalledTimes(1);
  });
});
