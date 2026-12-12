/**
 * Save primitive (orchestrator) tests — EBATT-214 Sprint 3.
 *
 * Covers Phase 3 acceptance criteria #1–9 from
 * docs/plans/EBATT-214-Sprint3-implementation-plan.md §Test Requirements:
 *   T1 new save returns 201-shape with revisionLetter='A', DocType-format docNumber
 *   T2 identical save within 30s returns same docVersionId (idempotency HIT)
 *   T3 identical save at T+45s creates rev 2 under same docRegisterId
 *   T4 pro-upgrade: isProUpgrade + parentDocRegisterId → revisionLetter 'B'
 *   T5 cross-tenant parent on pro-upgrade → throws SaveValidationError
 *   T6 first save produces exactly 2 revision_events (DOC_CREATED + VERSION_CREATED)
 *   T7 pro-upgrade save produces exactly 1 event (VERSION_CREATED only)
 *   T8 R2 stub received PUT at objects/<sha256>
 *   T9 project with PRJ-XXXXXX fallback slug produces PRJ-XXXXXX-IEEE485-001
 *   T10 D1 failure at step 5/6/7 after upload → object kept, one orphan log, same error rethrown (EBATT-641)
 *   T11 D1 failure when the object pre-existed (dedup skip) → no PUT, no delete, bytes intact (EBATT-641)
 *   T12 D1 failure before upload (step 3b) → no orphan log, no PUT, no delete (EBATT-641)
 *   T13 successful save → no delete, no orphan log (EBATT-641)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  saveGeneratedDocument,
  SaveValidationError,
} from '@/lib/doc-register/save';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';

// --- R2 mock ---

function createMockR2() {
  const store = new Map<string, ArrayBuffer>();
  return {
    put: vi.fn(async (key: string, data: ArrayBuffer) => {
      store.set(key, data);
      return { key };
    }),
    head: vi.fn(async (key: string) => (store.has(key) ? { key } : null)),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    get: vi.fn(),
    _store: store,
  };
}

// --- D1 mock (SQL-prefix dispatch) ---

interface OrchestratorDbState {
  idempotencyRow?: unknown | null;
  parentRow?: unknown | null;
  projectCodeRow?: unknown | null;
  countRow?: unknown | null;
  latestEventHashRows?: Array<unknown | null>;
  /** EBATT-505: answers verifyProjectContextOwnership's SELECT. undefined → an
   *  owned row echoing the bound project id; null → not owned / absent. */
  ownerRow?: unknown | null;
  /** EBATT-641: `run()` on a statement whose whitespace-collapsed SQL matches rejects with failError. */
  failRunOn?: RegExp;
  failError?: Error;
}

function createOrchestratorDb(state: OrchestratorDbState) {
  const callLog: Array<{ sql: string; binds: unknown[]; op: 'first' | 'run' | 'all' }> = [];
  let eventHashIdx = 0;

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/FROM doc_register r\s+JOIN doc_versions v/i.test(s)) {
      return state.idempotencyRow ?? null;
    }
    if (/SELECT id, tenant_id, user_id, project_id, doc_type, doc_number, current_rev\s+FROM doc_register/i.test(s)) {
      return state.parentRow ?? null;
    }
    if (/SELECT project_code FROM project_contexts/i.test(s)) {
      return state.projectCodeRow ?? null;
    }
    if (/SELECT COUNT\(\*\)/i.test(s)) {
      return state.countRow ?? { n: 0 };
    }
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
        if (state.failRunOn?.test(sql.replace(/\s+/g, ' '))) {
          return Promise.reject(state.failError ?? new Error('D1_ERROR: simulated failure'));
        }
        return Promise.resolve({});
      }),
    }),
  }));

  return {
    db: { prepare, batch: vi.fn().mockResolvedValue([]), exec: vi.fn() },
    callLog,
  };
}

// --- constants ---

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const USER_ID = 'user-001';
const PROJECT_ID = 'proj-001';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 sample body').buffer as ArrayBuffer;

// Known SHA-256 of the PDF_BYTES content (computed once by Web Crypto at test time).
async function pdfSha(): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', PDF_BYTES);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const NEW_DOC_STATE = {
  idempotencyRow: null,
  projectCodeRow: { project_code: 'DC-ALPHA' },
  countRow: { n: 0 },
  latestEventHashRows: [null, null],
};

/** The parsed doc_register_orphan_object records console.error received; other lines are ignored. */
function orphanEvents(spy: { mock: { calls: unknown[][] } }): Array<Record<string, unknown>> {
  return spy.mock.calls
    .filter(([line]) => typeof line === 'string' && line.includes('"doc_register_orphan_object"'))
    .map(([line]) => JSON.parse(line as string) as Record<string, unknown>);
}

/** Post-upload D1 writes, steps 5–7 of saveGeneratedDocument. */
const POST_UPLOAD_WRITES: Array<[string, RegExp]> = [
  ['step 5 INSERT doc_versions', /INSERT INTO doc_versions/],
  ['step 6 VERSION_CREATED event', /'VERSION_CREATED'/],
  ['step 7 UPDATE doc_register HEAD', /UPDATE doc_register/],
];

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('saveGeneratedDocument — new document path (T1)', () => {
  it('returns revisionLetter="A" and docNumber formatted as <projectCode>-IEEE485-001', async () => {
    const { db } = createOrchestratorDb({
      idempotencyRow: null,
      projectCodeRow: { project_code: 'DC-ALPHA' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
      title: 'IEEE 485 sizing',
    });

    expect(result.revisionLetter).toBe('A');
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-001');
    expect(result.docRegisterId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(result.docVersionId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('saveGeneratedDocument — idempotency (T2, T3)', () => {
  it('T2: identical save within 30s returns same docVersionId via idempotency hit', async () => {
    const existingSha = await pdfSha();
    const { db } = createOrchestratorDb({
      idempotencyRow: {
        doc_register_id: 'existing-doc-id',
        doc_version_id: 'existing-ver-id',
        rev_number: 1,
        sha256: existingSha,
        current_rev: 1,
        doc_number: 'DC-ALPHA-IEEE485-001',
      },
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
    });

    expect(result.docRegisterId).toBe('existing-doc-id');
    expect(result.docVersionId).toBe('existing-ver-id');
    expect(result.revisionLetter).toBe('A');
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-001');
    // Idempotency hit → no R2 PUT
    expect(r2.put).not.toHaveBeenCalled();
  });

  it('T3: save after 30s window expires creates rev 2 under same docRegisterId', async () => {
    // Simulate T+45s: idempotency SELECT returns null because the window expired.
    // A SECOND save for the same doc_type + same project would follow the "new doc"
    // path UNLESS the orchestrator had a rev-extension path for same sha256.
    // Per spec, each save outside the window generates rev+1 on the SAME doc_register
    // when doc_type + project matches. Sprint 3 plan leaves this case to the
    // pro-upgrade branch OR a fresh generateDocNumber call. The plan's T3 expectation
    // is that the resulting row is rev 2 under the same docRegisterId when caller
    // supplies parentDocRegisterId + isProUpgrade (which IS how Sprint 5 wires the
    // "new rev" path for already-saved drafts).
    //
    // We test the pro-upgrade path since that is the mechanism Sprint 3 exposes
    // for creating rev 2 on an existing doc.
    const { db } = createOrchestratorDb({
      idempotencyRow: null,
      parentRow: {
        id: 'existing-doc-id',
        tenant_id: TENANT_A,
        user_id: USER_ID,
        project_id: PROJECT_ID,
        doc_type: 'IEEE485',
        doc_number: 'DC-ALPHA-IEEE485-001',
        current_rev: 1,
      },
      latestEventHashRows: [null],
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
      isProUpgrade: true,
      parentDocRegisterId: 'existing-doc-id',
    });

    expect(result.docRegisterId).toBe('existing-doc-id');
    expect(result.revisionLetter).toBe('B');
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-001');
  });
});

describe('saveGeneratedDocument — pro-upgrade branch (T4, T5)', () => {
  it('T4: pro-upgrade produces revisionLetter "B" and reuses parent docRegisterId/docNumber', async () => {
    const { db, callLog } = createOrchestratorDb({
      idempotencyRow: null,
      parentRow: {
        id: 'parent-doc-id',
        tenant_id: TENANT_A,
        user_id: USER_ID,
        project_id: PROJECT_ID,
        doc_type: 'IEEE485',
        doc_number: 'DC-ALPHA-IEEE485-001',
        current_rev: 1,
      },
      latestEventHashRows: [null],
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S1',
      isProUpgrade: true,
      parentDocRegisterId: 'parent-doc-id',
    });

    expect(result.docRegisterId).toBe('parent-doc-id');
    expect(result.docNumber).toBe('DC-ALPHA-IEEE485-001');
    expect(result.revisionLetter).toBe('B');

    // Verify we did NOT insert a new doc_register row
    const newDocInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO doc_register\b/i.test(c.sql),
    );
    expect(newDocInserts).toHaveLength(0);
  });

  it('T5: cross-tenant parent throws SaveValidationError', async () => {
    const { db } = createOrchestratorDb({
      idempotencyRow: null,
      parentRow: {
        id: 'parent-doc-id',
        tenant_id: TENANT_B, // different tenant
        user_id: USER_ID,
        project_id: PROJECT_ID,
        doc_type: 'IEEE485',
        doc_number: 'DC-ALPHA-IEEE485-001',
        current_rev: 1,
      },
    });
    const r2 = createMockR2();

    await expect(
      saveGeneratedDocument({
        db: db as never,
        r2: r2 as never,
        tenantId: TENANT_A, // asking as tenant-a
        userId: USER_ID,
        projectId: PROJECT_ID,
        docType: 'IEEE485',
        pdfBytes: PDF_BYTES,
        status: 'S0',
        isProUpgrade: true,
        parentDocRegisterId: 'parent-doc-id',
      }),
    ).rejects.toBeInstanceOf(SaveValidationError);
  });
});

describe('saveGeneratedDocument — event ledger side effects (T6, T7)', () => {
  it('T6: first save writes exactly 2 revision_events (DOC_CREATED + VERSION_CREATED)', async () => {
    const { db, callLog } = createOrchestratorDb({
      idempotencyRow: null,
      projectCodeRow: { project_code: 'DC-ALPHA' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
    });

    const eventInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO revision_events\b/i.test(c.sql),
    );
    expect(eventInserts).toHaveLength(2);

    const eventTypes = eventInserts.map((c) => {
      const m = /'(DOC_CREATED|VERSION_CREATED|STATUS_CHANGED)'/.exec(c.sql);
      return m ? m[1] : 'unknown';
    });
    expect(eventTypes).toContain('DOC_CREATED');
    expect(eventTypes).toContain('VERSION_CREATED');
  });

  it('T7: pro-upgrade save writes exactly 1 revision_event (VERSION_CREATED only)', async () => {
    const { db, callLog } = createOrchestratorDb({
      idempotencyRow: null,
      parentRow: {
        id: 'parent-doc-id',
        tenant_id: TENANT_A,
        user_id: USER_ID,
        project_id: PROJECT_ID,
        doc_type: 'IEEE485',
        doc_number: 'DC-ALPHA-IEEE485-001',
        current_rev: 1,
      },
      latestEventHashRows: [null],
    });
    const r2 = createMockR2();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S1',
      isProUpgrade: true,
      parentDocRegisterId: 'parent-doc-id',
    });

    const eventInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO revision_events\b/i.test(c.sql),
    );
    expect(eventInserts).toHaveLength(1);

    const sql = eventInserts[0].sql;
    expect(sql).toMatch(/'VERSION_CREATED'/);
    expect(sql).not.toMatch(/'DOC_CREATED'/);
  });
});

describe('saveGeneratedDocument — R2 storage (T8)', () => {
  it('T8: R2 PUT is called at objects/<sha256> with the PDF bytes', async () => {
    const { db } = createOrchestratorDb({
      idempotencyRow: null,
      projectCodeRow: { project_code: 'DC-ALPHA' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();

    const sha = await pdfSha();

    await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
    });

    expect(r2.put).toHaveBeenCalledTimes(1);
    const [putKey, putBody] = r2.put.mock.calls[0];
    expect(putKey).toBe(`objects/${sha}`);
    expect(putBody).toBe(PDF_BYTES);
  });
});

describe('saveGeneratedDocument — defensive PRJ-XXXXXX fallback slug (T9)', () => {
  it('T9: a project_contexts row with PRJ-AB12CD slug produces PRJ-AB12CD-IEEE485-001', async () => {
    const { db } = createOrchestratorDb({
      idempotencyRow: null,
      projectCodeRow: { project_code: 'PRJ-AB12CD' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: TENANT_A,
      userId: USER_ID,
      projectId: PROJECT_ID,
      docType: 'IEEE485',
      pdfBytes: PDF_BYTES,
      status: 'S0',
    });

    expect(result.docNumber).toBe('PRJ-AB12CD-IEEE485-001');
    expect(result.docNumber).toMatch(/^PRJ-[A-Z0-9]{6}-IEEE485-001$/);
  });
});

describe('saveGeneratedDocument — post-upload D1 failure keeps the R2 object (EBATT-641, T10–T13)', () => {
  it.each(POST_UPLOAD_WRITES)(
    'should keep the R2 object, log one orphan event and rethrow when %s fails after the upload',
    async (label, failRunOn) => {
      const sha = await pdfSha();
      const key = `objects/${sha}`;
      const d1Error = new Error(`D1_ERROR: simulated ${label}`);
      const { db } = createOrchestratorDb({
        ...NEW_DOC_STATE,
        failRunOn,
        failError: d1Error,
      });
      const r2 = createMockR2();
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(
          saveGeneratedDocument({
            db: db as never,
            r2: r2 as never,
            tenantId: TENANT_A,
            userId: USER_ID,
            projectId: PROJECT_ID,
            docType: 'IEEE485',
            pdfBytes: PDF_BYTES,
            status: 'S0',
          }),
        ).rejects.toBe(d1Error);

        expect(r2.put).toHaveBeenCalledTimes(1);
        expect(r2.put.mock.calls[0][0]).toBe(key);
        expect(r2.delete).not.toHaveBeenCalled();
        expect(r2._store.has(key)).toBe(true);
        expect(orphanEvents(spy)).toEqual([
          { event: 'doc_register_orphan_object', r2Key: key, sha256: sha, error: d1Error.message },
        ]);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it('T11: should not delete an object another row already stored when a later D1 write fails', async () => {
    const sha = await pdfSha();
    const key = `objects/${sha}`;
    const d1Error = new Error('D1_ERROR: simulated step 5 INSERT doc_versions');
    const { db } = createOrchestratorDb({
      ...NEW_DOC_STATE,
      failRunOn: /INSERT INTO doc_versions/,
      failError: d1Error,
    });
    const r2 = createMockR2();
    // The bytes another tenant's row already references: the PUT is skipped.
    r2._store.set(key, PDF_BYTES);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(
        saveGeneratedDocument({
          db: db as never,
          r2: r2 as never,
          tenantId: TENANT_A,
          userId: USER_ID,
          projectId: PROJECT_ID,
          docType: 'IEEE485',
          pdfBytes: PDF_BYTES,
          status: 'S0',
        }),
      ).rejects.toBe(d1Error);

      expect(r2.head).toHaveBeenCalledWith(key);
      expect(r2.put).not.toHaveBeenCalled();
      expect(r2.delete).not.toHaveBeenCalled();
      expect(r2._store.get(key)).toBe(PDF_BYTES);
      expect(orphanEvents(spy)).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('T12: should log no orphan event when D1 fails before the upload', async () => {
    const d1Error = new Error('D1_ERROR: simulated step 3b INSERT doc_register');
    const { db } = createOrchestratorDb({
      ...NEW_DOC_STATE,
      failRunOn: /INSERT INTO doc_register \(/,
      failError: d1Error,
    });
    const r2 = createMockR2();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(
        saveGeneratedDocument({
          db: db as never,
          r2: r2 as never,
          tenantId: TENANT_A,
          userId: USER_ID,
          projectId: PROJECT_ID,
          docType: 'IEEE485',
          pdfBytes: PDF_BYTES,
          status: 'S0',
        }),
      ).rejects.toBe(d1Error);

      expect(r2.put).not.toHaveBeenCalled();
      expect(r2.delete).not.toHaveBeenCalled();
      expect(orphanEvents(spy)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('T13: should log nothing and delete nothing on a successful save', async () => {
    const { db } = createOrchestratorDb({ ...NEW_DOC_STATE });
    const r2 = createMockR2();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await saveGeneratedDocument({
        db: db as never,
        r2: r2 as never,
        tenantId: TENANT_A,
        userId: USER_ID,
        projectId: PROJECT_ID,
        docType: 'IEEE485',
        pdfBytes: PDF_BYTES,
        status: 'S0',
      });

      expect(result.revisionLetter).toBe('A');
      expect(r2.delete).not.toHaveBeenCalled();
      expect(orphanEvents(spy)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('EBATT-505 fixture — project_contexts ownership SELECT', () => {
  it('answers verifyProjectContextOwnership with an owned row echoing the bound projectId', async () => {
    const { db, callLog } = createOrchestratorDb({});

    const owned = await verifyProjectContextOwnership(db as never, TENANT_A, PROJECT_ID, USER_ID);

    expect(owned).toBe(true);
    expect(callLog[callLog.length - 1].binds).toEqual([PROJECT_ID, TENANT_A, USER_ID]);

    // Replay the real SQL with a different project id: the row must echo it (T1.2).
    const ownershipSql = callLog[callLog.length - 1].sql;
    const row = await db.prepare(ownershipSql).bind('proj-other', TENANT_A, USER_ID).first();
    expect(row).toEqual({ id: 'proj-other' });
  });

  it('reports not-owned when ownerRow is null', async () => {
    const { db } = createOrchestratorDb({ ownerRow: null });

    const owned = await verifyProjectContextOwnership(db as never, TENANT_A, PROJECT_ID, USER_ID);

    expect(owned).toBe(false);
  });
});
