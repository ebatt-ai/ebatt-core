/**
 * Ownership-scoped doc-register writes (EBATT-513, plan item P05).
 *
 * Sprint 1: `transitionDocStatus` reads the document only if the caller owns its
 * project, through the EBATT-504 DOC_REGISTER_OWNER_JOIN / _PREDICATE fragments.
 *
 * Sprint 2: `verifyEventChainForUser` reads the revision_events ledger only if the
 * caller owns the project, through REVISION_EVENTS_OWNER_JOIN / _PREDICATE.
 *
 * WHAT GREEN HERE PROVES: the exact SQL text handed to `prepare()`, the order of
 * the values handed to `bind()`, that a denial writes nothing, and that the checked
 * user is the ledger actor.
 *
 * HONEST LIMITATION. D1 is stubbed completely: `first()` returns whatever the test
 * told it to. These cases cannot prove SQLite accepts the statement or that the
 * COALESCE resolves the owner. That is closed by SPEC §8.A legs RA-513a (transition)
 * and RA-513e/f (ledger), which run the captured production SQL against a real
 * local D1.
 *
 * The D1 stub duplicates queries.test.ts:19-42 by design (SPEC §5, plan assumption 5).
 * Do not extract a shared fixture here.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  transitionDocStatus,
  DOC_REGISTER_OWNER_JOIN,
  DOC_REGISTER_OWNER_PREDICATE,
} from '@/lib/doc-register/queries';
import {
  computeEventHash,
  verifyEventChainForUser,
  REVISION_EVENTS_OWNER_JOIN,
  REVISION_EVENTS_OWNER_PREDICATE,
} from '@/lib/doc-register/event-ledger';
import type { RevisionEventRow } from '@/lib/doc-register/types';

// --- D1 mock helper ---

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

// Distinct values so any transposition in bind() is detectable.
const TENANT = 'tenant-513';
const DOC = 'doc-513';
const PROJECT = 'proj-513';
const USER = 'user-513';
const NOT_FOUND = 'Document not found (tenant/project mismatch)';
const OWNER_PREDICATE_TEXT = 'COALESCE(pc.user_id, pwu.id) = ?';
/** Index of `actor_id` among the revision_events INSERT placeholders. */
const INSERT_ACTOR_INDEX = 6;
/** Index of the COALESCE owner among the ownership SELECT placeholders. */
const SELECT_OWNER_INDEX = 5;

const EXPECTED_SELECT =
  'SELECT dr.current_status, dr.current_rev FROM doc_register dr' +
  DOC_REGISTER_OWNER_JOIN +
  ' WHERE dr.tenant_id = ? AND dr.id = ? AND dr.project_id = ?' +
  DOC_REGISTER_OWNER_PREDICATE;

const EXPECTED_LEDGER_SELECT =
  'SELECT re.* FROM revision_events re' +
  REVISION_EVENTS_OWNER_JOIN +
  ' WHERE re.project_id = ?' +
  REVISION_EVENTS_OWNER_PREDICATE +
  ' ORDER BY re.created_at ASC';

/** A ledger row linked to `prevHash`, hashed the way appendEvent hashes it. */
async function ledgerRow(
  id: string,
  payload: string,
  prevHash: string | null,
): Promise<RevisionEventRow> {
  return {
    id,
    tenant_id: TENANT,
    project_id: PROJECT,
    doc_id: DOC,
    version_id: null,
    event_type: 'STATUS_CHANGED',
    payload,
    actor_id: USER,
    event_hash: await computeEventHash(prevHash, payload),
    prev_event_hash: prevHash,
    created_at: 1000,
  };
}

describe('EBATT-513 — doc-register write ownership scoping', () => {
  describe('transitionDocStatus (Sprint 1)', () => {
    it('should compose the ownership SELECT from the shared EBATT-504 fragments', async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      await transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', USER);

      expect(db.prepare.mock.calls[0][0]).toBe(EXPECTED_SELECT);
    });

    it('should bind tenant three times, then doc, project and the caller as the COALESCE owner', async () => {
      const { db, mockFirst, mockBind } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      await transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', USER);

      expect(mockBind.mock.calls[0]).toEqual([TENANT, TENANT, TENANT, DOC, PROJECT, USER]);
    });

    it('should return the unchanged not-found message and write nothing when the caller does not own the project', async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      const result = await transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', USER);

      expect(result).toEqual({ success: false, error: NOT_FOUND });
      expect(db.batch).not.toHaveBeenCalled();
      expect(db.prepare).toHaveBeenCalledTimes(1);
    });

    it('should never infer ownership from doc_register.user_id and apply the owner predicate exactly once', async () => {
      const { db, mockFirst } = createMockDb();
      mockFirst.mockResolvedValueOnce(null);

      await transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', USER);

      const sql: string = db.prepare.mock.calls[0][0];
      expect(sql).not.toMatch(/dr\.user_id/);
      expect(sql.split(OWNER_PREDICATE_TEXT).length - 1).toBe(1);
    });

    it('should record the checked user as the revision_events actor on a successful transition', async () => {
      const { db, mockFirst, mockBind } = createMockDb();
      mockFirst
        .mockResolvedValueOnce({ current_status: 'S0', current_rev: 1 })
        .mockResolvedValueOnce(null);

      const result = await transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', USER);

      expect(result.success).toBe(true);
      const lastPrepared: string = db.prepare.mock.calls.at(-1)?.[0];
      expect(lastPrepared).toContain('INSERT INTO revision_events');
      expect(mockBind.mock.calls.at(-1)?.[INSERT_ACTOR_INDEX]).toBe(USER);
      expect(mockBind.mock.calls[0][SELECT_OWNER_INDEX]).toBe(USER);
    });

    it('should reject an empty userId loudly before touching the database', async () => {
      const { db } = createMockDb();

      await expect(
        transitionDocStatus(db as never, TENANT, DOC, PROJECT, 'S1', '')
      ).rejects.toThrow(/userId is required/);
      expect(db.prepare).not.toHaveBeenCalled();
    });
  });

  describe('verifyEventChainForUser (Sprint 2)', () => {
    it('should read the ledger only through the dual-namespace owner join, with no re.tenant_id filter', async () => {
      const { db, mockAll } = createMockDb();
      mockAll.mockResolvedValueOnce({ results: [] });

      await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);

      const sql: string = db.prepare.mock.calls[0][0];
      expect(sql).toBe(EXPECTED_LEDGER_SELECT);
      expect(sql).not.toMatch(/re\.tenant_id/);
    });

    it('should bind tenant twice for the joins, then the project, then the caller as the COALESCE owner', async () => {
      const { db, mockAll, mockBind } = createMockDb();
      mockAll.mockResolvedValueOnce({ results: [] });

      await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);

      expect(mockBind.mock.calls[0]).toEqual([TENANT, TENANT, PROJECT, USER]);
    });

    it('should report an empty valid chain when the caller does not own the project', async () => {
      const { db, mockAll } = createMockDb();
      mockAll.mockResolvedValueOnce({ results: [] }).mockResolvedValueOnce({});

      const denied = await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);
      const noResults = await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);

      expect(denied).toEqual({ valid: true, eventsChecked: 0 });
      expect(noResults).toEqual({ valid: true, eventsChecked: 0 });
    });

    it('should walk the owner\'s linked chain and report a valid result', async () => {
      const { db, mockAll } = createMockDb();
      const first = await ledgerRow('e1', 'event1', null);
      const second = await ledgerRow('e2', 'event2', first.event_hash);
      mockAll.mockResolvedValueOnce({ results: [first, second] });

      const result = await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);

      expect(result).toEqual({ valid: true, eventsChecked: 2 });
    });

    it('should report the tampered row when a hash does not match its recomputed value', async () => {
      const { db, mockAll } = createMockDb();
      const first = await ledgerRow('e1', 'event1', null);
      const second = await ledgerRow('e2', 'event2', first.event_hash);
      mockAll.mockResolvedValueOnce({
        results: [first, { ...second, event_hash: 'tampered' }],
      });

      const result = await verifyEventChainForUser(db as never, TENANT, PROJECT, USER);

      expect(result.valid).toBe(false);
      expect(result.brokenAt).toBe('e2');
    });
  });
});
