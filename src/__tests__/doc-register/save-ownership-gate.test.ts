/**
 * Ownership gate in saveGeneratedDocument — EBATT-505 Sprint 2.
 *
 * Drives the REAL primitive against a D1 mock that models a small
 * project_contexts table: the ownership SELECT answers "owned" only when a
 * row matches all three binds (projectId, tenantId, userId). The four
 * Sprint 1 suites answer "owned" for any tenant/user, so they cannot test
 * tenant/user discrimination — this suite can.
 *
 *   T2.1 owner + owned project → saves; the gate is the first statement
 *   T2.2 same-tenant non-owner → ProjectAccessDeniedError; nothing read/written
 *   T2.3 nonexistent project → error byte-identical to T2.2's (AC#2)
 *   T2.4 a smuggled 'system' authority is still gated
 *   T2.5 gate precedes the idempotency SELECT
 *   T2.6 right user, wrong tenant → denied
 *   T2.7 ProjectAccessDeniedError is a SaveValidationError
 *   T2.8 no 'system' authority literal in non-test src/ (#1373)
 *   fail-closed: the gate runs on userId alone; a smuggled 'owner' does not
 *     exempt a non-owner
 *
 * T2.9 (that settleClarificationThread passes no authority) lives in
 * src/__tests__/comms/clarification-settle.test.ts, because it needs a
 * per-file vi.mock of the save module that would replace the real primitive.
 *
 * T2.8 is a heuristic: a bypass spelled through a named constant would evade
 * the regex, but the save params no longer carry an authority, so any bypass
 * would have to reintroduce a parameter, which the reviewer checks.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import {
  saveGeneratedDocument,
  SaveValidationError,
  ProjectAccessDeniedError,
  type SaveGeneratedDocumentParams,
} from '@/lib/doc-register/save';

// --- R2 mock (copied from save-primitive.test.ts) ---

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

// --- D1 mock with a project_contexts ownership table ---

interface OwnerRow {
  id: string;
  tenant_id: string;
  user_id: string;
}

interface GateDbState {
  owners: OwnerRow[];
  idempotencyRow?: unknown | null;
}

type CallLogEntry = { sql: string; binds: unknown[]; op: 'first' | 'run' | 'all' };

const OWNERSHIP_SQL = /SELECT pc\.id FROM project_contexts pc WHERE pc\.id = \? AND pc\.tenant_id = \? AND \(pc\.user_id = \?\)/i;
const IDEMPOTENCY_SQL = /FROM doc_register r\s+JOIN doc_versions v/i;

function createGateDb(state: GateDbState) {
  const callLog: CallLogEntry[] = [];

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (OWNERSHIP_SQL.test(s)) {
      const [id, tenantId, userId] = binds;
      const hit = state.owners.find(
        (o) => o.id === id && o.tenant_id === tenantId && o.user_id === userId,
      );
      return hit ? { id: hit.id } : null;
    }
    if (IDEMPOTENCY_SQL.test(s)) return state.idempotencyRow ?? null;
    if (/SELECT project_code FROM project_contexts/i.test(s)) {
      return { project_code: 'DC-ALPHA' };
    }
    if (/SELECT COUNT\(\*\)/i.test(s)) return { n: 0 };
    if (/SELECT event_hash FROM revision_events/i.test(s)) return null;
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

// --- constants ---

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const OWNER = 'user-owner';
const OTHER = 'user-other';
const PROJECT_ID = 'proj-001';
const MISSING_PROJECT_ID = 'proj-does-not-exist';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 gate body').buffer as ArrayBuffer;

function baseState(overrides: Partial<GateDbState> = {}): GateDbState {
  return {
    owners: [{ id: PROJECT_ID, tenant_id: TENANT_A, user_id: OWNER }],
    ...overrides,
  };
}

function setup(
  state: GateDbState,
  overrides: Partial<SaveGeneratedDocumentParams> = {},
) {
  const { db, callLog } = createGateDb(state);
  const r2 = createMockR2();
  const params: SaveGeneratedDocumentParams = {
    db: db as never,
    r2: r2 as never,
    tenantId: TENANT_A,
    userId: OWNER,
    projectId: PROJECT_ID,
    docType: 'IEEE485',
    pdfBytes: PDF_BYTES,
    status: 'S0',
    ...overrides,
  };
  return { params, callLog, r2 };
}

async function captureError(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected the save to reject, but it resolved');
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('saveGeneratedDocument ownership gate (EBATT-505)', () => {
  it('T2.1 should save for the owner and run the ownership SELECT first', async () => {
    const { params, callLog, r2 } = setup(baseState());

    const result = await saveGeneratedDocument(params);

    expect(result.revisionLetter).toBe('A');
    expect(result.docNumber).toMatch(/^DC-ALPHA-/);
    expect(callLog[0].sql).toMatch(OWNERSHIP_SQL);
    expect(callLog[0].binds).toEqual([PROJECT_ID, TENANT_A, OWNER]);
    expect(r2.put).toHaveBeenCalledTimes(1);
  });

  it('T2.2 should throw ProjectAccessDeniedError when a same-tenant non-owner saves, reading and writing nothing else', async () => {
    const { params, callLog, r2 } = setup(baseState(), { userId: OTHER });

    await expect(saveGeneratedDocument(params)).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog).toHaveLength(1);
    expect(callLog[0].sql).toMatch(OWNERSHIP_SQL);
    expect(r2.put).not.toHaveBeenCalled();
  });

  it('T2.3 should make a nonexistent project indistinguishable from a non-owned one', async () => {
    const denied = setup(baseState(), { userId: OTHER });
    const missing = setup(baseState(), { projectId: MISSING_PROJECT_ID });

    const e2 = await captureError(saveGeneratedDocument(denied.params));
    const e3 = await captureError(saveGeneratedDocument(missing.params));

    expect(e3).toBeInstanceOf(ProjectAccessDeniedError);
    expect(e2).toBeInstanceOf(ProjectAccessDeniedError);
    expect(e3.message).toBe(e2.message);
    expect(e3.message).toBe('Project not found');
    expect(e3.name).toBe(e2.name);
    expect(e3.name).toBe('ProjectAccessDeniedError');
    expect(Object.keys(e3)).toEqual(Object.keys(e2));
  });

  it("T2.4 should still gate a smuggled 'system' authority (#1373)", async () => {
    // `as never`: authority is no longer a SaveGeneratedDocumentParams field.
    const { params, callLog, r2 } = setup(baseState(), {
      authority: 'system',
      userId: 'system:cron',
    } as never);

    await expect(saveGeneratedDocument(params)).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog[0].sql).toMatch(OWNERSHIP_SQL);
    expect(r2.put).not.toHaveBeenCalled();
  });

  it('T2.5 should deny a non-owner before the idempotency SELECT can return an existing document', async () => {
    const { params, callLog } = setup(
      baseState({
        idempotencyRow: {
          doc_register_id: 'dr-existing',
          doc_version_id: 'dv-existing',
          rev_number: 1,
          sha256: 'a'.repeat(64),
          current_rev: 1,
          doc_number: 'DC-ALPHA-IEEE485-001',
        },
      }),
      { userId: OTHER },
    );

    await expect(saveGeneratedDocument(params)).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog.some((c) => IDEMPOTENCY_SQL.test(c.sql))).toBe(false);
  });

  it('T2.6 should deny the right user under the wrong tenant', async () => {
    const { params, callLog } = setup(baseState(), { tenantId: TENANT_B });

    await expect(saveGeneratedDocument(params)).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog[0].binds).toEqual([PROJECT_ID, TENANT_B, OWNER]);
  });

  it('T2.7 should make ProjectAccessDeniedError match existing SaveValidationError catch blocks', () => {
    const err = new ProjectAccessDeniedError();
    expect(err instanceof SaveValidationError).toBe(true);
    expect(err instanceof Error).toBe(true);
  });

  it('should gate on userId alone: a smuggled owner authority does not exempt a non-owner', async () => {
    const { params, callLog, r2 } = setup(baseState(), {
      authority: 'owner',
      userId: OTHER,
    } as never);

    await expect(saveGeneratedDocument(params)).rejects.toBeInstanceOf(
      ProjectAccessDeniedError,
    );
    expect(callLog[0].sql).toMatch(OWNERSHIP_SQL);
    expect(r2.put).not.toHaveBeenCalled();
  });
});

// --- T2.8: source grep proving no 'system' bypass remains ---

const ROOT = process.cwd();
const SYSTEM_AUTHORITY_LINE = /\bauthority\s*:[^\n]*['"`]system['"`]/;

/** Recursively collect `.ts`/`.tsx` file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (extname(full) === '.ts' || extname(full) === '.tsx') {
      found.push(relPath);
    }
  }
  return found;
}

function isTestFile(relPath: string): boolean {
  return relPath.includes('/__tests__/') || /\.(test|spec)\.tsx?$/.test(basename(relPath));
}

describe('no system save bypass (EBATT-505 T2.8, #1373)', () => {
  it("should find no 'system' authority line in non-test src/", () => {
    const hits: string[] = [];
    for (const rel of walkSourceFiles('src').filter((f) => !isTestFile(f))) {
      readFileSync(join(ROOT, rel), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (SYSTEM_AUTHORITY_LINE.test(line)) hits.push(`${rel}:${i + 1}`);
        });
    }

    expect(hits, `matching lines: ${hits.join(', ')}`).toHaveLength(0);
  });
});
