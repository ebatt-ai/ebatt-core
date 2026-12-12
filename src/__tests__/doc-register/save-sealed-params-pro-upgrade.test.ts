/**
 * EBATT-219 Sprint 1 — save-primitive sealed-params, pro-upgrade/idempotency
 * cases (T6–T9). Split out of save-sealed-params.test.ts (FR-housekeep-3).
 * Mock scaffolding is intentionally duplicated; shared-helper consolidation
 * is deferred (spec §2.5).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { saveGeneratedDocument } from '@/lib/doc-register/save';

function createMockR2() {
  const store = new Map<string, ArrayBuffer>();
  return {
    put: vi.fn(async (key: string, data: ArrayBuffer) => {
      store.set(key, data);
      return { key };
    }),
    head: vi.fn(async (key: string) => (store.has(key) ? { key } : null)),
    delete: vi.fn(async () => {}),
    get: vi.fn(),
    _store: store,
  };
}
interface DbState {
  idempotencyRow?: unknown | null;
  parentRow?: unknown | null;
  projectCodeRow?: unknown | null;
  countRow?: unknown | null;
  latestEventHashRows?: Array<unknown | null>;
  /** EBATT-505: answers verifyProjectContextOwnership's SELECT. undefined → an
   *  owned row echoing the bound project id; null → not owned / absent. */
  ownerRow?: unknown | null;
}

function createDb(state: DbState) {
  const callLog: Array<{ sql: string; binds: unknown[]; op: string }> = [];
  let eventHashIdx = 0;

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/FROM doc_register r\s+JOIN doc_versions v/i.test(s)) return state.idempotencyRow ?? null;
    if (/SELECT id, tenant_id, user_id, project_id/i.test(s)) return state.parentRow ?? null;
    if (/SELECT project_code FROM project_contexts/i.test(s)) return state.projectCodeRow ?? null;
    if (/SELECT COUNT\(\*\)/i.test(s)) return state.countRow ?? { n: 0 };
    if (/SELECT event_hash FROM revision_events/i.test(s)) {
      const row = state.latestEventHashRows?.[eventHashIdx] ?? null;
      eventHashIdx++;
      return row;
    }
    // EBATT-505: the ownership SELECT issued by verifyProjectContextOwnership
    // (src/lib/doc-register/ownership.ts). saveGeneratedDocument now issues it first.
    // Echoes binds[0] (the projectId) so a gate cannot pass on a constant row.
    if (/SELECT pc\.id FROM project_contexts pc WHERE pc\.id = \? AND pc\.tenant_id = \? AND \(pc\.user_id = \?\)/i.test(s)) {
      return state.ownerRow !== undefined ? state.ownerRow : { id: binds[0] };
    }
    return null;
  };

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      first: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'first' });
        return Promise.resolve(matchFirst(sql, binds));
      }),
      all: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'all' });
        return Promise.resolve({ results: [] });
      }),
      run: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'run' });
        return Promise.resolve({});
      }),
    }),
  }));

  return {
    db: { prepare, batch: vi.fn().mockResolvedValue([]), exec: vi.fn() },
    callLog,
  };
}
const TENANT = 'tenant-a';
const USER = 'user-001';
const PROJECT = 'proj-001';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 test').buffer as ArrayBuffer;
const baseParams = {
  tenantId: TENANT,
  userId: USER,
  projectId: PROJECT,
  docType: 'IEEE485' as const,
  pdfBytes: PDF_BYTES,
};

function newDocState(): DbState {
  return {
    idempotencyRow: null,
    projectCodeRow: { project_code: 'TST-001' },
    countRow: { n: 0 },
    latestEventHashRows: [null, null],
  };
}

function proUpgradeState(): DbState {
  return {
    idempotencyRow: null,
    parentRow: {
      id: 'parent-doc-id',
      tenant_id: TENANT,
      user_id: USER,
      project_id: PROJECT,
      doc_type: 'IEEE485',
      doc_number: 'TST-001-IEEE485-001',
      current_rev: 1,
    },
    latestEventHashRows: [null],
  };
}
afterEach(() => {
  vi.clearAllMocks();
});

const findInsertVersionCall = (log: Array<{ sql: string; binds: unknown[] }>) =>
  log.find((c) => /INSERT INTO doc_versions/i.test(c.sql));
const findUpdateVersionCalls = (log: Array<{ sql: string; binds: unknown[] }>) =>
  log.filter((c) => /UPDATE doc_versions/i.test(c.sql));
describe('saveGeneratedDocument — EBATT-218 sealed params (pro-upgrade/idempotency)', () => {
  it('T6: all three params on pro-upgrade branch with parent validation', async () => {
    const { db, callLog } = createDb(proUpgradeState());
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams,
      status: 'S3',
      isProUpgrade: true,
      parentDocRegisterId: 'parent-doc-id',
      isPro: true,
      sealedExternally: true,
      changeReason: 'Sealed upload',
    });

    expect(result.revisionLetter).toBe('B');
    expect(result.docNumber).toBe('TST-001-IEEE485-001');

    const insert = findInsertVersionCall(callLog);
    const binds = insert!.binds;
    expect(binds[binds.length - 3]).toBe(1);
    expect(binds[binds.length - 2]).toBe(1);
    expect(binds[binds.length - 1]).toBe('Sealed upload');
  });

  it('T7: idempotency-hit ignores the new params (returns pre-existing row)', async () => {
    const sha = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', PDF_BYTES)),
    )
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const { db, callLog } = createDb({
      idempotencyRow: {
        doc_register_id: 'existing-doc',
        doc_version_id: 'existing-ver',
        rev_number: 1,
        sha256: sha,
        current_rev: 1,
        doc_number: 'TST-001-IEEE485-001',
      },
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
      changeReason: 'Should be ignored',
    });

    expect(result.docVersionId).toBe('existing-ver');
    expect(r2.put).not.toHaveBeenCalled();
    expect(findInsertVersionCall(callLog)).toBeUndefined();
  });

  it('T8: no UPDATE doc_versions statement recorded (regression against EBATT-217)', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
    });

    expect(findUpdateVersionCalls(callLog)).toHaveLength(0);
  });

  it('T9: upload-sealed route shape — INSERT contains all 3 columns, no follow-up UPDATE', async () => {
    const { db, callLog } = createDb(proUpgradeState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams,
      status: 'S3',
      isProUpgrade: true,
      parentDocRegisterId: 'parent-doc-id',
      isPro: true,
      sealedExternally: true,
    });

    const insert = findInsertVersionCall(callLog);
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('is_pro');
    expect(insert!.sql).toContain('sealed_externally');
    expect(insert!.sql).toContain('change_reason');

    const binds = insert!.binds;
    expect(binds[binds.length - 3]).toBe(1);
    expect(binds[binds.length - 2]).toBe(1);
    expect(binds[binds.length - 1]).toBeNull();

    expect(findUpdateVersionCalls(callLog)).toHaveLength(0);
  });
});
