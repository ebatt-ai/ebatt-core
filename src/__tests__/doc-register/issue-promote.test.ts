/**
 * Issue-promote primitive tests (EBATT-217 Sprint 2 Phase 1).
 *
 * Covers the 7-case matrix from docs/plans/EBATT-217-implementation-plan.md
 * §Test Requirements Sprint 2:
 *   T1 S0 doc promotes to S3 (happy path)
 *   T2 S1 doc promotes to S3 (draft-to-issued path)
 *   T3 S2 doc promotes to S3 (approved-to-issued path)
 *   T4 S3 doc rejected with 'already_s3_or_higher' (irreversibility)
 *   T5 S4 doc rejected with 'already_s3_or_higher'
 *   T6 Missing doc returns 'doc_not_found'
 *   T7 Winner runs a 2-statement batch (UPDATE doc_versions + INSERT
 *      revision_events); the doc_register UPDATE is a separate atomic run()
 *      race-gate per EBATT-219 Sprint 1, not part of the batch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { promoteToIssued } from '@/lib/doc-register/issue-promote';

interface HeadRow {
  current_status: string;
  current_rev: number;
}

interface FakeDbState {
  headRow: HeadRow | null;
  latestEventHash: string | null;
}

function createDb(state: FakeDbState) {
  const batchCalls: unknown[][] = [];
  const firstCalls: Array<{ sql: string; binds: unknown[] }> = [];

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => {
      const statement = { sql, binds };
      return {
        first: vi.fn().mockImplementation(() => {
          firstCalls.push({ sql, binds });
          const s = sql.replace(/\s+/g, ' ').trim();
          if (/SELECT current_status, current_rev\s+FROM doc_register/i.test(s)) {
            return Promise.resolve(state.headRow);
          }
          if (/SELECT event_hash FROM revision_events/i.test(s)) {
            return Promise.resolve(
              state.latestEventHash === null ? null : { event_hash: state.latestEventHash },
            );
          }
          return Promise.resolve(null);
        }),
        run: vi.fn().mockImplementation(() => {
          const s = sql.replace(/\s+/g, ' ').trim();
          // Atomic race-gate UPDATE (EBATT-219 Sprint 1, FR-atomic-1): a
          // promotable head (S0/S1/S2) flips to S3 and reports
          // meta.changes === 1, which gates the follow-on 2-statement batch.
          // Any other run() is a no-op (meta.changes === 0).
          if (/UPDATE doc_register/i.test(s) && /current_status IN/i.test(s)) {
            return Promise.resolve({ meta: { changes: 1 } });
          }
          return Promise.resolve({ meta: { changes: 0 } });
        }),
        __statement: statement,
      };
    },
  }));

  return {
    db: {
      prepare,
      batch: vi.fn(async (stmts: Array<{ __statement: unknown }>) => {
        batchCalls.push(stmts.map((s) => s.__statement));
        return [];
      }),
    },
    batchCalls,
    firstCalls,
  };
}

const BASE_PARAMS = {
  tenantId: 'ebatt',
  projectId: 'prj-abc',
  docId: 'doc-123',
  actorId: 'user-xyz',
};

describe('promoteToIssued', () => {
  let db: ReturnType<typeof createDb>;

  beforeEach(() => {
    db = createDb({
      headRow: { current_status: 'S0', current_rev: 1 },
      latestEventHash: null,
    });
  });

  it('T1: S0 doc promotes to S3 successfully', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result).toEqual({
      success: true,
      fromStatus: 'S0',
      toStatus: 'S3',
      currentRev: 1,
    });
    expect(db.batchCalls).toHaveLength(1);
  });

  it('T2: S1 doc promotes to S3', async () => {
    db = createDb({
      headRow: { current_status: 'S1', current_rev: 2 },
      latestEventHash: 'abc123',
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.fromStatus).toBe('S1');
      expect(result.toStatus).toBe('S3');
      expect(result.currentRev).toBe(2);
    }
  });

  it('T3: S2 doc promotes to S3', async () => {
    db = createDb({
      headRow: { current_status: 'S2', current_rev: 3 },
      latestEventHash: null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.fromStatus).toBe('S2');
    }
  });

  it('T4: S3 doc rejected with already_s3_or_higher', async () => {
    db = createDb({
      headRow: { current_status: 'S3', current_rev: 1 },
      latestEventHash: null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('already_s3_or_higher');
      expect(result.currentStatus).toBe('S3');
    }
    expect(db.batchCalls).toHaveLength(0);
  });

  it('T5: S4 doc rejected with already_s3_or_higher', async () => {
    db = createDb({
      headRow: { current_status: 'S4', current_rev: 1 },
      latestEventHash: null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('already_s3_or_higher');
      expect(result.currentStatus).toBe('S4');
    }
  });

  it('T6: missing doc returns doc_not_found', async () => {
    db = createDb({ headRow: null, latestEventHash: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('doc_not_found');
    }
    expect(db.batchCalls).toHaveLength(0);
  });

  it('T7: winner runs a 2-statement batch (UPDATE doc_versions + INSERT revision_events); doc_register UPDATE is a separate atomic run() gate', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await promoteToIssued({ db: db.db as any, ...BASE_PARAMS });
    expect(db.batchCalls).toHaveLength(1);
    const batch = db.batchCalls[0] as Array<{ sql: string; binds: unknown[] }>;
    expect(batch).toHaveLength(2);
    const sqls = batch.map((s) => s.sql.replace(/\s+/g, ' ').trim());
    expect(sqls[0]).toMatch(/UPDATE doc_versions/);
    expect(sqls[0]).toMatch(/SET status = 'S3'/);
    expect(sqls[1]).toMatch(/INSERT INTO revision_events/);
  });
});
