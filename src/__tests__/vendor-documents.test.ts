/**
 * fileVendorDocument primitive tests — EBATT-334 Sprint 1.
 *
 * Mocked D1 (SQL-prefix dispatch) + R2 (real uploadAndFinalize runs against a
 * stubbed bucket, so the SHA-256 is the genuine digest of the mocked bytes).
 * Covers spec §5 cases 1-5:
 *   1 Project-linked quote → one doc_register INSERT, SUPPLIER/S1, owner user_id,
 *     title carries the manufacturer name.
 *   2 Orphan quote (project_id NULL) → VendorDocError('no_project'); no R2 put,
 *     no doc_register INSERT.
 *   3 Dangling project_id (JOIN null, project_id non-null) →
 *     VendorDocError('project_not_found').
 *   4 Every VENDOR_UPLOAD_DOC_TYPES member ∈ DOC_TYPES_V2 (enum-drift guard).
 *   5 doc_versions INSERT at rev_number=1 carrying the SHA-256 of the bytes.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  fileVendorDocument,
  VendorDocError,
  VENDOR_UPLOAD_DOC_TYPES,
} from '@/lib/quotes/vendor-documents';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';

// --- R2 mock (content-addressed store) ---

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

interface DbState {
  rfqProjectRow?: unknown | null; // the JOIN result (null → orphan/dangling)
  orphanRow?: unknown | null; // the project_id re-select
  projectCodeRow?: unknown | null; // generateDocNumber's project_code
  countRow?: unknown | null; // generateDocNumber's COUNT(*)
  latestEventHashRows?: Array<unknown | null>; // per getLatestEventHash call
}

function createMockDb(state: DbState) {
  const callLog: Array<{
    sql: string;
    binds: unknown[];
    op: 'first' | 'run' | 'all';
  }> = [];
  let eventHashIdx = 0;

  const matchFirst = (sql: string): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/FROM quote_requests qr JOIN project_contexts pc/i.test(s)) {
      return state.rfqProjectRow ?? null;
    }
    if (/SELECT project_id FROM quote_requests WHERE id/i.test(s)) {
      return state.orphanRow ?? null;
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
    return null;
  };

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      first: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'first' });
        return Promise.resolve(matchFirst(sql));
      }),
      run: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'run' });
        return Promise.resolve({});
      }),
      all: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds, op: 'all' });
        return Promise.resolve({ results: [] });
      }),
    }),
  }));

  return { db: { prepare }, callLog };
}

// --- constants ---

const QUOTE_ID = 'rfq-001';
const PROJECT_ID = 'proj-001';
const TENANT = 'ebatt';
const OWNER = 'buyer-user-001';
const MANUFACTURER_ID = 42;
const MANUFACTURER_NAME = 'Acme Cells';
const FILE_BYTES = new TextEncoder().encode('vendor calc bytes')
  .buffer as ArrayBuffer;

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function baseParams(overrides: Partial<Parameters<typeof fileVendorDocument>[0]> = {}) {
  return {
    quoteRequestId: QUOTE_ID,
    manufacturerId: MANUFACTURER_ID,
    manufacturerName: MANUFACTURER_NAME,
    docType: 'VENDOR_CALC_IEEE485' as const,
    fileBytes: FILE_BYTES,
    filename: 'ieee485.pdf',
    fileType: 'application/pdf',
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('fileVendorDocument — happy path (case 1)', () => {
  it('inserts one SUPPLIER/S1 doc_register row owned by the project user with the manufacturer name in the title', async () => {
    const { db, callLog } = createMockDb({
      rfqProjectRow: {
        project_id: PROJECT_ID,
        tenant_id: TENANT,
        user_id: OWNER,
      },
      projectCodeRow: { project_code: 'DC-ALPHA' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();

    const result = await fileVendorDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams(),
    });

    expect(result.projectId).toBe(PROJECT_ID);
    expect(result.docNumber).toBe('DC-ALPHA-VENDOR_CALC_IEEE485-001');
    expect(result.docRegisterId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(result.docVersionId).toMatch(/^[0-9a-f-]{36}$/i);

    const docInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO doc_register\b/i.test(c.sql),
    );
    expect(docInserts).toHaveLength(1);
    expect(docInserts[0].sql).toMatch(/'SUPPLIER'/);
    expect(docInserts[0].sql).toMatch(/'S1'/);
    // binds: id, tenant_id, project_id, doc_number, title, doc_type, user_id
    const binds = docInserts[0].binds;
    expect(binds[4]).toContain(MANUFACTURER_NAME); // title
    expect(binds[6]).toBe(OWNER); // user_id = project owner
    expect(r2.put).toHaveBeenCalledTimes(1);
  });
});

describe('fileVendorDocument — orphan quote (case 2)', () => {
  it("throws VendorDocError('no_project') and performs no R2 put and no doc_register INSERT", async () => {
    const { db, callLog } = createMockDb({
      rfqProjectRow: null,
      orphanRow: { project_id: null },
    });
    const r2 = createMockR2();

    await expect(
      fileVendorDocument({ db: db as never, r2: r2 as never, ...baseParams() }),
    ).rejects.toMatchObject({
      name: 'VendorDocError',
      code: 'no_project',
    });

    expect(r2.put).not.toHaveBeenCalled();
    const docInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO doc_register\b/i.test(c.sql),
    );
    expect(docInserts).toHaveLength(0);
  });
});

describe('fileVendorDocument — dangling project (case 3)', () => {
  it("throws VendorDocError('project_not_found') when the JOIN misses but project_id is set", async () => {
    const { db } = createMockDb({
      rfqProjectRow: null,
      orphanRow: { project_id: 'proj-deleted' },
    });
    const r2 = createMockR2();

    await expect(
      fileVendorDocument({ db: db as never, r2: r2 as never, ...baseParams() }),
    ).rejects.toMatchObject({
      name: 'VendorDocError',
      code: 'project_not_found',
    });
    expect(r2.put).not.toHaveBeenCalled();
  });
});

describe('VENDOR_UPLOAD_DOC_TYPES enum-drift guard (case 4)', () => {
  it('every curated vendor upload type is a member of DOC_TYPES_V2', () => {
    const v2 = new Set<string>(DOC_TYPES_V2);
    for (const t of VENDOR_UPLOAD_DOC_TYPES) {
      expect(v2.has(t)).toBe(true);
    }
    // VendorDocError is thrown with a caller-facing code, not a bare Error.
    expect(new VendorDocError('no_project', 'x')).toBeInstanceOf(Error);
  });
});

describe('fileVendorDocument — doc_versions rev 1 + sha256 (case 5)', () => {
  it('inserts doc_versions at rev_number=1 carrying the SHA-256 of the bytes', async () => {
    const { db, callLog } = createMockDb({
      rfqProjectRow: {
        project_id: PROJECT_ID,
        tenant_id: TENANT,
        user_id: OWNER,
      },
      projectCodeRow: { project_code: 'DC-ALPHA' },
      countRow: { n: 0 },
      latestEventHashRows: [null, null],
    });
    const r2 = createMockR2();
    const expectedSha = await sha256Hex(FILE_BYTES);

    await fileVendorDocument({
      db: db as never,
      r2: r2 as never,
      ...baseParams(),
    });

    const versionInserts = callLog.filter(
      (c) => c.op === 'run' && /INSERT INTO doc_versions\b/i.test(c.sql),
    );
    expect(versionInserts).toHaveLength(1);
    // rev_number is the literal `1` in the VALUES clause.
    expect(versionInserts[0].sql).toMatch(/VALUES \(\?, \?, \?, 1, 'S1'/);
    // binds: id, tenant_id, doc_id, sha256, r2_key, file_size_bytes, filename, file_type, user_id
    expect(versionInserts[0].binds[3]).toBe(expectedSha);
    expect(r2.put).toHaveBeenCalledTimes(1);
    const [putKey] = r2.put.mock.calls[0];
    expect(putKey).toBe(`objects/${expectedSha}`);
  });
});
