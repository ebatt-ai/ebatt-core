/**
 * Save primitive — branch 3c "revise the current document of the type" (EBATT-561 / #1263).
 *
 *   R1 reviseExisting + a current doc → same doc id/number, Rev B, no doc_register INSERT
 *   R2 reviseExisting + no current doc → branch 3b (new number, Rev A)
 *   R3 the lookup is owner-scoped, excludes S5, orders by updated_at
 *   R4 flag absent → the lookup is never issued (AI tool / drawings / packages unchanged)
 *   R5 an explicit pro-upgrade parent wins over reviseExisting
 *   R6 the step-0 ownership gate runs before any doc_register statement
 *   R7 the revise path writes VERSION_CREATED only, never DOC_CREATED
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  saveGeneratedDocument,
  ProjectAccessDeniedError,
  type SaveGeneratedDocumentParams,
} from '@/lib/doc-register/save';

// --- R2 mock ---

function createMockR2() {
  return {
    put: vi.fn(async (key: string) => ({ key })),
    head: vi.fn(async () => null),
    delete: vi.fn(async () => undefined),
    get: vi.fn(),
  };
}

// --- D1 mock (SQL-pattern dispatch, compact copy of save-primitive.test.ts) ---

interface DbState {
  /** undefined → owned (echoes the bound project id); null → not owned. */
  ownerRow?: unknown | null;
  parentRow?: unknown | null;
  currentRow?: unknown | null;
}

interface Call {
  sql: string;
  binds: unknown[];
  op: 'first' | 'run';
}

const LOOKUP_RE = /SELECT id, doc_number, current_rev\s+FROM doc_register/i;

function createDb(state: DbState) {
  const callLog: Call[] = [];

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/SELECT pc\.id FROM project_contexts pc WHERE pc\.id = \? AND pc\.tenant_id = \? AND \(pc\.user_id = \?\)/i.test(s)) {
      return state.ownerRow !== undefined ? state.ownerRow : { id: binds[0] };
    }
    if (LOOKUP_RE.test(s)) return state.currentRow ?? null;
    if (/SELECT id, tenant_id, user_id, project_id, doc_type, doc_number, current_rev\s+FROM doc_register/i.test(s)) {
      return state.parentRow ?? null;
    }
    if (/SELECT project_code FROM project_contexts/i.test(s)) return { project_code: 'E2E' };
    if (/SELECT COUNT\(\*\)/i.test(s)) return { n: 0 };
    return null;
  };

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      first: vi.fn(async () => {
        callLog.push({ sql, binds, op: 'first' });
        return matchFirst(sql, binds);
      }),
      run: vi.fn(async () => {
        callLog.push({ sql, binds, op: 'run' });
        return {};
      }),
    }),
  }));

  return { db: { prepare, batch: vi.fn(), exec: vi.fn() }, callLog };
}

// --- constants + helpers ---

const TENANT = 'tenant-561';
const USER = 'user-561';
const PROJECT = 'proj-561';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 ebatt-561').buffer as ArrayBuffer;
const CURRENT = { id: 'doc-1', doc_number: 'E2E-IEEE485-001', current_rev: 1 };

function save(
  db: unknown,
  extra: Partial<SaveGeneratedDocumentParams>,
): ReturnType<typeof saveGeneratedDocument> {
  return saveGeneratedDocument({
    db: db as never,
    r2: createMockR2() as never,
    tenantId: TENANT,
    userId: USER,
    projectId: PROJECT,
    docType: 'IEEE485',
    pdfBytes: PDF_BYTES,
    status: 'S0',
    ...extra,
  });
}

const lookupCalls = (log: Call[]): Call[] => log.filter((c) => LOOKUP_RE.test(c.sql));
const runsMatching = (log: Call[], re: RegExp): Call[] =>
  log.filter((c) => c.op === 'run' && re.test(c.sql));

afterEach(() => {
  vi.clearAllMocks();
});

describe('saveGeneratedDocument — branch 3c reviseExisting (#1263)', () => {
  it('R1: should file revision B on the current document when reviseExisting is set', async () => {
    const { db, callLog } = createDb({ currentRow: CURRENT });

    const result = await save(db, { reviseExisting: true });

    expect(result.docRegisterId).toBe('doc-1');
    expect(result.docNumber).toBe('E2E-IEEE485-001');
    expect(result.revisionLetter).toBe('B');
    expect(runsMatching(callLog, /INSERT INTO doc_register/i)).toHaveLength(0);
    const [version] = runsMatching(callLog, /INSERT INTO doc_versions/i);
    expect(version.binds[2]).toBe('doc-1');
    expect(version.binds[3]).toBe(2);
    const [head] = runsMatching(callLog, /UPDATE doc_register/i);
    expect(head.binds).toEqual([2, 'S0', 'doc-1', TENANT]);
  });

  it('R2: should file a new document at Rev A when no current document exists', async () => {
    const { db, callLog } = createDb({ currentRow: null });

    const result = await save(db, { reviseExisting: true });

    expect(result.docNumber).toBe('E2E-IEEE485-001');
    expect(result.revisionLetter).toBe('A');
    expect(runsMatching(callLog, /INSERT INTO doc_register/i)).toHaveLength(1);
  });

  it('R3: should scope the lookup to tenant, project, docType and owner, excluding S5', async () => {
    const { db, callLog } = createDb({ currentRow: CURRENT });

    await save(db, { reviseExisting: true });

    const lookups = lookupCalls(callLog);
    expect(lookups).toHaveLength(1);
    const sql = lookups[0].sql.replace(/\s+/g, ' ');
    expect(sql).toContain(
      'WHERE tenant_id = ? AND project_id = ? AND doc_type = ? AND user_id = ?',
    );
    expect(sql).toContain("current_status != 'S5'");
    expect(sql).toContain('ORDER BY updated_at DESC, doc_number DESC');
    expect(sql).toContain('LIMIT 1');
    expect(lookups[0].binds).toEqual([TENANT, PROJECT, 'IEEE485', USER]);
  });

  it('R4: should never issue the lookup when reviseExisting is absent', async () => {
    const { db, callLog } = createDb({ currentRow: CURRENT });

    const result = await save(db, {});

    expect(lookupCalls(callLog)).toHaveLength(0);
    expect(result.revisionLetter).toBe('A');
    expect(runsMatching(callLog, /INSERT INTO doc_register/i)).toHaveLength(1);
  });

  it('R5: should use the explicit pro-upgrade parent over the current document', async () => {
    const { db, callLog } = createDb({
      currentRow: CURRENT,
      parentRow: {
        id: 'p-1',
        tenant_id: TENANT,
        user_id: USER,
        project_id: PROJECT,
        doc_type: 'IEEE485',
        doc_number: 'E2E-IEEE485-002',
        current_rev: 1,
      },
    });

    const result = await save(db, {
      isProUpgrade: true,
      parentDocRegisterId: 'p-1',
      reviseExisting: true,
    });

    expect(result.docRegisterId).toBe('p-1');
    expect(result.revisionLetter).toBe('B');
    expect(lookupCalls(callLog)).toHaveLength(0);
  });

  it('R6: should reject a non-owner before any doc_register statement', async () => {
    const { db, callLog } = createDb({ ownerRow: null, currentRow: CURRENT });

    await expect(save(db, { reviseExisting: true })).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog.filter((c) => /doc_register/i.test(c.sql))).toHaveLength(0);
  });

  it('R7: should write VERSION_CREATED and no DOC_CREATED on the revise path', async () => {
    const { db, callLog } = createDb({ currentRow: CURRENT });

    await save(db, { reviseExisting: true });

    const events = runsMatching(callLog, /INSERT INTO revision_events/i);
    expect(events).toHaveLength(1);
    expect(events[0].sql).toContain("'VERSION_CREATED'");
    expect(events.some((e) => e.sql.includes("'DOC_CREATED'"))).toBe(false);
  });
});
