/**
 * Unit tests for manufacturer-scoped comms queries and routes (EBATT-029D Sprint 3).
 * Tests: listTransmittalsForRecipient, listRfisForParty, and manufacturer API routes,
 * and the MT_BF_2 respond party gate (R1–R6, EBATT-638).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  listTransmittalsForRecipient,
  formatIssuerName,
  issuerNameFor,
  ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS,
} from '@/lib/comms/transmittal-queries';
import { listRfisForParty } from '@/lib/comms/rfi-queries';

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

const PARTY_ID = '42'; // manufacturer_profiles.id as string

// --- listTransmittalsForRecipient tests ---

describe('listTransmittalsForRecipient', () => {
  it('should return transmittals where party_id matches', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'tx-001',
          transmittal_no: 'T-001',
          subject: 'Design review docs',
          purpose_code: 'IFR',
          issued_at: ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS,
          issuer_first_name: 'Ada',
          issuer_last_name: 'Lovelace',
          issuer_company_name: 'Analytical Engines Ltd',
          due_ack_at: null,
          recipient_id: 'recip-001',
          ack_status: 'PENDING',
          acked_at: null,
        },
        {
          id: 'tx-002',
          transmittal_no: 'T-002',
          subject: 'As-built package',
          purpose_code: 'AS_BUILT',
          issued_at: ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS + 1000,
          issuer_first_name: null,
          issuer_last_name: null,
          issuer_company_name: 'Analytical Engines Ltd',
          due_ack_at: 1712500000,
          recipient_id: 'recip-002',
          ack_status: 'ACKED',
          acked_at: 1712450000,
        },
      ],
    });

    const result = await listTransmittalsForRecipient(db as never, PARTY_ID);

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('tx-001');
    expect(result[0].transmittalNo).toBe('T-001');
    expect(result[0].recipientId).toBe('recip-001');
    expect(result[0].ackStatus).toBe('PENDING');
    expect(result[0].issuedByName).toBe('Ada Lovelace (Analytical Engines Ltd)');
    expect('issuedBy' in result[0]).toBe(false);
    expect(result[1].ackStatus).toBe('ACKED');
    expect(result[1].ackedAt).toBe(1712450000);
    expect(result[1].issuedByName).toBe('Analytical Engines Ltd');
  });

  it('should return empty array when no transmittals for party', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await listTransmittalsForRecipient(db as never, PARTY_ID);

    expect(result).toHaveLength(0);
    expect(Array.isArray(result)).toBe(true);
  });

  it('should include recipientId needed for ack endpoint', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'tx-001',
          transmittal_no: 'T-001',
          subject: 'Test',
          purpose_code: 'IFI',
          issued_at: ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS,
          issuer_first_name: 'Ada',
          issuer_last_name: 'Lovelace',
          issuer_company_name: 'Analytical Engines Ltd',
          due_ack_at: null,
          recipient_id: 'recip-specific-uuid',
          ack_status: 'PENDING',
          acked_at: null,
        },
      ],
    });

    const result = await listTransmittalsForRecipient(db as never, PARTY_ID);

    expect(result[0].recipientId).toBe('recip-specific-uuid');
  });
});

// --- formatIssuerName / issuerNameFor (EBATT-873) ---

describe('formatIssuerName / issuerNameFor', () => {
  it('formats person + company, company-only, person-only and all-null', () => {
    expect(formatIssuerName('Ada', 'Lovelace', 'Analytical Engines Ltd')).toBe(
      'Ada Lovelace (Analytical Engines Ltd)',
    );
    expect(formatIssuerName(null, null, 'Analytical Engines Ltd')).toBe('Analytical Engines Ltd');
    expect(formatIssuerName('Ada', 'Lovelace', null)).toBe('Ada Lovelace');
    expect(formatIssuerName(null, null, null)).toBe('Name not given');
    expect(formatIssuerName('  ', '', '   ')).toBe('Name not given');
  });

  it('drops any name or company that contains "@"', () => {
    expect(formatIssuerName('ada@example.com', null, null)).toBe('Name not given');
    expect(formatIssuerName('Ada', 'lovelace@example.com', 'Analytical Engines Ltd')).toBe(
      'Ada (Analytical Engines Ltd)',
    );
    expect(formatIssuerName('Ada', 'Lovelace', 'sales@example.com')).toBe('Ada Lovelace');
  });

  it('shows a name only at or after the cutoff, in epoch seconds', () => {
    expect(
      issuerNameFor(
        ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS - 1,
        'Ada',
        'Lovelace',
        'Analytical Engines Ltd',
      ),
    ).toBe('Name not given');
    expect(
      issuerNameFor(
        ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS,
        'Ada',
        'Lovelace',
        'Analytical Engines Ltd',
      ),
    ).toBe('Ada Lovelace (Analytical Engines Ltd)');
  });
});

// --- listRfisForParty tests ---

describe('listRfisForParty', () => {
  it('should return RFIs on projects where party has received transmittals', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'rfi-001',
          project_id: 'proj-001',
          rfi_no: 'RFI-001',
          thread_id: 'thread-001',
          title: 'Clarification on battery spec',
          status: 'OPEN',
          raised_by_party_id: 'user-001',
          raised_at: 1712400000,
          due_at: 1712500000,
          closed_at: null,
        },
      ],
    });

    const result = await listRfisForParty(db as never, PARTY_ID);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('rfi-001');
    expect(result[0].rfiNo).toBe('RFI-001');
    expect(result[0].status).toBe('OPEN');
    expect(result[0].title).toBe('Clarification on battery spec');
  });

  it('should filter by status when provided', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    await listRfisForParty(db as never, PARTY_ID, 'ANSWERED');

    // Should bind both partyId and status filter
    expect(mockBind).toHaveBeenCalledWith(PARTY_ID, 'ANSWERED');
  });

  it('should return empty array when no RFIs for party', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await listRfisForParty(db as never, PARTY_ID);

    expect(result).toHaveLength(0);
  });

  it('should not bind status filter when not provided', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    await listRfisForParty(db as never, PARTY_ID);

    // Should bind only partyId (no status)
    expect(mockBind).toHaveBeenCalledWith(PARTY_ID);
  });
});

// --- Manufacturer API route tests (mock authenticateManufacturerRequest) ---

// Mock modules before importing routes
vi.mock('@/lib/api/manufacturer-auth-middleware', () => ({
  authenticateManufacturerRequest: vi.fn(),
}));

vi.mock('@/lib/comms', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/comms')>();
  return {
    ...actual,
    listTransmittalsForRecipient: vi.fn(),
    listRfisForParty: vi.fn(),
    getRfi: vi.fn(),
    postMessage: vi.fn(),
    respondToRfi: vi.fn(),
  };
});

vi.mock('@/lib/comms/transmittal-authz', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/comms/transmittal-authz')>();
  return { ...actual, isPartyToRfiProject: vi.fn() };
});

import { authenticateManufacturerRequest } from '@/lib/api/manufacturer-auth-middleware';
import { GET as getTransmittalsRoute } from '@/app/api/v1/manufacturer/transmittals/route';
import { GET as getRfisRoute } from '@/app/api/v1/manufacturer/rfis/route';
import { POST as respondRoute } from '@/app/api/v1/manufacturer/rfis/[id]/respond/route';
import {
  listTransmittalsForRecipient as mockListTransmittals,
  listRfisForParty as mockListRfis,
  getRfi as mockGetRfi,
  postMessage as mockPostMessage,
  respondToRfi as mockRespondToRfi,
} from '@/lib/comms';
import { isPartyToRfiProject as mockIsParty } from '@/lib/comms/transmittal-authz';

const mockAuth = authenticateManufacturerRequest as ReturnType<typeof vi.fn>;
const mockListT = mockListTransmittals as ReturnType<typeof vi.fn>;
const mockListR = mockListRfis as ReturnType<typeof vi.fn>;
const mockRfi = mockGetRfi as ReturnType<typeof vi.fn>;
const mockPost = mockPostMessage as ReturnType<typeof vi.fn>;
const mockRespond = mockRespondToRfi as ReturnType<typeof vi.fn>;
const mockParty = mockIsParty as ReturnType<typeof vi.fn>;

// Mock cloudflare context
(globalThis as any)[Symbol.for('__cloudflare-context__')] = {
  env: { DB: {} },
};

function createMockRequest(url: string): any {
  return new Request(url);
}

describe('GET /api/v1/manufacturer/transmittals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return 401 without manufacturer auth', async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: 'Manufacturer authentication required',
      status: 401,
    });

    const res = await getTransmittalsRoute(createMockRequest('https://ebatt.ai/api/v1/manufacturer/transmittals'));
    expect(res.status).toBe(401);
  });

  it('should return transmittal list for authenticated manufacturer', async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 42, manufacturerUserId: 'mu-001', email: 'test@mfr.com', role: 'admin', sessionId: 's1' },
    });
    mockListT.mockResolvedValueOnce([
      { id: 'tx-001', transmittalNo: 'T-001', subject: 'Test', purposeCode: 'IFR', issuedAt: ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS, issuedByName: 'Ada Lovelace (Analytical Engines Ltd)', dueAckAt: null, recipientId: 'r1', ackStatus: 'PENDING', ackedAt: null },
    ]);

    const res = await getTransmittalsRoute(createMockRequest('https://ebatt.ai/api/v1/manufacturer/transmittals'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.transmittals).toHaveLength(1);
    expect(data.result.transmittals[0].id).toBe('tx-001');
    expect(data.result.transmittals[0].issuedByName).toBe('Ada Lovelace (Analytical Engines Ltd)');
    expect(data.result.transmittals[0].issuedBy).toBeUndefined();
    expect(mockListT).toHaveBeenCalledWith(expect.anything(), '42');
  });
});

describe('GET /api/v1/manufacturer/rfis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return 401 without manufacturer auth', async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: 'Manufacturer authentication required',
      status: 401,
    });

    const res = await getRfisRoute(createMockRequest('https://ebatt.ai/api/v1/manufacturer/rfis'));
    expect(res.status).toBe(401);
  });

  it('should filter by status query param', async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 42, manufacturerUserId: 'mu-001', email: 'test@mfr.com', role: 'admin', sessionId: 's1' },
    });
    mockListR.mockResolvedValueOnce([]);

    const res = await getRfisRoute(createMockRequest('https://ebatt.ai/api/v1/manufacturer/rfis?status=OPEN'));
    expect(res.status).toBe(200);
    expect(mockListR).toHaveBeenCalledWith(expect.anything(), '42', 'OPEN');
  });

  it('should reject invalid status filter', async () => {
    mockAuth.mockResolvedValueOnce({
      success: true,
      context: { manufacturerId: 42, manufacturerUserId: 'mu-001', email: 'test@mfr.com', role: 'admin', sessionId: 's1' },
    });

    const res = await getRfisRoute(createMockRequest('https://ebatt.ai/api/v1/manufacturer/rfis?status=INVALID'));
    expect(res.status).toBe(400);
  });
});

// --- MT_BF_2: manufacturer RFI respond party gate (EBATT-638) ---

const RFI_ID = '638e0000-0000-4000-8000-000000000101';
const PROJECT_ID = '638e0000-0000-4000-8000-000000000401';
const THREAD_ID = '638e0000-0000-4000-8000-000000000201';

function authOk(): unknown {
  return {
    success: true,
    context: {
      manufacturerId: 42,
      manufacturerUserId: 'mu-001',
      email: 'test@mfr.com',
      role: 'admin',
      sessionId: 's1',
    },
  };
}

async function callRespond(body: unknown, id = RFI_ID): Promise<Response> {
  const req = new Request(`https://ebatt.ai/api/v1/manufacturer/rfis/${id}/respond`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
  return respondRoute(req as never, { params: Promise.resolve({ id }) });
}

describe('POST /api/v1/manufacturer/rfis/[id]/respond — MT_BF_2 party gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockReset();
    mockRfi.mockReset();
    mockPost.mockReset();
    mockRespond.mockReset();
    mockParty.mockReset();
  });

  it('R1: should return 401 without manufacturer auth and never read the RFI', async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: 'Manufacturer authentication required',
      status: 401,
    });

    const res = await callRespond({ body: 'Hello' });

    expect(res.status).toBe(401);
    expect(mockRfi).not.toHaveBeenCalled();
  });

  it('R2: should return the unknown-id 404 for a non-party and write nothing', async () => {
    mockAuth.mockResolvedValueOnce(authOk());
    mockRfi.mockResolvedValueOnce({ id: RFI_ID, projectId: PROJECT_ID, threadId: THREAD_ID });
    mockParty.mockResolvedValueOnce(false);

    const res = await callRespond({ body: 'Hello' });
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('RFI not found');
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockRespond).not.toHaveBeenCalled();
    expect(mockParty).toHaveBeenCalledWith(expect.anything(), PROJECT_ID, '42');
  });

  it('R3: should make the non-party 404 indistinguishable from the unknown-id 404', async () => {
    mockAuth.mockResolvedValueOnce(authOk());
    mockRfi.mockResolvedValueOnce({ id: RFI_ID, projectId: PROJECT_ID, threadId: THREAD_ID });
    mockParty.mockResolvedValueOnce(false);
    const denied = await callRespond({ body: 'Hello' });
    const deniedBody = await denied.json();

    mockAuth.mockResolvedValueOnce(authOk());
    mockRfi.mockResolvedValueOnce(null);
    const unknown = await callRespond({ body: 'Hello' });
    const unknownBody = await unknown.json();

    expect(unknown.status).toBe(denied.status);
    expect(unknownBody.error).toEqual(deniedBody.error);
    expect(unknownBody.metadata.apiVersion).toBe(deniedBody.metadata.apiVersion);
    expect(unknownBody.success).toBe(deniedBody.success);
    expect(mockParty).toHaveBeenCalledTimes(1);
  });

  it('R4: should admit a party and return 201 with the documented result', async () => {
    mockAuth.mockResolvedValueOnce(authOk());
    mockRfi.mockResolvedValueOnce({ id: RFI_ID, projectId: PROJECT_ID, threadId: THREAD_ID });
    mockParty.mockResolvedValueOnce(true);
    mockPost.mockResolvedValueOnce('msg-1');
    mockRespond.mockResolvedValueOnce({ success: true, responseId: 'resp-1' });

    const res = await callRespond({ body: 'Hello' });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.result).toEqual({ responseId: 'resp-1', messageId: 'msg-1' });
    expect(mockPost).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fromPartyId: '42', threadId: THREAD_ID, projectId: PROJECT_ID }),
    );
  });

  it('R5: should reject an invalid body with 400 before the RFI read', async () => {
    mockAuth.mockResolvedValueOnce(authOk());

    const res = await callRespond({});
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe('Invalid response input');
    expect(mockRfi).not.toHaveBeenCalled();
  });

  it('R6: should keep the library 400 for a party on a terminal RFI', async () => {
    mockAuth.mockResolvedValueOnce(authOk());
    mockRfi.mockResolvedValueOnce({ id: RFI_ID, projectId: PROJECT_ID, threadId: THREAD_ID });
    mockParty.mockResolvedValueOnce(true);
    mockPost.mockResolvedValueOnce('msg-1');
    mockRespond.mockResolvedValueOnce({
      success: false,
      responseId: '',
      error: 'Cannot respond to CLOSED RFI',
    });

    const res = await callRespond({ body: 'Hello' });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe('Cannot respond to CLOSED RFI');
  });
});
