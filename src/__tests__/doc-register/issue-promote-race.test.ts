/**
 * EBATT-219 Sprint 1 — issue-promote race-window tests (FR-atomic-1).
 *
 * Verifies the atomic `UPDATE ... WHERE current_status IN ('S0','S1','S2')`
 * gate closes the prior read-then-batch race:
 *   T1: happy-path single promote → success + S3.
 *   T2: two concurrent promotes → exactly one success+S3, the other
 *       success:false + already_s3_or_higher.
 *   T3: the losing concurrent promote writes NO revision_events row.
 *   T4: already-S3 first call → already_s3_or_higher with currentStatus 'S3'.
 */
import { describe, it, expect, vi } from 'vitest';
import { promoteToIssued } from '@/lib/doc-register/issue-promote';

const TENANT = 'tenant-a';
const PROJECT = 'proj-001';
const DOC = 'doc-001';
const ACTOR = 'user-001';

interface RecordedEvent {
  event_hash: string;
  prev_event_hash: string | null;
  payload: string;
}

/**
 * Stateful mock D1. The atomic UPDATE gate mutates `state.status`
 * synchronously on `.run()`, so two concurrent promotes interleave
 * deterministically: the first flips S0→S3 (changes=1), the second sees
 * S3 and gets changes=0.
 */
function createDb(initial: { status: string; rev?: number; exists?: boolean }) {
  const state = {
    status: initial.status,
    rev: initial.rev ?? 1,
    exists: initial.exists !== false,
  };
  const revisionEvents: RecordedEvent[] = [];
  const docVersionUpdates: Array<{ binds: unknown[] }> = [];

  const norm = (sql: string) => sql.replace(/\s+/g, ' ').trim();

  function apply(sql: string, binds: unknown[]): { meta: { changes: number } } {
    const s = norm(sql);
    if (/UPDATE doc_register/i.test(s) && /current_status IN/i.test(s)) {
      if (state.exists && ['S0', 'S1', 'S2'].includes(state.status)) {
        state.status = 'S3';
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (/UPDATE doc_versions/i.test(s)) {
      docVersionUpdates.push({ binds });
      return { meta: { changes: 1 } };
    }
    if (/INSERT INTO revision_events/i.test(s)) {
      revisionEvents.push({
        payload: binds[5] as string,
        event_hash: binds[7] as string,
        prev_event_hash: binds[8] as string | null,
      });
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 } };
  }

  function queryFirst(sql: string): unknown {
    const s = norm(sql);
    if (/SELECT current_status, current_rev FROM doc_register/i.test(s)) {
      return state.exists ? { current_status: state.status, current_rev: state.rev } : null;
    }
    if (/SELECT event_hash FROM revision_events/i.test(s)) {
      const last = revisionEvents[revisionEvents.length - 1];
      return last ? { event_hash: last.event_hash } : null;
    }
    return null;
  }

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      first: vi.fn(async () => queryFirst(sql)),
      run: vi.fn(async () => apply(sql, binds)),
      all: vi.fn(async () => ({ results: [] })),
    }),
  }));

  const db = {
    prepare,
    batch: vi.fn(async (stmts: Array<{ run: () => Promise<unknown> }>) =>
      Promise.all(stmts.map((st) => st.run())),
    ),
    exec: vi.fn(),
  };

  return { db, state, revisionEvents, docVersionUpdates };
}

const params = (db: unknown) => ({
  db: db as never,
  tenantId: TENANT,
  projectId: PROJECT,
  docId: DOC,
  actorId: ACTOR,
});

describe('promoteToIssued — issue-promote race window (EBATT-219 Sprint 1)', () => {
  it('T1: happy-path single promote → success + S3', async () => {
    const ctx = createDb({ status: 'S0', rev: 1 });

    const result = await promoteToIssued(params(ctx.db));

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.fromStatus).toBe('S0');
      expect(result.toStatus).toBe('S3');
      expect(result.currentRev).toBe(1);
    }
    expect(ctx.state.status).toBe('S3');
    expect(ctx.revisionEvents).toHaveLength(1);
    expect(ctx.docVersionUpdates).toHaveLength(1);
  });

  it('T2: two concurrent promotes → exactly one wins S3, the other already_s3_or_higher', async () => {
    const ctx = createDb({ status: 'S0', rev: 1 });

    const [a, b] = await Promise.all([
      promoteToIssued(params(ctx.db)),
      promoteToIssued(params(ctx.db)),
    ]);

    const winners = [a, b].filter((r) => r.success);
    const losers = [a, b].filter((r) => !r.success);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const winner = winners[0];
    if (winner.success) expect(winner.toStatus).toBe('S3');

    const loser = losers[0];
    if (!loser.success) {
      expect(loser.error).toBe('already_s3_or_higher');
      expect(loser.currentStatus).toBe('S3');
    }
    expect(ctx.state.status).toBe('S3');
  });

  it('T3: the losing concurrent promote writes no revision_events row', async () => {
    const ctx = createDb({ status: 'S0', rev: 1 });

    await Promise.all([
      promoteToIssued(params(ctx.db)),
      promoteToIssued(params(ctx.db)),
    ]);

    // Exactly one STATUS_CHANGED event — the loser appended nothing, so the
    // hash chain cannot bifurcate.
    expect(ctx.revisionEvents).toHaveLength(1);
    expect(ctx.docVersionUpdates).toHaveLength(1);
  });

  it('T4: already-S3 first call → already_s3_or_higher with currentStatus S3', async () => {
    const ctx = createDb({ status: 'S3', rev: 2 });

    const result = await promoteToIssued(params(ctx.db));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('already_s3_or_higher');
      expect(result.currentStatus).toBe('S3');
    }
    // No write path touched.
    expect(ctx.revisionEvents).toHaveLength(0);
    expect(ctx.docVersionUpdates).toHaveLength(0);
  });
});
