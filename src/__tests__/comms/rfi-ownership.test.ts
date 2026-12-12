/**
 * Unit tests for ownership-scoped RFI queries (EBATT-514 Sprint 1, Q1-Q9;
 * EBATT-523 Sprint 1, Q10-Q18; EBATT-781 Sprint 4, the project_contexts flip).
 * The real verifyProjectContextOwnership and allVersionsCallerOwned run
 * against the mock D1 — nothing is vi.mock'd — so gate order, SQL text and
 * bind order are pinned end to end at the query layer.
 *
 * Every prepare() is followed immediately by its bind() on one shared
 * statement, so db.prepare.mock.calls[i] pairs with mockBind.mock.calls[i].
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createRfiForUser,
  listRfisForUser,
  transitionRfiStatusForUser,
  RFI_OWNER_JOIN,
  RFI_OWNER_PREDICATE,
} from '@/lib/comms/rfi-queries';
import type { TransitionRfiResult } from '@/lib/comms/rfi-queries';
import * as comms from '@/lib/comms';
import type { D1Database } from '@/lib/cloudflare-types';
import type { RfiRow } from '@/lib/comms/types';

// --- D1 mock helper (same pattern as rfi-queries.test.ts) ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

type MockDb = ReturnType<typeof createMockDb>;

const TENANT = 'tenant-514';
const USER = 'user-514';
const PROJECT = 'pc-514';
const VERSION = 'ver-514';
const CTX = { userId: USER, tenantId: TENANT };
const UUID_LENGTH = 36;
const DENIED = { ok: false, reason: 'PROJECT_NOT_FOUND' } as const;

const BASE_INPUT = {
  projectId: PROJECT,
  title: 'Clarify rack seismic rating',
  raisedByPartyId: 'party-514',
  createdBy: USER,
};

const LINKED_INPUT = {
  ...BASE_INPUT,
  links: [{ versionId: VERSION, linkType: 'REFERENCE' as const }],
};

function asD1(mock: MockDb): D1Database {
  return mock.db as unknown as D1Database;
}

function preparedSql(mock: MockDb): string[] {
  return mock.db.prepare.mock.calls.map((call) => String(call[0]));
}

describe('createRfiForUser (EBATT-514)', () => {
  it('Q1: should run the project_contexts gate first with (projectId, tenantId, userId)', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce({ id: PROJECT }).mockResolvedValueOnce({ cnt: 0 });

    await createRfiForUser(asD1(mock), BASE_INPUT, CTX);

    const firstSql = preparedSql(mock)[0];
    expect(firstSql).toMatch(/FROM project_contexts pc/);
    expect(firstSql).not.toMatch(/project_workflows/);
    expect(mock.mockBind.mock.calls[0]).toEqual([PROJECT, TENANT, USER]);
  });

  it('Q2: should deny without numbering or writing when the caller does not own the project', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce(null);

    const result = await createRfiForUser(asD1(mock), BASE_INPUT, CTX);

    expect(result).toStrictEqual(DENIED);
    expect(mock.db.prepare).toHaveBeenCalledTimes(1);
    expect(mock.db.batch).not.toHaveBeenCalled();
  });

  it('Q3: should return an identical denial for an unowned and a nonexistent project', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

    const unowned = await createRfiForUser(asD1(mock), BASE_INPUT, CTX);
    const missing = await createRfiForUser(
      asD1(mock),
      { ...BASE_INPUT, projectId: 'pw-other' },
      CTX,
    );

    expect(unowned).toStrictEqual(missing);
  });

  it('Q4: should give the same denial when a linked version is not caller-owned, before numbering', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce({ id: PROJECT });
    mock.mockAll.mockResolvedValueOnce({ results: [] });

    const result = await createRfiForUser(asD1(mock), LINKED_INPUT, CTX);

    expect(result).toStrictEqual(DENIED);
    expect(mock.db.batch).not.toHaveBeenCalled();
    expect(preparedSql(mock).some((sql) => /COUNT/.test(sql))).toBe(false);
  });

  it('Q5: should resolve link versions through the EBATT-506 caller-ownership predicate', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce({ id: PROJECT });
    mock.mockAll.mockResolvedValueOnce({ results: [] });

    await createRfiForUser(asD1(mock), LINKED_INPUT, CTX);

    const versionSql = preparedSql(mock)[1];
    expect(versionSql).toMatch(/JOIN project_contexts pc ON pc\.id = dr\.project_id/);
    expect(versionSql).toMatch(/pc\.user_id = \?/);
    expect(mock.mockBind.mock.calls[1]).toEqual([TENANT, TENANT, USER, VERSION]);
  });

  it('Q6: should issue no version query when the RFI has no links', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce({ id: PROJECT }).mockResolvedValueOnce({ cnt: 0 });

    const result = await createRfiForUser(asD1(mock), BASE_INPUT, CTX);

    expect(mock.mockAll).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rfiId).toHaveLength(UUID_LENGTH);
    expect(mock.db.batch.mock.calls[0][0]).toHaveLength(2);
  });

  it('Q7: should write the unchanged thread + rfi + link + message batch when admitted', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce({ id: PROJECT }).mockResolvedValueOnce({ cnt: 0 });
    mock.mockAll.mockResolvedValueOnce({ results: [{ id: VERSION }] });

    const result = await createRfiForUser(
      asD1(mock),
      { ...LINKED_INPUT, initialMessage: 'What is the Zone 4 rating?' },
      CTX,
    );

    expect(result.ok).toBe(true);
    expect(mock.db.batch.mock.calls[0][0]).toHaveLength(4);
    const rfiInsert = preparedSql(mock).findIndex((sql) => /INSERT INTO rfis/.test(sql));
    expect(rfiInsert).toBeGreaterThan(-1);
    expect(mock.mockBind.mock.calls[rfiInsert][1]).toBe(PROJECT);
  });
});

describe('listRfisForUser (EBATT-514)', () => {
  const rfiRow: RfiRow = {
    id: 'rfi-514',
    project_id: PROJECT,
    rfi_no: 'RFI-001',
    thread_id: 'thr-514',
    title: 'Clarify rack seismic rating',
    status: 'OPEN',
    raised_by_party_id: 'party-514',
    raised_at: 1_700_000_000,
    due_at: null,
    closed_at: null,
  };

  it('Q8: should compose the owner JOIN and predicate into the unfiltered list SQL', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValueOnce({ results: [] });

    await listRfisForUser(asD1(mock), PROJECT, CTX);

    expect(preparedSql(mock)[0]).toBe(
      'SELECT r.* FROM rfis r' +
        RFI_OWNER_JOIN +
        ' WHERE r.project_id = ?' +
        RFI_OWNER_PREDICATE +
        ' ORDER BY r.raised_at DESC',
    );
    expect(mock.mockBind.mock.calls[0]).toEqual([PROJECT, USER, TENANT]);
    expect(RFI_OWNER_JOIN).not.toMatch(/raised_by_party_id|created_by/);
    expect(RFI_OWNER_PREDICATE).not.toMatch(/raised_by_party_id|created_by/);
  });

  it('Q8b: should scope the list to the caller\'s project_contexts rows (EBATT-781 Sprint 4)', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValueOnce({ results: [] });

    await listRfisForUser(asD1(mock), PROJECT, CTX);

    const sql = preparedSql(mock)[0];
    expect(sql).toContain(
      ' WHERE r.project_id = ? AND r.project_id IN' +
        ' (SELECT pc.id FROM project_contexts pc WHERE (pc.user_id = ?) AND pc.tenant_id = ?)',
    );
    expect(sql).not.toMatch(/project_workflows|\bJOIN\b/);
    expect(mock.mockBind.mock.calls[0]).toEqual([PROJECT, USER, TENANT]);
  });

  it('Q9a: should bind the status filter after the owner binds and map rows', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValueOnce({ results: [rfiRow] });

    const result = await listRfisForUser(asD1(mock), PROJECT, CTX, 'OPEN');

    expect(preparedSql(mock)[0]).toContain(RFI_OWNER_PREDICATE + ' AND r.status = ?');
    expect(mock.mockBind.mock.calls[0]).toEqual([PROJECT, USER, TENANT, 'OPEN']);
    expect(result[0].projectId).toBe(PROJECT);
    expect(result[0].rfiNo).toBe('RFI-001');
  });

  it('Q9b: should return an empty array when D1 returns no results', async () => {
    const mock = createMockDb();
    mock.mockAll.mockResolvedValueOnce({ results: undefined });

    const result = await listRfisForUser(asD1(mock), PROJECT, CTX);

    expect(result).toEqual([]);
  });
});

describe('transitionRfiStatusForUser (EBATT-523)', () => {
  const RFI = 'rfi-523';
  const RESOLVED = 'pw-523-resolved';
  const RESOLVER_SQL = 'SELECT r.status, r.project_id FROM rfis r' + RFI_OWNER_JOIN + ' WHERE r.id = ?';
  const OPEN_SQL = 'UPDATE rfis SET status = ?, closed_at = NULL WHERE id = ? AND project_id = ?';
  const TERMINAL_SQL =
    'UPDATE rfis SET status = ?, closed_at = unixepoch() WHERE id = ? AND project_id = ?';
  const NOT_FOUND = { ok: false, reason: 'RFI_NOT_FOUND' } as const;

  function resolving(status: string | null): MockDb {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValueOnce(status === null ? null : { status, project_id: RESOLVED });
    return mock;
  }

  it('Q10: should resolve the RFI through the owner fragments when no project is named', async () => {
    const mock = resolving(null);

    await transitionRfiStatusForUser(asD1(mock), { rfiId: RFI, newStatus: 'ANSWERED', projectId: null }, CTX);

    expect(preparedSql(mock)[0]).toBe(RESOLVER_SQL + RFI_OWNER_PREDICATE);
    expect(mock.mockBind.mock.calls[0]).toEqual([RFI, USER, TENANT]);
    expect(preparedSql(mock)[0]).not.toMatch(/project_workflows|raised_by_party_id|created_by/);
  });

  it('Q11: should bind the named project between the RFI id and the owner binds', async () => {
    const mock = resolving(null);

    await transitionRfiStatusForUser(asD1(mock), { rfiId: RFI, newStatus: 'ANSWERED', projectId: PROJECT }, CTX);

    expect(preparedSql(mock)[0]).toBe(RESOLVER_SQL + ' AND r.project_id = ?' + RFI_OWNER_PREDICATE);
    expect(mock.mockBind.mock.calls[0]).toEqual([RFI, PROJECT, USER, TENANT]);
  });

  it('Q12: should deny with RFI_NOT_FOUND and write nothing when the RFI does not resolve', async () => {
    const mock = resolving(null);

    const result = await transitionRfiStatusForUser(
      asD1(mock),
      { rfiId: RFI, newStatus: 'ANSWERED', projectId: null },
      CTX,
    );

    expect(result).toStrictEqual(NOT_FOUND);
    expect(mock.db.prepare).toHaveBeenCalledTimes(1);
    expect(mock.mockRun).not.toHaveBeenCalled();
  });

  it('Q13: should return an identical denial for unowned, nonexistent and wrong-project RFIs', async () => {
    const mock = createMockDb();
    mock.mockFirst.mockResolvedValue(null);
    const run = (rfiId: string, projectId: string | null): Promise<TransitionRfiResult> =>
      transitionRfiStatusForUser(asD1(mock), { rfiId, newStatus: 'ANSWERED', projectId }, CTX);

    const unowned = await run(RFI, null);
    const missing = await run('rfi-absent', null);
    const wrongProject = await run(RFI, 'pw-other');

    expect(unowned).toStrictEqual(missing);
    expect(missing).toStrictEqual(wrongProject);
    expect(unowned).toStrictEqual(NOT_FOUND);
  });

  it('Q14: should key a non-terminal UPDATE on the resolved (id, project_id) and clear closed_at', async () => {
    const mock = resolving('OPEN');

    const result = await transitionRfiStatusForUser(
      asD1(mock),
      { rfiId: RFI, newStatus: 'ANSWERED', projectId: null },
      CTX,
    );

    expect(preparedSql(mock)[1]).toBe(OPEN_SQL);
    expect(mock.mockBind.mock.calls[1]).toEqual(['ANSWERED', RFI, RESOLVED]);
    expect(result).toStrictEqual({ ok: true });
    expect(mock.mockRun).toHaveBeenCalledTimes(1);
  });

  it('Q15: should set closed_at on CLOSED and VOID, binding the resolved project not the input', async () => {
    const closing = resolving('ANSWERED');
    const voiding = resolving('OPEN');

    await transitionRfiStatusForUser(asD1(closing), { rfiId: RFI, newStatus: 'CLOSED', projectId: PROJECT }, CTX);
    await transitionRfiStatusForUser(asD1(voiding), { rfiId: RFI, newStatus: 'VOID', projectId: null }, CTX);

    expect(preparedSql(closing)[1]).toBe(TERMINAL_SQL);
    expect(closing.mockBind.mock.calls[1]).toEqual(['CLOSED', RFI, RESOLVED]);
    expect(preparedSql(voiding)[1]).toBe(TERMINAL_SQL);
    expect(voiding.mockBind.mock.calls[1]).toEqual(['VOID', RFI, RESOLVED]);
  });

  it('Q16: should reject OPEN -> CLOSED as INVALID_TRANSITION without an UPDATE', async () => {
    const mock = resolving('OPEN');

    const result = await transitionRfiStatusForUser(
      asD1(mock),
      { rfiId: RFI, newStatus: 'CLOSED', projectId: null },
      CTX,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: 'INVALID_TRANSITION',
      error: 'Cannot transition from OPEN to CLOSED',
    });
    expect(mock.db.prepare).toHaveBeenCalledTimes(1);
    expect(mock.mockRun).not.toHaveBeenCalled();
  });

  it.each(['CLOSED', 'VOID'])('Q17: should reject %s -> OPEN as INVALID_TRANSITION without an UPDATE', async (from) => {
    const mock = resolving(from);

    const result = await transitionRfiStatusForUser(asD1(mock), { rfiId: RFI, newStatus: 'OPEN', projectId: null }, CTX);

    expect(result).toStrictEqual({
      ok: false,
      reason: 'INVALID_TRANSITION',
      error: `Cannot transition from ${from} to OPEN`,
    });
    expect(mock.db.prepare).toHaveBeenCalledTimes(1);
    expect(mock.mockRun).not.toHaveBeenCalled();
  });

  it('Q18: should export transitionRfiStatusForUser from the comms barrel', () => {
    expect(typeof comms.transitionRfiStatusForUser).toBe('function');
  });
});
