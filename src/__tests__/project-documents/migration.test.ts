/**
 * migrateLegacyUploadsToDocRegister tests — EBATT-219 Sprint 3 (FR-arch-3).
 *
 * Acceptance gate (docs/plans/EBATT-219-sprint3-implementation-plan.md §Test
 * requirements / SPEC §5 Sprint 3):
 *   T1 dryRun=true counts but performs no writes (no db.batch calls)
 *   T2 single resolvable row → { scanned:1, migrated:1, skipped:0, errors:[] }
 *   T3 R2 object missing → errors[0].reason === 'r2_object_missing', migrated:0
 *   T4 idempotent: a row already carrying superseded_by_doc_register_id is
 *      skipped (skipped:1, migrated:0, no batch)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { migrateLegacyUploadsToDocRegister } from '@/lib/project-documents/migration';

interface LegacyRow {
  id: string;
  user_id: string;
  workflow_id: string | null;
  filename: string;
  file_type: string;
  r2_key: string;
  file_size_bytes: number;
  superseded_by_doc_register_id: string | null;
}

interface DbFixture {
  uploads: LegacyRow[];
  /** user_id → tenant_id (absent → tenant_unresolvable). */
  tenants?: Record<string, string>;
  /** valid project_workflows ids. */
  projects?: string[];
}

// --- D1 mock (SQL-prefix dispatch, mirrors save-primitive.test.ts style) ---

function createDb(fx: DbFixture) {
  const batchCalls: unknown[][] = [];

  const tenants = fx.tenants ?? {};
  const projects = new Set(fx.projects ?? []);

  const firstFor = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/FROM users WHERE id/i.test(s)) {
      const tid = tenants[binds[0] as string];
      return tid ? { tenant_id: tid } : null;
    }
    if (/FROM project_workflows WHERE id/i.test(s)) {
      return projects.has(binds[0] as string) ? { id: binds[0] } : null;
    }
    return null;
  };

  const prepare = vi.fn((sql: string) => {
    const stmt = {
      _binds: [] as unknown[],
      bind(...binds: unknown[]) {
        this._binds = binds;
        return this;
      },
      first: vi.fn(function (this: { _binds: unknown[] }) {
        return Promise.resolve(firstFor(sql, this._binds));
      }),
      all: vi.fn(() => {
        if (/FROM project_document_uploads/i.test(sql)) {
          return Promise.resolve({ results: fx.uploads, success: true });
        }
        return Promise.resolve({ results: [], success: true });
      }),
      run: vi.fn(() => Promise.resolve({ success: true })),
    };
    return stmt;
  });

  const db = {
    prepare,
    batch: vi.fn((statements: unknown[]) => {
      batchCalls.push(statements);
      return Promise.resolve(statements.map(() => ({ success: true })));
    }),
    exec: vi.fn(),
  };

  return { db: db as any, batchCalls, prepare };
}

// --- R2 mock ---

function createR2(present: Record<string, ArrayBuffer> = {}) {
  return {
    get: vi.fn(async (key: string) => {
      if (!(key in present)) return null;
      return { arrayBuffer: async () => present[key] };
    }),
    put: vi.fn(),
    head: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
  } as any;
}

const PDF = new TextEncoder().encode('%PDF-1.7 legacy datasheet').buffer as ArrayBuffer;

function legacyRow(over: Partial<LegacyRow> = {}): LegacyRow {
  return {
    id: 'upload-1',
    user_id: 'user-1',
    workflow_id: 'proj-1',
    filename: 'datasheet.pdf',
    file_type: 'application/pdf',
    r2_key: 'objects/legacy-1',
    file_size_bytes: 1234,
    superseded_by_doc_register_id: null,
    ...over,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('migrateLegacyUploadsToDocRegister', () => {
  it('T1: dryRun=true counts rows but performs no writes', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow()],
      tenants: { 'user-1': 'tenant-a' },
      projects: ['proj-1'],
    });
    const r2 = createR2({ 'objects/legacy-1': PDF });

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.scanned).toBe(1);
    expect(result.migrated).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(batchCalls).toHaveLength(0);
    expect(r2.get).not.toHaveBeenCalled();
  });

  it('T2: single resolvable row migrates with a 3-statement batch', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow()],
      tenants: { 'user-1': 'tenant-a' },
      projects: ['proj-1'],
    });
    const r2 = createR2({ 'objects/legacy-1': PDF });

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: false });

    expect(result.scanned).toBe(1);
    expect(result.migrated).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(batchCalls).toHaveLength(1);
    expect(batchCalls[0]).toHaveLength(3); // doc_register + doc_versions + UPDATE legacy
  });

  it('T3: missing R2 object yields r2_object_missing and no write', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow()],
      tenants: { 'user-1': 'tenant-a' },
      projects: ['proj-1'],
    });
    const r2 = createR2({}); // object absent

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: false });

    expect(result.scanned).toBe(1);
    expect(result.migrated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ uploadId: 'upload-1', reason: 'r2_object_missing' });
    expect(batchCalls).toHaveLength(0);
  });

  it('T4: already-superseded row is skipped (idempotent re-run)', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow({ superseded_by_doc_register_id: 'doc-existing' })],
      tenants: { 'user-1': 'tenant-a' },
      projects: ['proj-1'],
    });
    const r2 = createR2({ 'objects/legacy-1': PDF });

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: false });

    expect(result.scanned).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.migrated).toBe(0);
    expect(result.errors).toEqual([]);
    expect(batchCalls).toHaveLength(0);
  });

  it('T5: null workflow_id → project_unresolvable, no write', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow({ workflow_id: null })],
      tenants: { 'user-1': 'tenant-a' },
      projects: [],
    });
    const r2 = createR2({ 'objects/legacy-1': PDF });

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: false });

    expect(result.scanned).toBe(1);
    expect(result.migrated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ uploadId: 'upload-1', reason: 'project_unresolvable' });
    expect(batchCalls).toHaveLength(0);
  });

  it('T6: user_id with no tenant → tenant_unresolvable, no write', async () => {
    const { db, batchCalls } = createDb({
      uploads: [legacyRow({ user_id: 'user-orphan' })],
      tenants: {},
      projects: ['proj-1'],
    });
    const r2 = createR2({ 'objects/legacy-1': PDF });

    const result = await migrateLegacyUploadsToDocRegister({ db, r2, dryRun: false });

    expect(result.scanned).toBe(1);
    expect(result.migrated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ uploadId: 'upload-1', reason: 'tenant_unresolvable' });
    expect(batchCalls).toHaveLength(0);
  });
});
