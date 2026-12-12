/**
 * EBATT-220 Sprint 6 — sweep helper tests.
 *
 * The helper issues a single UPDATE on `transmittals`. We mock D1 to capture
 * the SQL + binds and the `meta.changes` count returned by `.run()`.
 *
 * Spec deviation (Phase 2 acceptance): SQL must use `issued_at` (NOT
 * `created_at`) and a NOT EXISTS subquery against
 * `transmittal_recipients` ⨝ `transmittal_acks` filtering active responses
 * (ACKED / REJECTED). The original spec referenced non-existent columns;
 * see planner handoff for context.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sweepNoResponseTransmittals } from '@/lib/cron/sweep-no-response-transmittals';

interface CapturedRun {
  sql: string;
  binds: unknown[];
}

function createMockD1(changes: number) {
  const captured: CapturedRun[] = [];
  const prepare = vi.fn((sql: string) => {
    let lastBinds: unknown[] = [];
    const stmt = {
      bind: vi.fn((...binds: unknown[]) => {
        lastBinds = binds;
        return stmt;
      }),
      run: vi.fn(async () => {
        captured.push({ sql, binds: lastBinds });
        return {
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: changes,
            last_row_id: 0,
            changes,
          },
        };
      }),
      first: vi.fn(),
      all: vi.fn(),
      raw: vi.fn(),
    };
    return stmt;
  });
  const db = { prepare, batch: vi.fn(), exec: vi.fn(), dump: vi.fn() };
  return { db, captured };
}

const FIXED_NOW_MS = 1_750_000_000_000; // arbitrary, deterministic
const FIXED_NOW_S = Math.floor(FIXED_NOW_MS / 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXED_NOW_MS));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sweepNoResponseTransmittals — EBATT-220 Sprint 6', () => {
  it('T1: SQL filters issued_at + NOT EXISTS active-response join; default cutoff is 30 days', async () => {
    const { db, captured } = createMockD1(2);

    const result = await sweepNoResponseTransmittals(db as never);

    expect(captured).toHaveLength(1);
    const { sql, binds } = captured[0];

    // Targets transmittals + flips superseded_at
    expect(sql).toMatch(/UPDATE\s+transmittals/i);
    expect(sql).toMatch(/SET\s+superseded_at\s*=\s*unixepoch\(\)/i);

    // Idempotency guard
    expect(sql).toMatch(/superseded_at\s+IS\s+NULL/i);

    // Temporal filter — must be issued_at (NOT created_at)
    expect(sql).toMatch(/issued_at\s*<\s*\?/i);
    expect(sql).not.toMatch(/created_at/i);

    // Active-response halt — NOT EXISTS subquery against the recipient ⨝ ack chain
    expect(sql).toMatch(/NOT\s+EXISTS/i);
    expect(sql).toMatch(/transmittal_recipients\s+r/i);
    expect(sql).toMatch(/transmittal_acks\s+a\s+ON\s+a\.recipient_id\s*=\s*r\.id/i);
    expect(sql).toMatch(/COALESCE\(a\.ack_status,\s*'PENDING'\)/i);
    expect(sql).toMatch(/IN\s*\(\s*'ACKED'\s*,\s*'REJECTED'\s*\)/i);

    // Default cutoff = 30 days back from FIXED_NOW_S
    expect(binds).toEqual([FIXED_NOW_S - 30 * 86400]);

    // Return shape includes scannedAt + swept (= meta.changes) + cutoffEpoch
    expect(result.scannedAt).toBe(FIXED_NOW_S);
    expect(result.swept).toBe(2);
    expect(result.cutoffEpoch).toBe(FIXED_NOW_S - 30 * 86400);
  });

  it('T2: idempotent — second invocation against zero-changes D1 returns swept=0', async () => {
    const { db } = createMockD1(0);

    const first = await sweepNoResponseTransmittals(db as never);
    const second = await sweepNoResponseTransmittals(db as never);

    expect(first.swept).toBe(0);
    expect(second.swept).toBe(0);
    // Both calls must include the `superseded_at IS NULL` guard, so once a
    // row has been swept it's outside the predicate on subsequent runs.
    // (Verified by the SQL substring assertion in T1; here we confirm the
    // helper does not crash and reports 0 deterministically.)
  });

  it('T3: SQL active-response predicate includes ACKED — recipients with ACKED halt the sweep', async () => {
    const { db, captured } = createMockD1(0);

    await sweepNoResponseTransmittals(db as never);

    const { sql } = captured[0];
    expect(sql).toMatch(/'ACKED'/);
    // We rely on the SQL filter to exclude transmittals with any ACKED
    // recipient. Asserting on the substring documents the contract; the
    // D1 engine enforces it at runtime.
  });

  it('T4: SQL active-response predicate includes REJECTED — recipients with REJECTED halt the sweep', async () => {
    const { db, captured } = createMockD1(0);

    await sweepNoResponseTransmittals(db as never);

    const { sql } = captured[0];
    expect(sql).toMatch(/'REJECTED'/);
  });

  it('T5: configurable cutoffDays — passing 60 widens the cutoff window correctly + swept tracks meta.changes', async () => {
    const { db, captured } = createMockD1(7);

    const result = await sweepNoResponseTransmittals(db as never, 60);

    expect(captured).toHaveLength(1);
    expect(captured[0].binds).toEqual([FIXED_NOW_S - 60 * 86400]);
    expect(result.swept).toBe(7); // matches mocked meta.changes
    expect(result.cutoffEpoch).toBe(FIXED_NOW_S - 60 * 86400);
  });
});
