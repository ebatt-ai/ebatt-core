/**
 * doc-number generator tests (EBATT-214 Sprint 2).
 *
 * Covers the Phase-2 acceptance criteria from docs/plans/EBATT-214-
 * implementation-plan.md §Phase 2:
 *   1. first IEEE485 on DC-ALPHA → 'DC-ALPHA-IEEE485-001'
 *   2. second IEEE485 → 'DC-ALPHA-IEEE485-002'
 *   3. different docType resets seq (H2VENT → 'DC-ALPHA-H2VENT-001')
 *   4. intToRevisionLetter: 1→A, 26→Z, 27→AA, 52→AZ, 53→BA, 703→AAA
 *   5. per-tenant SELECT scoping — same code under two tenants is independent
 *      (tested here via the SELECT bind parameters; uniqueness enforcement
 *      itself lives in migration 0030 UNIQUE INDEX)
 *   6. throws when project_code is missing / project not found under tenant
 *   7. seq padding (9→'010', 99→'100')
 */
import { describe, it, expect, vi } from 'vitest';
import {
  generateDocNumber,
  intToRevisionLetter,
} from '@/lib/doc-register/doc-number';

// --- D1 mock helper (mirrors src/__tests__/doc-register/tenant-scoping.test.ts) ---

function createMockDb(): {
  db: unknown;
  prepare: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
  first: ReturnType<typeof vi.fn>;
} {
  const first = vi.fn();
  const bind = vi.fn();
  const statement = { bind, first };
  bind.mockReturnValue(statement);
  const prepare = vi.fn().mockReturnValue(statement);
  const db = { prepare, dump: vi.fn(), batch: vi.fn(), exec: vi.fn() };
  return { db, prepare, bind, first };
}

const TENANT = 'ebatt';
const PROJECT_ID = 'proj-001';

describe('generateDocNumber', () => {
  it('returns DC-ALPHA-IEEE485-001 for the first IEEE485 doc on a project', async () => {
    const { db, first } = createMockDb();
    // 1st call → project_code SELECT; 2nd call → COUNT(*) SELECT
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 0 });

    const result = await generateDocNumber({
      db: db as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });

    expect(result.projectCode).toBe('DC-ALPHA');
    expect(result.seq).toBe(1);
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-001');
  });

  it('returns DC-ALPHA-IEEE485-002 when one IEEE485 already exists', async () => {
    const { db, first } = createMockDb();
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 1 });

    const result = await generateDocNumber({
      db: db as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });

    expect(result.seq).toBe(2);
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-002');
  });

  it('resets seq to 001 for a different docType on the same project', async () => {
    const { db, first } = createMockDb();
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 0 });

    const result = await generateDocNumber({
      db: db as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'H2VENT',
    });

    expect(result.docNumber).toBe('DC-ALPHA-H2VENT-001');
  });

  it('scopes both SELECTs by tenant_id (per-tenant isolation)', async () => {
    const { db, bind, first } = createMockDb();
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 0 });

    await generateDocNumber({
      db: db as never,
      tenantId: 'tenant-b',
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });

    // SELECT #1 (project_code) binds tenantId + projectId
    expect(bind).toHaveBeenNthCalledWith(1, PROJECT_ID, 'tenant-b');
    // SELECT #2 (COUNT) binds tenantId + projectId + docType
    expect(bind).toHaveBeenNthCalledWith(2, 'tenant-b', PROJECT_ID, 'IEEE485');
  });

  it('pads seq to 3 digits (seq 10 → 010, seq 100 → 100)', async () => {
    const { db, first } = createMockDb();
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 9 });
    const r1 = await generateDocNumber({
      db: db as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });
    expect(r1.docNumber).toBe('DC-ALPHA-IEEE485-010');

    const { db: db2, first: first2 } = createMockDb();
    first2
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 99 });
    const r2 = await generateDocNumber({
      db: db2 as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });
    expect(r2.docNumber).toBe('DC-ALPHA-IEEE485-100');
  });

  it('throws when project_code row is not found under (tenant_id, projectId)', async () => {
    const { db, first } = createMockDb();
    first.mockResolvedValueOnce(null);

    await expect(
      generateDocNumber({
        db: db as never,
        tenantId: TENANT,
        projectId: 'missing',
        docType: 'IEEE485',
      }),
    ).rejects.toThrow(/project.*not.*found|project_code/i);
  });

  it('uses SELECT COUNT(*) scoped by (tenant_id, project_id, doc_type)', async () => {
    const { db, prepare, first } = createMockDb();
    first
      .mockResolvedValueOnce({ project_code: 'DC-ALPHA' })
      .mockResolvedValueOnce({ n: 0 });

    await generateDocNumber({
      db: db as never,
      tenantId: TENANT,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
    });

    const countSql = prepare.mock.calls[1][0] as string;
    expect(countSql).toMatch(/COUNT\(\*\)/i);
    expect(countSql).toMatch(/tenant_id\s*=\s*\?/i);
    expect(countSql).toMatch(/project_id\s*=\s*\?/i);
    expect(countSql).toMatch(/doc_type\s*=\s*\?/i);
  });
});

describe('intToRevisionLetter', () => {
  it('maps 1 → A', () => {
    expect(intToRevisionLetter(1)).toBe('A');
  });
  it('maps 26 → Z', () => {
    expect(intToRevisionLetter(26)).toBe('Z');
  });
  it('maps 27 → AA', () => {
    expect(intToRevisionLetter(27)).toBe('AA');
  });
  it('maps 52 → AZ', () => {
    expect(intToRevisionLetter(52)).toBe('AZ');
  });
  it('maps 53 → BA', () => {
    expect(intToRevisionLetter(53)).toBe('BA');
  });
  it('maps 703 → AAA', () => {
    expect(intToRevisionLetter(703)).toBe('AAA');
  });
  it('throws on 0 or negative', () => {
    expect(() => intToRevisionLetter(0)).toThrow();
    expect(() => intToRevisionLetter(-1)).toThrow();
  });
});
