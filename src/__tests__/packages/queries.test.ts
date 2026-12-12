/**
 * Unit tests for EBATT-215 package upgrade queries (Sprint 2).
 * 5 assertions per spec §5 Sprint 2 row 3.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  getUpgradablePackageItems,
  recordPackageUpgrade,
  isWithinRegenerationWindow,
  atomicUpgradeAndDeduct,
} from '@/lib/packages/queries';

const TENANT = 'ebatt';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';

// Minimal D1-style mock. `prepare` records SQL + bind args; handlers return
// deterministic rows for the test's expectations.
function makeDb(handler: (sql: string, binds: unknown[]) => unknown) {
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
      all: vi.fn(async () => ({ results: handler(state.sql, state.binds) ?? [] })),
      run: vi.fn(async () => ({ success: true, meta: { changes: 1 } })),
    };
    return stmt;
  });
  const batch = vi.fn(async (stmts: any[]) => stmts.map(() => ({ success: true, meta: { changes: 1 }, results: [] })));
  return { prepare, batch, calls } as any;
}

describe('getUpgradablePackageItems', () => {
  it('(a) filters by tenant_id + user_id (cross-tenant drafts excluded) and returns only S0/S1 rows', async () => {
    const db = makeDb((sql) => {
      if (/FROM doc_register/i.test(sql)) {
        return [
          { id: 'd1', doc_number: 'PRJ-INSTALL-001', doc_type: 'INSTALL', title: 'Install', current_status: 'S0', current_rev: 1, updated_at: 1000 },
          { id: 'd2', doc_number: 'PRJ-CONTAINER-001', doc_type: 'CONTAINER', title: 'Ship', current_status: 'S1', current_rev: 2, updated_at: 900 },
        ];
      }
      return null;
    });

    const drafts = await getUpgradablePackageItems({ db, tenantId: TENANT, projectId: PROJECT, userId: USER });

    expect(drafts).toHaveLength(2);
    expect(drafts.every((d) => d.currentStatus === 'S0' || d.currentStatus === 'S1')).toBe(true);
    const selectCall = db.calls.find((c: any) => /FROM doc_register/i.test(c.sql));
    expect(selectCall.sql).toMatch(/tenant_id\s*=\s*\?/);
    expect(selectCall.sql).toMatch(/user_id\s*=\s*\?/);
    expect(selectCall.sql).toMatch(/current_status IN \('S0','S1'\)/);
    expect(selectCall.binds).toEqual([TENANT, PROJECT, USER]);
  });

  it("(b) S3 and S4 rows excluded at the SQL level (filter is 'S0','S1' only)", async () => {
    const db = makeDb(() => []);
    await getUpgradablePackageItems({ db, tenantId: TENANT, projectId: PROJECT, userId: USER });
    const selectCall = db.calls.find((c: any) => /FROM doc_register/i.test(c.sql));
    expect(selectCall.sql).not.toMatch(/S3/);
    expect(selectCall.sql).not.toMatch(/S4/);
    expect(selectCall.sql).toMatch(/IN \('S0','S1'\)/);
  });
});

describe('recordPackageUpgrade', () => {
  it('(c) inserts a package_purchases row with regeneration_expires_at = now + 30 days', async () => {
    const db = makeDb((sql) => {
      if (/INSERT INTO package_purchases/i.test(sql)) {
        return { id: 42, regeneration_expires_at: computeExpectedExpiry(new Date()) };
      }
      return null;
    });
    const start = Date.now();
    const { purchaseId, regenerationExpiresAt } = await recordPackageUpgrade({
      db,
      userId: USER,
      projectId: PROJECT,
      creditsDeducted: 3,
    });
    expect(purchaseId).toBe(42);
    // Parse returned timestamp; must be within +30d ±1s of call-time.
    const expires = Date.parse(regenerationExpiresAt.replace(' ', 'T') + 'Z');
    const expected = start + 30 * 86400_000;
    expect(Math.abs(expires - expected)).toBeLessThan(2000);
    const insertCall = db.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql));
    expect(insertCall.sql).toMatch(/datetime\('now',\s*'\+30 days'\)/);
  });
});

describe('isWithinRegenerationWindow', () => {
  it('(d) returns within:true at t+15d and within:false at t+31d', async () => {
    const base = new Date('2026-01-01T00:00:00Z').getTime();
    const expiresSqlLiteral = formatSqlDatetime(new Date(base + 30 * 86400_000));
    const db = makeDb((sql) => {
      if (/FROM package_purchases/i.test(sql)) {
        return { regeneration_expires_at: expiresSqlLiteral };
      }
      return null;
    });
    const atT15 = new Date(base + 15 * 86400_000);
    const atT31 = new Date(base + 31 * 86400_000);
    const r15 = await isWithinRegenerationWindow({ db, userId: USER, projectId: PROJECT, at: atT15 });
    const r31 = await isWithinRegenerationWindow({ db, userId: USER, projectId: PROJECT, at: atT31 });
    expect(r15.within).toBe(true);
    expect(r15.daysRemaining).toBeGreaterThanOrEqual(14);
    expect(r31.within).toBe(false);
    expect(r31.daysRemaining).toBe(0);
  });
});

describe('atomicUpgradeAndDeduct', () => {
  it('(e) rolls back credit deduction and package_purchases insert when a mid-upgrade save throws', async () => {
    // Mock saveGeneratedDocument: 1st call ok, 2nd throws.
    const saveMock = vi.fn()
      .mockResolvedValueOnce({ docRegisterId: 'd1', docVersionId: 'v1', revisionLetter: 'B', docNumber: 'PRJ-INSTALL-001', sha256: 'a'.repeat(64), createdAt: '' })
      .mockRejectedValueOnce(new Error('synthetic mid-save failure'));

    const db = makeDb((sql) => {
      if (/FROM credits/i.test(sql)) return { id: 99, credits_remaining: 10 };
      return null;
    });
    const r2 = {} as any;

    await expect(
      atomicUpgradeAndDeduct({
        db,
        r2,
        tenantId: TENANT,
        userId: USER,
        projectId: PROJECT,
        creditsToDeduct: 3,
        items: [
          { parentDocRegisterId: 'd1', pdfBytes: new ArrayBuffer(8), docType: 'INSTALL' },
          { parentDocRegisterId: 'd2', pdfBytes: new ArrayBuffer(8), docType: 'CONTAINER' },
        ],
        saveGeneratedDocumentImpl: saveMock,
      }),
    ).rejects.toThrow(/mid-save failure/);

    // 2 save attempts made (1 ok, 1 throw); batch never reached.
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(db.batch).not.toHaveBeenCalled();
    // No UPDATE of credits was prepared (credit deduction never attempted).
    const updateCreditsCall = db.calls.find((c: any) => /UPDATE credits/i.test(c.sql));
    expect(updateCreditsCall).toBeUndefined();
    // No INSERT INTO package_purchases was prepared.
    const insertPurchaseCall = db.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql));
    expect(insertPurchaseCall).toBeUndefined();
  });
});

// ---------- helpers ----------

function formatSqlDatetime(d: Date): string {
  // Matches SQLite datetime('now','+30 days') output: 'YYYY-MM-DD HH:MM:SS' (UTC).
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function computeExpectedExpiry(now: Date): string {
  return formatSqlDatetime(new Date(now.getTime() + 30 * 86400_000));
}
