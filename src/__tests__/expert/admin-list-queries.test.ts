/**
 * Unit tests for listAllExpertRequests (EBATT-286 / P03 — read-only admin list).
 * Covers: tenant-scope binds (count + page query), no-filter vs status-filter
 * SQL/binds, pagination math, empty result. Mock-D1 harness mirrors
 * src/__tests__/admin-queries.test.ts.
 */
import { describe, it, expect, vi } from 'vitest';
import { listAllExpertRequests } from '@/lib/expert/queries';
import type { AdminExpertRequestRow } from '@/lib/expert/queries';

const TENANT_ID = 'ebatt';

/** Build a mock D1 that returns `count` from the first prepare (COUNT) and
 *  `rows` from the second prepare (the page SELECT). Captures the bind args of
 *  both calls so tests can assert tenant scoping and pagination binds. */
function createMockDb(count: number, rows: AdminExpertRequestRow[]) {
  const countBind = vi.fn().mockReturnValue({
    first: vi.fn().mockResolvedValue(count === null ? null : { count }),
  });
  const listBind = vi.fn().mockReturnValue({
    all: vi.fn().mockResolvedValue({ results: rows }),
  });
  const prepare = vi.fn();
  let callIndex = 0;
  const capturedSql: string[] = [];
  prepare.mockImplementation((sql: string) => {
    capturedSql.push(sql);
    callIndex++;
    return { bind: callIndex === 1 ? countBind : listBind };
  });
  const db = { prepare } as unknown as import('@/lib/cloudflare-types').D1Database;
  return { db, countBind, listBind, capturedSql };
}

const sampleRow: AdminExpertRequestRow = {
  id: 'er-1',
  status: 'pending',
  question_body: 'Sizing a 415 VDC UPS battery string per IEEE 485…',
  credits_charged: 5,
  submitted_at: 1_750_000_000,
  claimed_at: null,
  answered_at: null,
  cancelled_at: null,
  scheduled_at: null,
  booking_status: null,
  expert_user_id: null,
  asker_email: 'user@ebatt.ai',
  expert_email: null,
  project_context_id: 'pc-1',
  project_name: 'Substation A',
  project_code: 'PRJ-001',
};

describe('listAllExpertRequests', () => {
  it('binds tenantId into both the count and the list query (tenant scope)', async () => {
    const { db, countBind, listBind, capturedSql } = createMockDb(1, [sampleRow]);

    const result = await listAllExpertRequests(db, TENANT_ID, 1, 20);

    // Count query is tenant-scoped.
    expect(capturedSql[0]).toContain('FROM expert_requests er WHERE er.tenant_id = ?');
    expect(countBind).toHaveBeenCalledWith(TENANT_ID);
    // Page query is tenant-scoped and tenant_id is the first bind.
    expect(capturedSql[1]).toContain('WHERE er.tenant_id = ?');
    expect(listBind.mock.calls[0][0]).toBe(TENANT_ID);
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0].asker_email).toBe('user@ebatt.ai');
  });

  it('omits the status clause and binds [tenantId, pageSize, offset] when no filter', async () => {
    const { db, countBind, listBind, capturedSql } = createMockDb(1, [sampleRow]);

    await listAllExpertRequests(db, TENANT_ID, 1, 20);

    expect(capturedSql[0]).not.toContain('er.status = ?');
    expect(capturedSql[1]).not.toContain('er.status = ?');
    expect(countBind).toHaveBeenCalledWith(TENANT_ID);
    // page 1, pageSize 20 → offset 0
    expect(listBind).toHaveBeenCalledWith(TENANT_ID, 20, 0);
  });

  it('adds the status clause and threads the status into both queries when filtered', async () => {
    const { db, countBind, listBind, capturedSql } = createMockDb(1, [sampleRow]);

    await listAllExpertRequests(db, TENANT_ID, 1, 20, { status: 'pending' });

    expect(capturedSql[0]).toContain('AND er.status = ?');
    expect(capturedSql[1]).toContain('AND er.status = ?');
    expect(countBind).toHaveBeenCalledWith(TENANT_ID, 'pending');
    // status sits between tenantId and pageSize/offset in the page binds.
    expect(listBind).toHaveBeenCalledWith(TENANT_ID, 'pending', 20, 0);
  });

  it('computes pagination math: total=45, pageSize=20, page=2 → totalPages=3, offset=20', async () => {
    const { db, listBind } = createMockDb(45, []);

    const result = await listAllExpertRequests(db, TENANT_ID, 2, 20);

    expect(result.pagination).toEqual({ page: 2, pageSize: 20, total: 45, totalPages: 3 });
    // offset = (2-1)*20 = 20
    expect(listBind).toHaveBeenCalledWith(TENANT_ID, 20, 20);
  });

  it('returns an empty list and zeroed totals for an empty result set', async () => {
    const { db } = createMockDb(0, []);

    const result = await listAllExpertRequests(db, TENANT_ID, 1, 20);

    expect(result.requests).toEqual([]);
    expect(result.pagination.total).toBe(0);
    expect(result.pagination.totalPages).toBe(0);
  });
});
