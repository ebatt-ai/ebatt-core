/**
 * Unit tests for RFI CRUD queries (EBATT-029B Sprint 2).
 * Covers create, numbering, state machine transitions, respond, list, and get.
 * EBATT-514 Sprint 4: the create/list cases were migrated from the retired
 * unscoped createRfi/listRfis onto createRfiForUser/listRfisForUser, and an
 * export guard pins that neither retired name is exported again.
 * EBATT-523 Sprint 3: the transition cases were migrated from the retired
 * unscoped transitionRfiStatus onto transitionRfiStatusForUser, and the export
 * guard pins that neither transitionRfiStatus nor closeRfi is exported again.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createRfiForUser,
  assignRfiNo,
  transitionRfiStatusForUser,
  respondToRfi,
  listRfisForUser,
  getRfi,
} from '@/lib/comms/rfi-queries';
import * as rq from '@/lib/comms/rfi-queries';
import * as comms from '@/lib/comms';
import { createRfiSchema, transitionRfiStatusSchema } from '@/lib/comms/schemas';

// --- D1 mock helper (same pattern as Sprint 1) ---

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

const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const PARTY_ID = 'party-001';
const VERSION_ID = 'ver-001';
const MESSAGE_ID = 'msg-001';
const TENANT_ID = 'tenant-001';
const CTX = { userId: USER_ID, tenantId: TENANT_ID };

describe('createRfiForUser (migrated from createRfi, EBATT-514 Sprint 4)', () => {
  it('should create RFI + thread + links in batch, returns rfiId', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    // Ownership gate: caller owns the project (queued explicitly: undefined !== null would pass)
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID });
    // Link-version resolver: the one version resolves to an owned project
    mockAll.mockResolvedValueOnce({ results: [{ id: VERSION_ID }] });
    // assignRfiNo: no existing RFIs
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createRfiForUser(db as never, {
      projectId: PROJECT_ID,
      title: 'Cable tray routing query',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      links: [
        { versionId: VERSION_ID, linkType: 'REFERENCE' },
      ],
    }, CTX);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    const id = result.rfiId;
    expect(typeof id).toBe('string');
    expect(id.length).toBe(36);
    expect(db.batch).toHaveBeenCalledTimes(1);

    // 1 thread + 1 RFI + 1 link = 3 statements
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(3);
  });

  it('should create RFI without links when none provided', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID }); // ownership gate
    mockFirst.mockResolvedValueOnce({ cnt: 0 }); // assignRfiNo

    const result = await createRfiForUser(db as never, {
      projectId: PROJECT_ID,
      title: 'General query',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
    }, CTX);

    expect(result.ok).toBe(true);

    // 1 thread + 1 RFI = 2 statements (no links)
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(2);
  });

  it('should include initial message in batch when provided', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID }); // ownership gate
    mockFirst.mockResolvedValueOnce({ cnt: 0 }); // assignRfiNo

    const result = await createRfiForUser(db as never, {
      projectId: PROJECT_ID,
      title: 'Cable tray query',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      initialMessage: 'What is the maximum cable tray width?',
    }, CTX);

    expect(result.ok).toBe(true);

    // 1 thread + 1 RFI + 1 message = 3 statements
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(3);

    // Verify messages INSERT was prepared
    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('INSERT INTO messages'))).toBe(true);
  });

  it('should include initial message + links in batch when both provided', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID }); // ownership gate
    mockAll.mockResolvedValueOnce({ results: [{ id: VERSION_ID }] }); // link resolver
    mockFirst.mockResolvedValueOnce({ cnt: 0 }); // assignRfiNo

    const result = await createRfiForUser(db as never, {
      projectId: PROJECT_ID,
      title: 'Spec clarification',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      links: [{ versionId: VERSION_ID, linkType: 'REFERENCE' }],
      initialMessage: 'Please clarify section 4.2',
    }, CTX);

    expect(result.ok).toBe(true);

    // 1 thread + 1 RFI + 1 link + 1 message = 4 statements
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(4);
  });
});

describe('assignRfiNo', () => {
  it('should assign RFI-001 for the first RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const no = await assignRfiNo(db as never, PROJECT_ID);
    expect(no).toBe('RFI-001');
  });

  it('should assign RFI-002 for the second RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ cnt: 1 });

    const no = await assignRfiNo(db as never, PROJECT_ID);
    expect(no).toBe('RFI-002');
  });
});

describe('transitionRfiStatusForUser (migrated from transitionRfiStatus, EBATT-523 Sprint 3)', () => {
  it('should allow OPEN → ANSWERED', async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'OPEN', project_id: PROJECT_ID });
    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1, duration: 0, size_after: 0, rows_read: 1, rows_written: 1, last_row_id: 0 } });

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'rfi-001', newStatus: 'ANSWERED', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: true });
  });

  it('should reject OPEN → CLOSED (must answer first)', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'OPEN', project_id: PROJECT_ID });

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'rfi-001', newStatus: 'CLOSED', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: false, reason: 'INVALID_TRANSITION', error: 'Cannot transition from OPEN to CLOSED' });
  });

  it('should reject CLOSED → OPEN (terminal state)', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'CLOSED', project_id: PROJECT_ID });

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'rfi-001', newStatus: 'OPEN', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: false, reason: 'INVALID_TRANSITION', error: 'Cannot transition from CLOSED to OPEN' });
  });

  it('should return RFI_NOT_FOUND for non-existent RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'nonexistent', newStatus: 'ANSWERED', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: false, reason: 'RFI_NOT_FOUND' });
  });
});

describe('respondToRfi', () => {
  it('should insert response and auto-transition OPEN → ANSWERED', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'OPEN' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: MESSAGE_ID,
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(true);
    expect(result.responseId.length).toBe(36);

    // Batch: 1 INSERT response + 1 UPDATE status = 2 statements
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(2);
  });

  it('should insert response without status change when already ANSWERED', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'ANSWERED' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: MESSAGE_ID,
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(true);
    // Only 1 INSERT response (no status UPDATE needed)
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(1);
  });
});

describe('listRfisForUser (migrated from listRfis, EBATT-514 Sprint 4)', () => {
  it('should return project RFIs with optional status filter', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'rfi-002', project_id: PROJECT_ID, rfi_no: 'RFI-002',
          thread_id: 'th-002', title: 'Second RFI', status: 'OPEN',
          raised_by_party_id: PARTY_ID, raised_at: 1700000200,
          due_at: null, closed_at: null,
        },
        {
          id: 'rfi-001', project_id: PROJECT_ID, rfi_no: 'RFI-001',
          thread_id: 'th-001', title: 'First RFI', status: 'OPEN',
          raised_by_party_id: PARTY_ID, raised_at: 1700000100,
          due_at: null, closed_at: null,
        },
      ],
    });

    const list = await listRfisForUser(db as never, PROJECT_ID, CTX, 'OPEN');

    expect(list).toHaveLength(2);
    expect(list[0].rfiNo).toBe('RFI-002');
    expect(list[1].rfiNo).toBe('RFI-001');

    // Verify status filter was used in SQL (the scoped query aliases rfis as r)
    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('AND r.status = ?'))).toBe(true);
  });
});

describe('getRfi', () => {
  it('should return RFI with links and responses populated', async () => {
    const { db, mockFirst, mockAll } = createMockDb();

    // Query 1: RFI row
    mockFirst.mockResolvedValueOnce({
      id: 'rfi-001', project_id: PROJECT_ID, rfi_no: 'RFI-001',
      thread_id: 'th-001', title: 'Cable tray query', status: 'ANSWERED',
      raised_by_party_id: PARTY_ID, raised_at: 1700000100,
      due_at: 1700100000, closed_at: null,
    });

    // Query 2: links
    mockAll.mockResolvedValueOnce({
      results: [
        { id: 'link-001', rfi_id: 'rfi-001', version_id: VERSION_ID, link_type: 'REFERENCE' },
      ],
    });

    // Query 3: responses
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'resp-001', rfi_id: 'rfi-001', message_id: MESSAGE_ID,
          responded_at: 1700050000, responded_by_party_id: 'eng-001',
          response_status: 'OFFICIAL',
        },
      ],
    });

    const result = await getRfi(db as never, 'rfi-001');

    expect(result).not.toBeNull();
    expect(result!.rfiNo).toBe('RFI-001');
    expect(result!.status).toBe('ANSWERED');
    expect(result!.links).toHaveLength(1);
    expect(result!.links[0].linkType).toBe('REFERENCE');
    expect(result!.responses).toHaveLength(1);
    expect(result!.responses[0].responseStatus).toBe('OFFICIAL');
    expect(result!.dueAt).toBe(1700100000);
  });
});

describe('Zod validation (RFI)', () => {
  it('should reject createRfi with empty title', () => {
    const result = createRfiSchema.safeParse({
      projectId: PROJECT_ID,
      title: '',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
    });
    expect(result.success).toBe(false);
  });

  it('should reject invalid RFI status transition target', () => {
    const result = transitionRfiStatusSchema.safeParse({
      rfiId: 'rfi-001',
      newStatus: 'INVALID',
    });
    expect(result.success).toBe(false);
  });

  it('should accept valid createRfi input', () => {
    const result = createRfiSchema.safeParse({
      projectId: PROJECT_ID,
      title: 'Cable tray routing',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      links: [{ versionId: VERSION_ID, linkType: 'REFERENCE' }],
    });
    expect(result.success).toBe(true);
  });

  it('should accept createRfi with initialMessage', () => {
    const result = createRfiSchema.safeParse({
      projectId: PROJECT_ID,
      title: 'Cable tray routing',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      initialMessage: 'What is the maximum tray width?',
    });
    expect(result.success).toBe(true);
  });

  it('should reject createRfi with empty initialMessage', () => {
    const result = createRfiSchema.safeParse({
      projectId: PROJECT_ID,
      title: 'Cable tray routing',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      initialMessage: '',
    });
    expect(result.success).toBe(false);
  });
});

describe('RFI export surface (EBATT-514 Sprint 4)', () => {
  it('should not export the retired unscoped createRfi/listRfis', () => {
    expect('createRfi' in rq).toBe(false);
    expect('listRfis' in rq).toBe(false);
    expect('createRfi' in comms).toBe(false);
    expect('listRfis' in comms).toBe(false);
  });

  it('should export the ownership-scoped createRfiForUser/listRfisForUser', () => {
    expect(typeof rq.createRfiForUser).toBe('function');
    expect(typeof rq.listRfisForUser).toBe('function');
    expect(typeof comms.createRfiForUser).toBe('function');
    expect(typeof comms.listRfisForUser).toBe('function');
  });

  it('should not export the retired unscoped transitionRfiStatus/closeRfi (EBATT-523 Sprint 3)', () => {
    expect('transitionRfiStatus' in rq).toBe(false);
    expect('closeRfi' in rq).toBe(false);
    expect('transitionRfiStatus' in comms).toBe(false);
    expect('closeRfi' in comms).toBe(false);
  });

  it('should export the ownership-scoped transitionRfiStatusForUser (EBATT-523 Sprint 3)', () => {
    expect(typeof rq.transitionRfiStatusForUser).toBe('function');
    expect(typeof comms.transitionRfiStatusForUser).toBe('function');
  });
});
