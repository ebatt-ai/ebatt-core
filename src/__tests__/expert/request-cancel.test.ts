/**
 * Unit tests for cancelExpertRequest (EBATT-225 Sprint 2).
 *
 * 5 cases covering: cancel pending refunds + flips doc_register to S5,
 * cancel in-progress 409, cross-user / not found, double-cancel idempotent,
 * cancel from refunded status idempotent.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/credits/manager', () => ({
  useCreditsForExpertRequest: vi.fn(),
  refundCreditsForExpertRequest: vi.fn(),
  getCreditBalance: vi.fn(),
}));

import { cancelExpertRequest } from '@/lib/expert/queries';
import {
  refundCreditsForExpertRequest,
  getCreditBalance,
} from '@/lib/credits/manager';

const TENANT = 'tenant-x';
const USER = 'user-A';
const REQ = 'expreq-001';
const DOC = 'docreg-001';

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } });
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: mockRun };
  mockBind.mockReturnValue(statement);
  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };
  return { db, mockFirst, mockAll, mockRun, mockBind };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('cancelExpertRequest', () => {
  it('cancels pending: flips status, refunds 5, sets placeholder doc_register to S5', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: REQ, status: 'pending', doc_register_id: DOC });
    vi.mocked(refundCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: -5, remaining_balance: 10, transaction_id: 1,
    });

    const result = await cancelExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, expertRequestId: REQ },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.refunded).toBe(5);
    expect(result.creditsRemaining).toBe(10);
    expect(result.alreadyCancelled).toBe(false);

    const queries = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(queries.some((q: string) => q.includes("status = 'cancelled'"))).toBe(true);
    expect(queries.some((q: string) => q.includes("current_status = 'S5'"))).toBe(true);
    expect(refundCreditsForExpertRequest).toHaveBeenCalledOnce();
  });

  it('returns NOT_PENDING (route → 409) when status is in-progress', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: REQ, status: 'in-progress', doc_register_id: DOC });

    const result = await cancelExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, expertRequestId: REQ },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NOT_PENDING');
    expect(refundCreditsForExpertRequest).not.toHaveBeenCalled();
    // No status UPDATE issued.
    const queries = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(queries.some((q: string) => q.includes('UPDATE expert_requests'))).toBe(false);
  });

  it('returns NOT_FOUND (route → 404) when row is missing — covers cross-user/cross-tenant scoping', async () => {
    const { db, mockFirst } = createMockDb();
    // SELECT scoped by (id, tenant_id, user_id) — wrong user means null.
    mockFirst.mockResolvedValueOnce(null);

    const result = await cancelExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: 'user-B', expertRequestId: REQ },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('NOT_FOUND');
    expect(refundCreditsForExpertRequest).not.toHaveBeenCalled();
  });

  it('double-cancel is idempotent: second call returns refunded:0 with alreadyCancelled=true', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: REQ, status: 'cancelled', doc_register_id: DOC });
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 10, free_credits: 0, purchased_credits: 10,
      used_credits: 0, expired_credits: 0,
    });

    const result = await cancelExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, expertRequestId: REQ },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.refunded).toBe(0);
    expect(result.alreadyCancelled).toBe(true);
    expect(result.creditsRemaining).toBe(10);
    expect(refundCreditsForExpertRequest).not.toHaveBeenCalled();
  });

  it('cancel from refunded status is idempotent (treated same as already-cancelled)', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: REQ, status: 'refunded', doc_register_id: DOC });
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 7, free_credits: 0, purchased_credits: 7,
      used_credits: 3, expired_credits: 0,
    });

    const result = await cancelExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, expertRequestId: REQ },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.refunded).toBe(0);
    expect(result.alreadyCancelled).toBe(true);
    expect(result.creditsRemaining).toBe(7);
    expect(refundCreditsForExpertRequest).not.toHaveBeenCalled();
  });

  // M1 regression (EBATT-225 Sprint 2 reviewer finding): concurrent DELETEs against
  // the same pending row must not double-refund. The race: both workers pass the
  // in-memory SELECT status check (both see 'pending'), but the UPDATE...AND
  // status='pending' serialises writes so only one succeeds (changes=1). The
  // loser (changes=0) must NOT call refundCreditsForExpertRequest.
  //
  // Fixed in Sprint 3 by capturing meta.changes from the UPDATE and short-
  // circuiting to alreadyCancelled:true on changes!==1.
  it('M1 regression: worker that loses the UPDATE race (changes=0) must not refund', async () => {
    vi.mocked(refundCreditsForExpertRequest).mockResolvedValue({
      success: true, credits_deducted: -5, remaining_balance: 10, transaction_id: 1,
    });
    vi.mocked(getCreditBalance).mockResolvedValue({
      user_id: USER, total_credits: 10, free_credits: 0, purchased_credits: 10,
      used_credits: 0, expired_credits: 0,
    });

    // Worker A wins: UPDATE returns changes=1. Should refund.
    const { db: dbA, mockFirst: firstA, mockRun: runA } = createMockDb();
    firstA.mockResolvedValueOnce({ id: REQ, status: 'pending', doc_register_id: null });
    runA.mockResolvedValue({ success: true, meta: { changes: 1 } });

    // Worker B loses: UPDATE returns changes=0 (row already flipped by A).
    // Must NOT refund.
    const { db: dbB, mockFirst: firstB, mockRun: runB } = createMockDb();
    firstB.mockResolvedValueOnce({ id: REQ, status: 'pending', doc_register_id: null });
    runB.mockResolvedValue({ success: true, meta: { changes: 0 } });

    const [resultA, resultB] = await Promise.all([
      cancelExpertRequest({ DB: dbA as never }, { tenantId: TENANT, userId: USER, expertRequestId: REQ }),
      cancelExpertRequest({ DB: dbB as never }, { tenantId: TENANT, userId: USER, expertRequestId: REQ }),
    ]);

    expect(resultA.ok).toBe(true);
    if (!resultA.ok) return;
    expect(resultA.refunded).toBe(5);
    expect(resultA.alreadyCancelled).toBe(false);

    expect(resultB.ok).toBe(true);
    if (!resultB.ok) return;
    expect(resultB.refunded).toBe(0);
    expect(resultB.alreadyCancelled).toBe(true);

    // Critical assertion: only one refund fired despite two concurrent DELETEs.
    expect(refundCreditsForExpertRequest).toHaveBeenCalledTimes(1);
  });
});
