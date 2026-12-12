/**
 * Unit tests for EBATT-029B Sprint 3.
 * API route logic (via library calls), register export, AI tools,
 * and respondToRfi terminal-state guard.
 *
 * 13 test cases covering all Sprint 3 acceptance criteria.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createTransmittal,
  listTransmittals,
  ackTransmittal,
  createRfiForUser,
  listRfisForUser,
  respondToRfi,
  transitionRfiStatusForUser,
} from '@/lib/comms';
import {
  exportTransmittalRegister,
  exportRfiRegister,
  exportCommsLog,
} from '@/lib/comms/register-export';
import { sendTransmittalNotification } from '@/lib/comms/notify';
import {
  createTransmittalSchema,
  ackTransmittalSchema,
  createRfiSchema,
} from '@/lib/comms/schemas';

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

const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const PARTY_ID = 'party-001';
// EBATT-514 Sprint 4: RFI create/list go through the ownership-scoped functions
const CTX = { userId: USER_ID, tenantId: 'tenant-001' };

// --- Test 1: POST /api/v1/transmittals creates transmittal ---
describe('POST /api/v1/transmittals', () => {
  it('should create transmittal and return transmittalId', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    // EBATT-506 comms project gate (owner row found)
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID });
    // EBATT-506 Sprint 3 version resolution (ver-001 owned by the caller)
    mockAll.mockResolvedValueOnce({ results: [{ id: 'ver-001' }] });
    // assignTransmittalNo COUNT query
    mockFirst.mockResolvedValueOnce({ cnt: 2 });

    const result = await createTransmittal(
      db as never,
      {
        projectId: PROJECT_ID,
        subject: 'Foundation drawings IFR',
        purposeCode: 'IFR',
        issuedBy: USER_ID,
        items: [{ versionId: 'ver-001', requiredAction: 'REVIEW' }],
        // EBATT-506 Sprint 4: a PORTAL partyId must be an existing manufacturers.id; EMAIL needs no lookup
        recipients: [{ partyId: 'reviewer@example.com', deliveryMethod: 'EMAIL' }],
      },
      { userId: USER_ID, tenantId: 'ebatt' },
    );

    expect(result.ok).toBe(true);
    expect(result.ok && typeof result.transmittalId).toBe('string');
    expect(db.batch).toHaveBeenCalledOnce();
  });
});

// --- Test 2: GET /api/v1/transmittals returns list ---
describe('GET /api/v1/transmittals', () => {
  it('should return transmittal list for project', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 't-001', project_id: PROJECT_ID, transmittal_no: 'T-001',
          subject: 'Test', purpose_code: 'IFI', issued_at: 1700000000,
          issued_by: USER_ID, cover_message_id: null, due_ack_at: null,
        },
      ],
    });

    const transmittals = await listTransmittals(db as never, PROJECT_ID);
    expect(transmittals).toHaveLength(1);
    expect(transmittals[0].transmittalNo).toBe('T-001');
    expect(transmittals[0].purposeCode).toBe('IFI');
  });
});

// --- Test 3: POST /api/v1/transmittals/[id]/ack ---
describe('POST /api/v1/transmittals/[id]/ack', () => {
  it('should acknowledge transmittal with timestamp', async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    // Recipient lookup
    mockFirst.mockResolvedValueOnce({ party_id: PARTY_ID });
    // ack UPDATE
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await ackTransmittal(db as never, {
      recipientId: 'rec-001',
      partyId: PARTY_ID,
      ackStatus: 'ACKED',
      ackNotes: 'Received and reviewed',
    });

    expect(result.success).toBe(true);
  });
});

// --- Test 4: POST /api/v1/rfis creates RFI ---
describe('POST /api/v1/rfis', () => {
  it('should create RFI with linked document versions', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    // EBATT-514 comms project gate (owner row found)
    mockFirst.mockResolvedValueOnce({ id: PROJECT_ID });
    // Link-version resolver: ver-001 resolves to an owned project
    mockAll.mockResolvedValueOnce({ results: [{ id: 'ver-001' }] });
    // assignRfiNo COUNT
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createRfiForUser(db as never, {
      projectId: PROJECT_ID,
      title: 'Cable tray routing clarification',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      links: [{ versionId: 'ver-001', linkType: 'REFERENCE' }],
    }, CTX);

    expect(result.ok).toBe(true);
    const rfiId = result.ok ? result.rfiId : undefined;
    expect(rfiId).toBeDefined();
    expect(typeof rfiId).toBe('string');
    expect(db.batch).toHaveBeenCalledOnce();
  });
});

// --- Test 5: GET /api/v1/rfis with status filter ---
describe('GET /api/v1/rfis', () => {
  it('should return RFI list filtered by status', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'rfi-001', project_id: PROJECT_ID, rfi_no: 'RFI-001',
          thread_id: 'thread-001', title: 'Test RFI', status: 'OPEN',
          raised_by_party_id: PARTY_ID, raised_at: 1700000000,
          due_at: null, closed_at: null,
        },
      ],
    });

    const rfis = await listRfisForUser(db as never, PROJECT_ID, CTX, 'OPEN');
    expect(rfis).toHaveLength(1);
    expect(rfis[0].status).toBe('OPEN');
    expect(rfis[0].rfiNo).toBe('RFI-001');
  });
});

// --- Test 6: POST /api/v1/rfis/[id]/respond rejects CLOSED RFI ---
describe('POST /api/v1/rfis/[id]/respond — terminal-state guard', () => {
  it('should reject response to CLOSED RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'CLOSED' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: 'msg-001',
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Cannot respond to CLOSED RFI');
    expect(result.responseId).toBe('');
  });

  it('should reject response to VOID RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'VOID' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: 'msg-001',
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Cannot respond to VOID RFI');
  });
});

// --- Test 7: POST /api/v1/rfis/[id]/transition validates state machine ---
describe('POST /api/v1/rfis/[id]/transition', () => {
  it('should allow ANSWERED → CLOSED', async () => {
    const { db, mockFirst, mockRun } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'ANSWERED', project_id: PROJECT_ID });
    mockRun.mockResolvedValueOnce({ meta: { changes: 1 } });

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'rfi-001', newStatus: 'CLOSED', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: true });
  });

  it('should reject CLOSED → OPEN (terminal state)', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'CLOSED', project_id: PROJECT_ID });

    const result = await transitionRfiStatusForUser(db as never, { rfiId: 'rfi-001', newStatus: 'OPEN', projectId: null }, CTX);
    expect(result).toStrictEqual({ ok: false, reason: 'INVALID_TRANSITION', error: 'Cannot transition from CLOSED to OPEN' });
  });
});

// --- Test 8: exportTransmittalRegister produces valid CSV ---
describe('exportTransmittalRegister', () => {
  it('should produce CSV with header and escaped fields', async () => {
    const { db, mockAll } = createMockDb();
    // Transmittals query
    mockAll
      .mockResolvedValueOnce({
        results: [
          {
            id: 't-001', project_id: PROJECT_ID, transmittal_no: 'T-001',
            subject: 'Foundation, drawings', purpose_code: 'IFR',
            issued_by: USER_ID, issued_at: 1700000000,
            cover_message_id: null, due_ack_at: null,
          },
        ],
      })
      // Ack summary query
      .mockResolvedValueOnce({
        results: [{ ack_status: 'ACKED', cnt: 2 }],
      });

    const csv = await exportTransmittalRegister(db as never, PROJECT_ID);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('transmittal_no,subject,purpose_code,issued_by,issued_at,ack_summary');
    expect(lines[1]).toContain('T-001');
    // Subject with comma should be quoted
    expect(lines[1]).toContain('"Foundation, drawings"');
    expect(lines[1]).toContain('ACKED:2');
  });
});

// --- Test 9: exportRfiRegister produces valid CSV ---
describe('exportRfiRegister', () => {
  it('should produce CSV with response counts', async () => {
    const { db, mockAll, mockFirst } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'rfi-001', project_id: PROJECT_ID, rfi_no: 'RFI-001',
          thread_id: 'th-001', title: 'Test', status: 'ANSWERED',
          raised_by_party_id: PARTY_ID, raised_at: 1700000000,
          due_at: 1700086400, closed_at: null,
        },
      ],
    });
    // Response count
    mockFirst.mockResolvedValueOnce({ cnt: 3 });

    const csv = await exportRfiRegister(db as never, PROJECT_ID);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('rfi_no,title,status,raised_by,raised_at,due_at,closed_at,response_count');
    expect(lines[1]).toContain('RFI-001');
    expect(lines[1]).toContain('3');
  });
});

// --- Test 10: exportCommsLog produces chronological log ---
describe('exportCommsLog', () => {
  it('should produce chronological message log', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'msg-001', thread_id: 'th-001', project_id: PROJECT_ID,
          direction: 'OUTBOUND', channel: 'PORTAL', from_party_id: PARTY_ID,
          body: 'Please review the attached drawings.',
          sent_at: 1700000000, created_by: USER_ID,
          in_reply_to_message_id: null,
          thread_type: 'RFI', subject: 'Cable routing',
        },
      ],
    });

    const csv = await exportCommsLog(db as never, PROJECT_ID);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('sent_at,thread_type,subject,direction,from_party,body_preview');
    expect(lines[1]).toContain('RFI');
    expect(lines[1]).toContain('Cable routing');
  });
});

// --- Test 11: createTransmittal AI tool ---
describe('createTransmittal AI tool', () => {
  it('should validate createTransmittal schema for AI tool input', () => {
    const result = createTransmittalSchema.safeParse({
      projectId: PROJECT_ID,
      subject: 'Test transmittal',
      purposeCode: 'IFI',
      issuedBy: USER_ID,
      items: [{ versionId: 'ver-001', requiredAction: 'INFORMATION' }],
      recipients: [{ partyId: PARTY_ID, deliveryMethod: 'EMAIL' }],
    });

    expect(result.success).toBe(true);
  });
});

// --- Test 12: manageRFI AI tool create action ---
describe('manageRFI AI tool', () => {
  it('should validate createRfi schema for AI tool create input', () => {
    const result = createRfiSchema.safeParse({
      projectId: PROJECT_ID,
      title: 'Battery sizing clarification',
      raisedByPartyId: PARTY_ID,
      createdBy: USER_ID,
      links: [{ versionId: 'ver-001', linkType: 'REFERENCE' }],
    });

    expect(result.success).toBe(true);
  });
});

// --- Test 13: respondToRfi terminal-state guard comprehensive ---
describe('respondToRfi terminal-state guard (comprehensive)', () => {
  it('should allow response to OPEN RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'OPEN' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: 'msg-001',
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(true);
    expect(result.responseId).toBeDefined();
    expect(result.responseId.length).toBeGreaterThan(0);
  });

  it('should allow response to ANSWERED RFI', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ status: 'ANSWERED' });

    const result = await respondToRfi(db as never, {
      rfiId: 'rfi-001',
      messageId: 'msg-002',
      respondedByPartyId: PARTY_ID,
    });

    expect(result.success).toBe(true);
    expect(result.responseId).toBeDefined();
  });
});

// --- Test 14: sendTransmittalNotification without API key ---
describe('sendTransmittalNotification', () => {
  it('should return false when RESEND_API_KEY is not set', async () => {
    const originalKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;

    const result = await sendTransmittalNotification({
      transmittalId: 't-001',
      subject: 'Test',
      recipientCount: 1,
    });

    expect(result).toBe(false);

    if (originalKey) process.env.RESEND_API_KEY = originalKey;
  });
});

// --- Test 15: Zod validation rejects invalid ack status ---
describe('Zod validation', () => {
  it('should reject ack with status PENDING via schema', () => {
    const result = ackTransmittalSchema.safeParse({
      recipientId: 'rec-001',
      partyId: PARTY_ID,
      ackStatus: 'PENDING',
    });
    expect(result.success).toBe(false);
  });

  it('should reject createTransmittal with empty items', () => {
    const result = createTransmittalSchema.safeParse({
      projectId: PROJECT_ID,
      subject: 'Test',
      purposeCode: 'IFI',
      issuedBy: USER_ID,
      items: [],
      recipients: [{ partyId: PARTY_ID, deliveryMethod: 'PORTAL' }],
    });
    expect(result.success).toBe(false);
  });
});
