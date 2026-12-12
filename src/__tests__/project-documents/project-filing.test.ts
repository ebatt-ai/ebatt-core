/**
 * Filing primitive tests — EBATT-539 Sprint 2 (T2-1 … T2-7).
 *
 * D1 is mocked in the SQL-prefix style of save-primitive.test.ts, except that a
 * bound statement carries its `sql` and `binds`, so the statements handed to
 * db.batch can be inspected. A mocked D1 cannot prove the batch SQL is valid
 * against the real schema; Sprint 3's §8.A probe does that on local D1.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { D1Database } from '@/lib/cloudflare-types';
import {
  ASSISTANT_UPLOAD_DOC_TYPE,
  fileUploadToProject,
  type FileUploadParams,
} from '@/lib/doc-register/file-upload';
import { computeEventHash } from '@/lib/doc-register/event-ledger';
import { ProjectAccessDeniedError } from '@/lib/doc-register/save';
import { getUploadById } from '@/lib/project-documents/queries';
import type { ProjectDocumentRow } from '@/lib/project-documents/types';

interface FilingDbState {
  /** undefined → an owned row echoing the bound project id; null → not owned. */
  ownerRow?: unknown | null;
  existingRow?: unknown | null;
  projectCodeRow?: unknown;
  latestHash?: unknown | null;
}

interface BoundStatement {
  sql: string;
  binds: unknown[];
}

const SHA = 'a'.repeat(64);
const R2_KEY = 'project-docs/u1/x.pdf';

function createFilingDb(state: FilingDbState) {
  const callLog: Array<{ sql: string; binds: unknown[]; op: 'first' | 'run' | 'all' }> = [];

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/SELECT pc\.id FROM project_contexts pc WHERE pc\.id = \? AND pc\.tenant_id = \? AND \(pc\.user_id = \?\)/i.test(s)) {
      return state.ownerRow !== undefined ? state.ownerRow : { id: binds[0] };
    }
    if (/FROM doc_register r\s+JOIN doc_versions v/i.test(s)) return state.existingRow ?? null;
    if (/SELECT project_code FROM project_contexts/i.test(s)) {
      return state.projectCodeRow !== undefined ? state.projectCodeRow : { project_code: 'P' };
    }
    if (/SELECT COUNT\(\*\)/i.test(s)) return { n: 0 };
    if (/SELECT event_hash FROM revision_events/i.test(s)) {
      return state.latestHash !== undefined ? state.latestHash : { event_hash: 'h0' };
    }
    return null;
  };

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      sql,
      binds,
      first: vi.fn(async () => {
        callLog.push({ sql, binds, op: 'first' });
        return matchFirst(sql, binds);
      }),
      run: vi.fn(async () => {
        callLog.push({ sql, binds, op: 'run' });
        return { success: true };
      }),
      all: vi.fn(async () => {
        callLog.push({ sql, binds, op: 'all' });
        return { results: [] };
      }),
    }),
  }));
  const batch = vi.fn(async (stmts: unknown[]) => stmts.map(() => ({ success: true })));

  // The mock implements only the D1 surface the primitive uses.
  const db = { prepare, batch } as unknown as D1Database;
  return { db, prepare, batch, callLog };
}

const params: FileUploadParams = {
  tenantId: 't1',
  userId: 'u1',
  projectId: 'p1',
  uploadId: 'up-1',
  docType: ASSISTANT_UPLOAD_DOC_TYPE,
  title: 'spec.pdf',
  filename: 'spec.pdf',
  mimeType: 'application/pdf',
  r2Key: R2_KEY,
  sha256: SHA,
  fileSizeBytes: 123,
};

function batchStatements(batch: ReturnType<typeof createFilingDb>['batch']): BoundStatement[] {
  return batch.mock.calls[0][0] as BoundStatement[];
}

describe('fileUploadToProject (EBATT-539 S2)', () => {
  it('should file a new upload in one 5-statement batch when no identical document exists', async () => {
    const { db, batch } = createFilingDb({});
    const result = await fileUploadToProject(db, params);

    expect(batch).toHaveBeenCalledTimes(1);
    const stmts = batchStatements(batch);
    expect(stmts).toHaveLength(5);
    [/INSERT INTO doc_register/, /'DOC_CREATED'/, /INSERT INTO doc_versions/, /'VERSION_CREATED'/,
      /UPDATE project_document_uploads SET project_id/].forEach((re, i) => expect(stmts[i].sql).toMatch(re));

    const docId = stmts[0].binds[0];
    expect(stmts[0].binds).toEqual([docId, 't1', 'p1', 'P-SPECIFICATION-001', 'spec.pdf', 'SPECIFICATION', 'u1']);
    expect(stmts[2].binds[2]).toBe(docId);
    expect(stmts[2].binds.slice(3)).toEqual([SHA, R2_KEY, 123, 'spec.pdf', 'application/pdf', 'u1', 'up-1']);
    expect(stmts[4].binds).toEqual(['p1', docId, 'up-1', 'u1']);
    expect(result).toEqual({ docRegisterId: docId, docNumber: 'P-SPECIFICATION-001', reused: false });
  });

  it('should chain DOC_CREATED from the latest project hash and VERSION_CREATED from DOC_CREATED', async () => {
    const { db, batch } = createFilingDb({});
    await fileUploadToProject(db, params);
    const [, created, , version] = batchStatements(batch);

    const createdPayload = created.binds[4] as string;
    const createdHash = created.binds[6];
    expect(created.binds[7]).toBe('h0');
    expect(createdHash).toBe(await computeEventHash('h0', createdPayload));
    expect(version.binds[8]).toBe(createdHash);
    expect(version.binds[7]).toBe(await computeEventHash(createdHash as string, version.binds[5] as string));
  });

  it('should start the chain with a null prev_event_hash when the project has no events', async () => {
    const { db, batch } = createFilingDb({ latestHash: null });
    await fileUploadToProject(db, params);
    const [, created] = batchStatements(batch);

    expect(created.binds[7]).toBeNull();
    expect(created.binds[6]).toBe(await computeEventHash(null, created.binds[4] as string));
  });

  it('should link the upload to the existing document when identical bytes are already filed', async () => {
    const { db, batch, callLog } = createFilingDb({
      existingRow: { id: 'd-1', doc_number: 'P-SPECIFICATION-001' },
    });
    const result = await fileUploadToProject(db, params);

    expect(batch).not.toHaveBeenCalled();
    expect(callLog.some((c) => /project_code|COUNT\(\*\)|event_hash/.test(c.sql))).toBe(false);
    const runs = callLog.filter((c) => c.op === 'run');
    expect(runs).toHaveLength(1);
    expect(runs[0].sql).toMatch(/UPDATE project_document_uploads SET project_id/);
    expect(runs[0].binds).toEqual(['p1', 'd-1', 'up-1', 'u1']);
    expect(result).toEqual({ docRegisterId: 'd-1', docNumber: 'P-SPECIFICATION-001', reused: true });
  });

  it('should throw ProjectAccessDeniedError and prepare nothing else when the user does not own the project', async () => {
    const { db, prepare, batch } = createFilingDb({ ownerRow: null });

    await expect(fileUploadToProject(db, params)).rejects.toBeInstanceOf(ProjectAccessDeniedError);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(batch).not.toHaveBeenCalled();
  });

  it('should reject without a batch when the project has an empty project_code', async () => {
    const { db, batch } = createFilingDb({ projectCodeRow: { project_code: '' } });

    await expect(fileUploadToProject(db, params)).rejects.toThrow(/project_code not found/);
    expect(batch).not.toHaveBeenCalled();
  });
});

describe('mapRow projectId (EBATT-539 S2)', () => {
  const row: ProjectDocumentRow = {
    id: 'up-1',
    user_id: 'u1',
    workflow_id: null,
    filename: 'spec.pdf',
    file_type: 'pdf',
    r2_key: R2_KEY,
    file_size_bytes: 123,
    status: 'extracted',
    project_type: null,
    extracted_params: null,
    extraction_confidence: null,
    created_at: 1,
    updated_at: 1,
  };

  it('should map project_id to projectId, and to null when the column is absent', async () => {
    const filed = createFilingDb({});
    filed.prepare.mockImplementation(() => ({
      bind: () => ({ first: async () => ({ ...row, project_id: 'p1' }) }),
    }) as never);
    expect((await getUploadById(filed.db, 'up-1', 'u1'))?.projectId).toBe('p1');

    const legacy = createFilingDb({});
    legacy.prepare.mockImplementation(() => ({ bind: () => ({ first: async () => row }) }) as never);
    expect((await getUploadById(legacy.db, 'up-1', 'u1'))?.projectId).toBeNull();
  });
});

describe('migration 0076 (EBATT-539 S2)', () => {
  const sql = readFileSync(
    join(process.cwd(), 'migrations', '0076_project-document-uploads-project-id.sql'),
    'utf-8',
  );
  // Comment-stripped: the header names "no default" in prose, so absence checks must not see it.
  const flat = sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

  it('should add a nullable project_id FK with ON DELETE SET NULL and a partial index', () => {
    expect(flat).toContain('ADD COLUMN project_id TEXT REFERENCES project_contexts(id) ON DELETE SET NULL');
    expect(flat).toContain('CREATE INDEX IF NOT EXISTS idx_pdu_project');
    expect(flat).toContain('WHERE project_id IS NOT NULL');
  });

  it('should carry no NOT NULL column constraint and no DEFAULT', () => {
    const columnDdl = flat.split('CREATE INDEX')[0];
    expect(columnDdl).not.toMatch(/NOT NULL|DEFAULT/i);
  });
});
