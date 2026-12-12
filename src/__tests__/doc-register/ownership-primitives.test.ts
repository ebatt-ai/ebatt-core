/**
 * Ownership primitives in src/lib/doc-register/ownership.ts (EBATT-499 Sprint 2).
 *
 * Covers the new `verifyProjectWorkflowOwnership` (T6-T10) and pins
 * `verifyProjectContextOwnership` (T11) — nine live routes call the latter, so a
 * regression there is the real blast radius of editing this module.
 *
 * EBATT-673 Sprint 4 makes the project_contexts helpers take a `ProjectScopeInput`:
 * a bare user id keeps the creator rule (T11 pins that text and bind order), an org
 * scope gets the kernel predicate, and `verifyProjectContextVisible` is the read twin
 * (EBATT-673 T12-T14 below).
 *
 * HONEST LIMITATION, stated once and referenced below. D1 is stubbed
 * completely: `first()` returns whatever the test told it to. These tests
 * therefore prove the TypeScript contract (what SQL is prepared, what values
 * are bound, how a row/null maps to true/false). They cannot prove SQLite
 * accepts the SQL or that the JOIN filters by tenant — a column typo in
 * `JOIN users u ON u.id = pw.user_id` passes every case here. The column names
 * were verified statically instead, against migrations/0014_project-workflows.sql
 * (id, user_id, FK->users(id)), migrations/0001_initial-schema.sql:7 (users.id
 * TEXT PK) and migrations/0004_multi-tenancy.sql:33 (users.tenant_id TEXT).
 * §8.A does not close this gap either: the new function has zero callers when
 * this merges, so no route reaches it (SPEC §8.A).
 *
 * EBATT-508 Sprint 1 adds `verifyWorkflowProjectOwnership` (the 0006
 * `workflows` → `projects` helper) and its cases, prefixed `EBATT-508 T1`-`T5`
 * so they never collide with the EBATT-499 T6-T11 labels above. The spec's
 * T6 ("verifyProjectContextOwnership unchanged") is the existing T11, left
 * byte-identical rather than duplicated. The same HONEST LIMITATION applies:
 * the `w.project_id`, `p.user_id` and `p.tenant_id` columns were verified
 * statically against migrations/0006_workflow-projects.sql:6-31, not by these
 * stubs, and the helper has no caller in Sprint 1.
 *
 * The D1 stub is local by design. `createMockDb` is independently defined in
 * 68 files under src/; extracting a shared fixture would turn a foundation spec
 * into a repo-wide test refactor owned by later programme items (SPEC §5).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  verifyProjectContextOwnership,
  verifyProjectContextVisible,
  verifyProjectWorkflowOwnership,
  verifyWorkflowProjectOwnership,
} from '@/lib/doc-register/ownership';
import type { ProjectScope } from '@/lib/data/project-scope';
import type { D1Database } from '@/lib/cloudflare-types';

const TENANT_ID = 'ebatt';
const WORKFLOW_ID = 'pw-1';
// A 0006 `workflows` id. Deliberately NOT WORKFLOW_ID above, which is a
// project_workflows (0014) id: sharing one fixture across the two namespaces is
// the conflation EBATT-508 §2.5 warns about.
const WF_ID = 'wf-1';
const CONTEXT_ID = 'pc-1';
const USER_ID = 'u-1';

/** Minimal D1 stub: records prepare() SQL and bind() args, replays first(). */
function createMockDb() {
  const mockFirst = vi.fn();
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: mockFirst, all: vi.fn(), run: vi.fn() };
  mockBind.mockReturnValue(statement);
  const mockPrepare = vi.fn().mockReturnValue(statement);
  return {
    db: {
      prepare: mockPrepare,
      dump: vi.fn(),
      batch: vi.fn(),
      exec: vi.fn(),
    } as unknown as D1Database,
    mockPrepare,
    mockBind,
    mockFirst,
  };
}

/** Every SQL string handed to prepare() during the test. */
function preparedSql(mock: ReturnType<typeof createMockDb>): string[] {
  return mock.mockPrepare.mock.calls
    .map((call) => call[0])
    .filter((sql): sql is string => typeof sql === 'string');
}

describe('verifyProjectWorkflowOwnership', () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
  });

  it('T6: returns true when the project_workflows row resolves', async () => {
    mock.mockFirst.mockResolvedValue({ id: WORKFLOW_ID });

    const result = await verifyProjectWorkflowOwnership(
      mock.db,
      TENANT_ID,
      WORKFLOW_ID,
      USER_ID,
    );

    expect(result).toBe(true);
  });

  it('T7: returns false when no row matches', async () => {
    mock.mockFirst.mockResolvedValue(null);

    const result = await verifyProjectWorkflowOwnership(
      mock.db,
      TENANT_ID,
      WORKFLOW_ID,
      USER_ID,
    );

    expect(result).toBe(false);
  });

  it('T8: binds (projectId, userId, tenantId) in that exact order against a tenant-joined SELECT', async () => {
    // The highest-value case in this sprint. The PARAMETER order is
    // (db, tenantId, projectId, userId) — mirroring the sibling helper so call
    // sites read alike — while the SQL's placeholder order is
    // (pw.id, pw.user_id, u.tenant_id). Transposing the bind silently
    // authorises across tenants and every other case here still passes.
    mock.mockFirst.mockResolvedValue(null);

    await verifyProjectWorkflowOwnership(mock.db, TENANT_ID, WORKFLOW_ID, USER_ID);

    const sql = preparedSql(mock);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('project_workflows');
    expect(sql[0]).toContain('JOIN users');
    expect(sql[0]).toContain('u.tenant_id = ?');
    expect(mock.mockBind).toHaveBeenCalledTimes(1);
    expect(mock.mockBind).toHaveBeenCalledWith(WORKFLOW_ID, USER_ID, TENANT_ID);
  });

  it('T9: fails closed when the joined user does not carry the requested tenant', async () => {
    // LIMITATION (see the file docstring): the stub cannot evaluate a JOIN, so
    // what this case actually proves is that a no-row result maps to `false` —
    // i.e. the function fails closed rather than throwing or returning true.
    // The evidence that the tenant predicate EXISTS and receives `tenantId` is
    // T8's assertion on the SQL text and the bind arguments, not this case.
    mock.mockFirst.mockResolvedValue(null);

    const result = await verifyProjectWorkflowOwnership(
      mock.db,
      'other-tenant',
      WORKFLOW_ID,
      USER_ID,
    );

    expect(result).toBe(false);
    expect(mock.mockBind).toHaveBeenCalledWith(WORKFLOW_ID, USER_ID, 'other-tenant');
  });

  it('T10: never queries project_contexts (no cross-namespace fallback)', async () => {
    mock.mockFirst.mockResolvedValue(null);

    await verifyProjectWorkflowOwnership(mock.db, TENANT_ID, WORKFLOW_ID, USER_ID);

    expect(preparedSql(mock).some((sql) => /project_contexts/i.test(sql))).toBe(false);
  });
});

describe('verifyProjectContextOwnership (regression guard — creator rule)', () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
  });

  it('T10 (other direction): never queries project_workflows', async () => {
    mock.mockFirst.mockResolvedValue(null);

    await verifyProjectContextOwnership(mock.db, TENANT_ID, CONTEXT_ID, USER_ID);

    expect(preparedSql(mock).some((sql) => /project_workflows/i.test(sql))).toBe(false);
  });

  it('T11: still binds (projectId, tenantId, userId) against project_contexts', async () => {
    // Nine live routes call this helper with a bare user id; EBATT-673 moved
    // the predicate into the kernel but the creator rule must not disturb its
    // bind order (and therefore its semantics).
    mock.mockFirst.mockResolvedValue({ id: CONTEXT_ID });

    const result = await verifyProjectContextOwnership(
      mock.db,
      TENANT_ID,
      CONTEXT_ID,
      USER_ID,
    );

    expect(result).toBe(true);
    const sql = preparedSql(mock);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('FROM project_contexts pc');
    expect(sql[0]).toContain('pc.tenant_id = ?');
    expect(sql[0]).toContain('(pc.user_id = ?)');
    expect(sql[0]).not.toContain('psm.role IN');
    expect(mock.mockBind).toHaveBeenCalledWith(CONTEXT_ID, TENANT_ID, USER_ID);
  });

  it('EBATT-673 T12: an org team scope uses the write predicate only for the write gate', async () => {
    const scope: ProjectScope = {
      kind: 'org',
      userId: USER_ID,
      orgId: 'org_kereru',
      projectAccess: 'team',
      role: 'member',
    };
    mock.mockFirst.mockResolvedValue({ id: CONTEXT_ID });

    await verifyProjectContextOwnership(mock.db, TENANT_ID, CONTEXT_ID, scope);
    const writeSql = preparedSql(mock)[0];
    expect(writeSql).toContain('pc.org_id = ?');
    expect(writeSql).toContain('psm.role IN');
    expect(mock.mockBind).toHaveBeenCalledWith(
      CONTEXT_ID,
      TENANT_ID,
      'org_kereru',
      USER_ID,
      USER_ID,
    );

    mock.mockPrepare.mockClear();
    mock.mockBind.mockClear();
    await verifyProjectContextVisible(mock.db, TENANT_ID, CONTEXT_ID, scope);
    const readSql = preparedSql(mock)[0];
    expect(readSql).toContain('pc.org_id = ?');
    expect(readSql).not.toContain('psm.role IN');
    expect(mock.mockBind).toHaveBeenCalledWith(
      CONTEXT_ID,
      TENANT_ID,
      'org_kereru',
      USER_ID,
      USER_ID,
    );
  });

  it('EBATT-673 T13: a viewer scope writes no rows but still sees the project', async () => {
    const scope: ProjectScope = {
      kind: 'org',
      userId: USER_ID,
      orgId: 'org_viewer',
      projectAccess: 'team',
      role: 'viewer',
    };
    // `(0)` matches no row in SQLite; the stub replay returns null to mirror that.
    mock.mockFirst.mockResolvedValue(null);

    const writeResult = await verifyProjectContextOwnership(
      mock.db,
      TENANT_ID,
      CONTEXT_ID,
      scope,
    );
    expect(writeResult).toBe(false);
    const writeSql = preparedSql(mock)[0];
    expect(writeSql.trimEnd().endsWith('AND (0)')).toBe(true);
    expect(mock.mockBind).toHaveBeenCalledWith(CONTEXT_ID, TENANT_ID);

    mock.mockPrepare.mockClear();
    mock.mockBind.mockClear();
    await verifyProjectContextVisible(mock.db, TENANT_ID, CONTEXT_ID, scope);
    expect(mock.mockBind).toHaveBeenCalledWith(
      CONTEXT_ID,
      TENANT_ID,
      'org_viewer',
      USER_ID,
      USER_ID,
    );
  });

  it('EBATT-673 T14: the visible twin maps a row to true and no row to false', async () => {
    mock.mockFirst.mockResolvedValueOnce({ id: CONTEXT_ID });
    expect(await verifyProjectContextVisible(mock.db, TENANT_ID, CONTEXT_ID, USER_ID)).toBe(
      true,
    );

    mock.mockPrepare.mockClear();
    mock.mockBind.mockClear();
    mock.mockFirst.mockResolvedValueOnce(null);
    expect(await verifyProjectContextVisible(mock.db, TENANT_ID, CONTEXT_ID, USER_ID)).toBe(
      false,
    );
  });
});

describe('verifyWorkflowProjectOwnership (0006 workflows → projects)', () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
  });

  it('EBATT-508 T1: returns true when the owned workflow row resolves', async () => {
    mock.mockFirst.mockResolvedValue({ id: WF_ID });

    const result = await verifyWorkflowProjectOwnership(mock.db, TENANT_ID, WF_ID, USER_ID);

    expect(result).toBe(true);
  });

  it('EBATT-508 T2: returns false when no row matches', async () => {
    mock.mockFirst.mockResolvedValue(null);

    const result = await verifyWorkflowProjectOwnership(mock.db, TENANT_ID, WF_ID, USER_ID);

    expect(result).toBe(false);
  });

  it('EBATT-508 T3: prepares one workflows JOIN projects SELECT gated on projects.user_id', async () => {
    mock.mockFirst.mockResolvedValue(null);

    await verifyWorkflowProjectOwnership(mock.db, TENANT_ID, WF_ID, USER_ID);

    const sql = preparedSql(mock);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('FROM workflows w');
    expect(sql[0]).toContain('JOIN projects p ON p.id = w.project_id');
    expect(sql[0]).toContain('p.user_id = ?');
    expect(sql[0]).not.toMatch(/project_workflows/i);
    expect(sql[0]).not.toMatch(/project_contexts/i);
  });

  it('EBATT-508 T4: binds (workflowId, tenantId, tenantId, userId) in that exact order', async () => {
    // Four placeholders with two repeated values: (w.id, w.tenant_id,
    // p.tenant_id, p.user_id). Dropping a tenant bind or transposing userId
    // shifts every later placeholder, yet T1/T2 still pass because the stub
    // ignores the SQL — only this assertion sees it.
    mock.mockFirst.mockResolvedValue(null);

    await verifyWorkflowProjectOwnership(mock.db, TENANT_ID, WF_ID, USER_ID);

    expect(mock.mockBind).toHaveBeenCalledTimes(1);
    expect(mock.mockBind).toHaveBeenCalledWith(WF_ID, TENANT_ID, TENANT_ID, USER_ID);
  });

  it('EBATT-508 T5: the near-anagram neighbour still targets project_workflows with a 3-arg bind', async () => {
    // Pins both helpers side by side so an edit that "fixes" the wrong one of
    // the two near-anagram functions turns this red.
    const neighbour = createMockDb();
    neighbour.mockFirst.mockResolvedValue(null);
    mock.mockFirst.mockResolvedValue(null);

    await verifyProjectWorkflowOwnership(neighbour.db, TENANT_ID, WORKFLOW_ID, USER_ID);
    await verifyWorkflowProjectOwnership(mock.db, TENANT_ID, WF_ID, USER_ID);

    const neighbourSql = preparedSql(neighbour);
    expect(neighbourSql).toHaveLength(1);
    expect(neighbourSql[0]).toContain('project_workflows');
    expect(neighbour.mockBind).toHaveBeenCalledWith(WORKFLOW_ID, USER_ID, TENANT_ID);
    expect(neighbour.mockBind.mock.calls[0]).toHaveLength(3);

    const sql = preparedSql(mock);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('JOIN projects p');
    expect(mock.mockBind.mock.calls[0]).toHaveLength(4);
  });
});
