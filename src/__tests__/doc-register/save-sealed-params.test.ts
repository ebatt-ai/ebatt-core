/**
 * EBATT-218 Sprint 1 — save-primitive sealed-params tests (T1–T5).
 *
 * T1: default (no new params) writes is_pro=0, sealed_externally=0, change_reason=NULL
 * T2: isPro:true sets is_pro=1
 * T3: sealedExternally:true sets sealed_externally=1
 * T4: changeReason:'note' sets change_reason='note'
 * T5: all three on new-doc branch
 *
 * Pro-upgrade / idempotency cases (T6–T9) live in
 * save-sealed-params-pro-upgrade.test.ts (EBATT-219 Sprint 1 split, FR-housekeep-3).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { saveGeneratedDocument } from '@/lib/doc-register/save';

// --- R2 mock ---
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

// --- D1 mock ---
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

function newDocState(): DbState {
  return {
    idempotencyRow: null,
    projectCodeRow: { project_code: 'TST-001' },
    countRow: { n: 0 },
    latestEventHashRows: [null, null],
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

/** Extract the INSERT INTO doc_versions call from the call log. */
function findInsertVersionCall(callLog: Array<{ sql: string; binds: unknown[] }>) {
  return callLog.find((c) => /INSERT INTO doc_versions/i.test(c.sql));
}

describe('saveGeneratedDocument — EBATT-218 sealed params', () => {
  it('T1: default (no new params) writes is_pro=0, sealed_externally=0, change_reason=null', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT,
      userId: USER,
      projectId: PROJECT,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
    });

    const insert = findInsertVersionCall(callLog);
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain('is_pro');
    expect(insert!.sql).toContain('sealed_externally');
    expect(insert!.sql).toContain('change_reason');
    // Bind order: ...userId, isPro, sealedExternally, changeReason
    const binds = insert!.binds;
    const len = binds.length;
    expect(binds[len - 3]).toBe(0);    // is_pro default
    expect(binds[len - 2]).toBe(0);    // sealed_externally default
    expect(binds[len - 1]).toBeNull(); // change_reason default
  });

  it('T2: isPro:true sets is_pro=1 in single INSERT', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT,
      userId: USER,
      projectId: PROJECT,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
      isPro: true,
    });

    const insert = findInsertVersionCall(callLog);
    const binds = insert!.binds;
    expect(binds[binds.length - 3]).toBe(1); // is_pro=1
  });

  it('T3: sealedExternally:true sets sealed_externally=1 in single INSERT', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT,
      userId: USER,
      projectId: PROJECT,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
      sealedExternally: true,
    });

    const insert = findInsertVersionCall(callLog);
    const binds = insert!.binds;
    expect(binds[binds.length - 2]).toBe(1); // sealed_externally=1
  });

  it('T4: changeReason sets change_reason in single INSERT', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT,
      userId: USER,
      projectId: PROJECT,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
      changeReason: 'Updated per RFI-042',
    });

    const insert = findInsertVersionCall(callLog);
    const binds = insert!.binds;
    expect(binds[binds.length - 1]).toBe('Updated per RFI-042');
  });

  it('T5: all three params on new-doc branch', async () => {
    const { db, callLog } = createDb(newDocState());
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT,
      userId: USER,
      projectId: PROJECT,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
      changeReason: 'PE-sealed version',
    });

    const insert = findInsertVersionCall(callLog);
    const binds = insert!.binds;
    expect(binds[binds.length - 3]).toBe(1);
    expect(binds[binds.length - 2]).toBe(1);
    expect(binds[binds.length - 1]).toBe('PE-sealed version');
  });
});
