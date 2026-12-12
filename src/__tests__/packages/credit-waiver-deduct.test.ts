/**
 * EBATT-897 Sprint 2 — the waived document-set primitive.
 *
 * A waived site must record the purchase at 0 credits WITHOUT reading a credit row (a zero-credit
 * user has none, so the paid SELECT would throw), and the paid path's statement order must stay
 * byte-identical. The recording harness mirrors document-set-deduct.test.ts.
 */
import { describe, it, expect, vi } from 'vitest';
import { atomicDeductForDocumentSet, atomicUpgradeAndDeduct } from '@/lib/packages/queries';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = 'user-001';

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

describe('atomicDeductForDocumentSet — EBATT-897 waiver', () => {
  it('(1) waived: inserts one 0-credit purchase row, reads no credit row, runs no batch', async () => {
    const db = makeDb(() => ({ id: 55 }), []);

    const result = await atomicDeductForDocumentSet({
      db,
      userId: USER,
      projectId: PROJECT,
      creditsToDeduct: 3,
      waived: true,
    });

    expect(result).toEqual({ purchaseId: 55, creditsDeducted: 0 });
    expect(db.calls).toHaveLength(1);
    const insertSql: string = db.calls[0].sql;
    expect(insertSql).toContain('INSERT INTO package_purchases');
    expect(insertSql).toContain("'credits', 0");
    expect(insertSql).not.toContain('regeneration_expires_at');
    expect(db.calls[0].binds).toEqual([USER, PROJECT, PROJECT]);
    expect(db.batch).not.toHaveBeenCalled();
    expect(db.calls.find((c: any) => /FROM credits/i.test(c.sql))).toBeUndefined();
  });

  it('(2) waived and INSERT RETURNING returns null: rejects with the INSERT guard', async () => {
    const db = makeDb(() => null, []);

    await expect(
      atomicDeductForDocumentSet({
        db,
        userId: USER,
        projectId: PROJECT,
        creditsToDeduct: 3,
        waived: true,
      }),
    ).rejects.toThrow(/atomicDeductForDocumentSet: INSERT RETURNING produced no row/);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('(3) not waived: today\'s SELECT → UPDATE → INSERT order and batch are unchanged', async () => {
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
    expect(db.calls[0].sql).toMatch(/FROM credits/i);
    expect(db.calls[1].sql).toMatch(/UPDATE credits/i);
    expect(db.calls[2].sql).toMatch(/INSERT INTO package_purchases/i);
    expect(db.batch).toHaveBeenCalledTimes(1);

    const noCredits = makeDb(() => null, []);
    await expect(
      atomicDeductForDocumentSet({
        db: noCredits,
        userId: USER,
        projectId: PROJECT,
        creditsToDeduct: 3,
      }),
    ).rejects.toThrow(/Insufficient credits for document set/);
    expect(noCredits.batch).not.toHaveBeenCalled();
    expect(noCredits.calls.find((c: any) => /UPDATE credits/i.test(c.sql))).toBeUndefined();
    expect(noCredits.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql))).toBeUndefined();
  });
});

describe('atomicUpgradeAndDeduct — EBATT-897 waiver', () => {
  const upgradeItem = {
    parentDocRegisterId: '22222222-2222-4222-8222-222222222222',
    docType: 'IEEE485' as const,
    pdfBytes: new ArrayBuffer(4),
  };
  const savedResult = {
    docRegisterId: '33333333-3333-4333-8333-333333333333',
    docVersionId: 'v1',
    revisionLetter: 'B',
    docNumber: 'PRJ-IEEE485-001',
    sha256: 'a'.repeat(64),
    createdAt: '',
  };
  const baseArgs = {
    r2: {} as any,
    tenantId: 'ra-bs-waive',
    userId: USER,
    projectId: PROJECT,
    creditsToDeduct: 3,
    items: [upgradeItem],
  };

  it('(4) waived: saves every item, inserts one 0-credit purchase with the window, no batch', async () => {
    const db = makeDb(() => ({ id: 55, regeneration_expires_at: '2027-01-04 00:00:00' }), []);
    const save = vi.fn(async () => savedResult);

    const result = await atomicUpgradeAndDeduct({ ...baseArgs, db, waived: true, saveGeneratedDocumentImpl: save });

    expect(save).toHaveBeenCalledTimes(1);
    expect(db.calls).toHaveLength(1);
    const insertSql: string = db.calls[0].sql;
    expect(insertSql).toContain('INSERT INTO package_purchases');
    expect(insertSql).toContain("'credits', 0");
    expect(insertSql).toContain("+30 days");
    expect(db.calls[0].binds).toEqual([USER, PROJECT, PROJECT]);
    expect(db.calls.find((c: any) => /FROM credits/i.test(c.sql))).toBeUndefined();
    expect(db.batch).not.toHaveBeenCalled();
    expect(result).toEqual({
      purchaseId: 55,
      regenerationExpiresAt: '2027-01-04 00:00:00',
      creditsDeducted: 0,
      items: [savedResult],
    });
  });

  it('(5) waived and the save rejects: propagates, prepares no INSERT, runs no batch', async () => {
    const db = makeDb(() => ({ id: 55, regeneration_expires_at: '2027-01-04 00:00:00' }), []);
    const save = vi.fn(async () => {
      throw new Error('save failed');
    });

    await expect(
      atomicUpgradeAndDeduct({ ...baseArgs, db, waived: true, saveGeneratedDocumentImpl: save }),
    ).rejects.toThrow('save failed');
    expect(db.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql))).toBeUndefined();
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('(6) not waived: today\'s SELECT → saves → UPDATE → INSERT batch order is unchanged', async () => {
    const db = makeDb(
      (sql) => (/FROM credits/i.test(sql) ? { id: 99, credits_remaining: 3 } : null),
      [{ meta: { changes: 1 } }, { results: [{ id: 77, regeneration_expires_at: '2027-01-04 00:00:00' }] }],
    );
    const save = vi.fn(async () => savedResult);

    const result = await atomicUpgradeAndDeduct({ ...baseArgs, db, saveGeneratedDocumentImpl: save });

    expect(result).toEqual({
      purchaseId: 77,
      regenerationExpiresAt: '2027-01-04 00:00:00',
      creditsDeducted: 3,
      items: [savedResult],
    });
    expect(db.calls[0].sql).toMatch(/FROM credits/i);
    expect(db.calls[1].sql).toMatch(/UPDATE credits/i);
    expect(db.calls[2].sql).toMatch(/INSERT INTO package_purchases/i);
    expect(db.batch).toHaveBeenCalledTimes(1);

    const noCredits = makeDb(() => null, []);
    await expect(
      atomicUpgradeAndDeduct({ ...baseArgs, db: noCredits, saveGeneratedDocumentImpl: save }),
    ).rejects.toThrow(/Insufficient credits for package upgrade/);
    expect(noCredits.batch).not.toHaveBeenCalled();
    expect(noCredits.calls.find((c: any) => /UPDATE credits/i.test(c.sql))).toBeUndefined();
    expect(noCredits.calls.find((c: any) => /INSERT INTO package_purchases/i.test(c.sql))).toBeUndefined();
  });
});
