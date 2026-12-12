/**
 * Unit tests for the cal.com booking-link query helpers (EBATT-283 Sprint 1).
 *
 * 4 cases (SPEC §5 Sprint 1):
 *  1. linkBookingToExpertRequest writes all three columns and reports changed.
 *  2. calling it twice with the same uid is idempotent (no error, same write).
 *  3. findExpertRequestByBookingUid returns the row for a known uid, null otherwise.
 *  4. getMostRecentExpertRequestForProject surfaces the new scheduledAt/bookingStatus.
 *
 * Reuses the D1 mock style from request-cancel.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  linkBookingToExpertRequest,
  findExpertRequestByBookingUid,
  getMostRecentExpertRequestForProject,
} from '@/lib/expert/queries';

const TENANT = 'tenant-x';
const USER = 'user-A';
const PROJECT = 'proj-001';
const REQ = 'expreq-001';
const UID = 'cal-booking-abc123';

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

describe('linkBookingToExpertRequest', () => {
  it('writes calcom_booking_uid, scheduled_at, booking_status and reports changed:true', async () => {
    const { db, mockBind, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1 } });

    const result = await linkBookingToExpertRequest(
      { DB: db as never },
      { expertRequestId: REQ, bookingUid: UID, scheduledAt: 1_750_000_000, status: 'booked' },
    );

    expect(result.changed).toBe(true);

    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain('UPDATE expert_requests');
    expect(sql).toContain('calcom_booking_uid = ?');
    expect(sql).toContain('scheduled_at = ?');
    expect(sql).toContain('booking_status = ?');
    expect(sql).toContain('WHERE id = ?');
    // Bound in column order, with the id last (matches the WHERE clause).
    expect(mockBind).toHaveBeenCalledWith(UID, 1_750_000_000, 'booked', REQ);
  });

  it('is idempotent: re-running for the same uid writes the same values without error', async () => {
    const { db, mockBind, mockRun } = createMockDb();
    // First write changes the row; the idempotent replay overwrites identical
    // values, which SQLite reports as changes=1 (or 0 — either is acceptable).
    mockRun
      .mockResolvedValueOnce({ success: true, meta: { changes: 1 } })
      .mockResolvedValueOnce({ success: true, meta: { changes: 1 } });

    const args = {
      expertRequestId: REQ,
      bookingUid: UID,
      scheduledAt: 1_750_000_000,
      status: 'booked' as const,
    };

    const first = await linkBookingToExpertRequest({ DB: db as never }, args);
    const second = await linkBookingToExpertRequest({ DB: db as never }, args);

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(true);
    // Both calls bound the identical column values → same row state.
    expect(mockBind).toHaveBeenNthCalledWith(1, UID, 1_750_000_000, 'booked', REQ);
    expect(mockBind).toHaveBeenNthCalledWith(2, UID, 1_750_000_000, 'booked', REQ);
  });

  it('reports changed:false when the id matches no row (changes=0)', async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 0 } });

    const result = await linkBookingToExpertRequest(
      { DB: db as never },
      { expertRequestId: 'missing', bookingUid: UID, scheduledAt: 1, status: 'cancelled' },
    );

    expect(result.changed).toBe(false);
  });
});

describe('findExpertRequestByBookingUid', () => {
  it('returns { id, tenant_id } for a known uid', async () => {
    const { db, mockFirst, mockBind } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: REQ, tenant_id: TENANT });

    const result = await findExpertRequestByBookingUid({ DB: db as never }, UID);

    expect(result).toEqual({ id: REQ, tenant_id: TENANT });
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain('SELECT id, tenant_id');
    expect(sql).toContain('WHERE calcom_booking_uid = ?');
    expect(mockBind).toHaveBeenCalledWith(UID);
  });

  it('returns null for an unknown uid', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await findExpertRequestByBookingUid({ DB: db as never }, 'nope');

    expect(result).toBeNull();
  });
});

describe('getMostRecentExpertRequestForProject', () => {
  it('returns the new scheduledAt/bookingStatus fields when present', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: REQ,
      status: 'answered',
      submitted_at: 1_749_000_000,
      doc_register_id: 'docreg-001',
      scheduled_at: 1_750_000_000,
      booking_status: 'booked',
    });

    const result = await getMostRecentExpertRequestForProject(
      db as never,
      TENANT,
      USER,
      PROJECT,
    );

    expect(result).toEqual({
      id: REQ,
      status: 'answered',
      submittedAt: 1_749_000_000,
      docRegisterId: 'docreg-001',
      scheduledAt: 1_750_000_000,
      bookingStatus: 'booked',
    });
    // The SELECT must pull the new columns so the card needs no second query.
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain('scheduled_at');
    expect(sql).toContain('booking_status');
  });

  it('maps null booking columns (no booking yet) to null', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: REQ,
      status: 'pending',
      submitted_at: 1_749_000_000,
      doc_register_id: null,
      scheduled_at: null,
      booking_status: null,
    });

    const result = await getMostRecentExpertRequestForProject(
      db as never,
      TENANT,
      USER,
      PROJECT,
    );

    expect(result?.scheduledAt).toBeNull();
    expect(result?.bookingStatus).toBeNull();
  });

  it('returns null when no matching request exists', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getMostRecentExpertRequestForProject(
      db as never,
      TENANT,
      USER,
      PROJECT,
    );

    expect(result).toBeNull();
  });
});
