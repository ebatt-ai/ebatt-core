/**
 * Unit tests for EBATT-338 Sprint 1 — atomicDeductForDocumentSet primitive.
 * 4 assertions per spec §5 Sprint 1.
 *
 * The document-set primitive mirrors atomicUpgradeAndDeduct's guarded
 * credit-deduct + package_purchases insert, but (a) generates no documents and
 * (b) OMITS regeneration_expires_at so document-set rows stay OUT of the
 * regeneration window (spec §2). These cases assert the happy-path bind shape
 * and that load-bearing SQL distinction, plus the two failure guards.
 */
import { describe, it, expect, vi } from 'vitest';
import { atomicDeductForDocumentSet } from '@/lib/packages/queries';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';

// D1-style mock. `prepare` records SQL + bind args into `calls`; `first` returns
// the handler's row (the pre-flight credit SELECT); `batch` resolves to the
// per-test `batchResult` array so the deduct-guard (meta.changes) and the
// INSERT…RETURNING read (results[0].id) can each be exercised. The shared
// queries.test.ts makeDb hardcodes changes:1/results:[] per statement and
// cannot express either of those, so this test supplies a configurable batch.
function makeDb(
  handler: (sql: string, binds: unknown[]) => unknown,
  batchResult: unknown[],
) {
  const calls: Array<{ sql: string; binds: unknown[] }> = [];
  const prepare = vi.fn((sql: string) => {
    const state = { sql, binds: [] as unknown[] };
    const stmt: any = {
      bind: vi.fn((...args: unknown[]) => {
        state.binds = args;
        calls.push({ sql, binds: args });
        return stmt;
      }),
      first: vi.fn(async () => handler(state.sql, state.binds)),
    };
    return stmt;
  });
  const batch = vi.fn(async () => batchResult);
  return { prepare, batch, calls } as any;
}

describe('atomicDeductForDocumentSet', () => {
  it('(1) deducts credits and inserts a package_purchases row WITHOUT a regeneration window', async () => {
    const db = makeDb(
      (sql) => (/FROM credits/i.test(sql) ? { id: 99 } : null),
      [{ meta: { changes: 1 } }, { results: [{ id: 77 }] }],
    );

    const result = await atomicDeductForDocumentSet({
      db,
      userId: USER,
      projectId: PROJECT,
      creditsToDeduct: 3,
    });

    expect(result).toEqual({ purchaseId: 77, creditsDeducted: 3 });

    // Exactly one guarded UPDATE credits and one INSERT INTO package_purchases.
    const updateCalls = db.calls.filter((c: any) => /UPDATE credits/i.test(c.sql));
    const insertCalls = db.calls.filter((c: any) => /INSERT INTO package_purchases/i.test(c.sql));
    expect(updateCalls).toHaveLength(1);
    expect(insertCalls).toHaveLength(1);

    // Bind order (userId, projectId, projectId, creditsToDeduct) — workflow_id
    // and project_id both bind projectId.
    expect(insertCalls[0].binds).toEqual([USER, PROJECT, PROJECT, 3]);

    // Load-bearing §2 distinction: a 'credits' purchase that OMITS
    // regeneration_expires_at (→ NULL) and the +30 days timestamp, so it never
    // enters the regeneration window.
    const insertSql: string = insertCalls[0].sql;
    expect(insertSql).toContain("'credits'");
    expect(insertSql).not.toContain('regeneration_expires_at');
    expect(insertSql).not.toContain('+30 days');
  });

  it('(2) throws Insufficient when no candidate credit row exists, without any write', async () => {
    const db = makeDb(() => null, []);

    await expect(
      atomicDeductForDocumentSet({ db, userId: USER, projectId: PROJECT, creditsToDeduct: 3 }),
    ).rejects.toThrow(/Insufficient credits for document set/);

    // No batch dispatched — no credit UPDATE, no purchase INSERT was prepared.
    expect(db.batch).not.toHaveBeenCalled();
    expect(db.calls.find((c: any) => /UPDATE credits/i.test(c.sql))).toBeUndefined();
    expect(db.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql))).toBeUndefined();
  });

  it('(3) throws (raced) when the guarded deduct reports changes:0', async () => {
    const db = makeDb(
      (sql) => (/FROM credits/i.test(sql) ? { id: 99 } : null),
      [{ meta: { changes: 0 } }, { results: [] }],
    );

    await expect(
      atomicDeductForDocumentSet({ db, userId: USER, projectId: PROJECT, creditsToDeduct: 3 }),
    ).rejects.toThrow(/raced/);
  });

  it('(4) throws when the INSERT RETURNING produces no row', async () => {
    const db = makeDb(
      (sql) => (/FROM credits/i.test(sql) ? { id: 99 } : null),
      [{ meta: { changes: 1 } }, { results: [] }],
    );

    await expect(
      atomicDeductForDocumentSet({ db, userId: USER, projectId: PROJECT, creditsToDeduct: 3 }),
    ).rejects.toThrow(/INSERT RETURNING produced no row/);
  });
});
