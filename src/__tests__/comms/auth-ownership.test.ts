/**
 * Tests for project ownership enforcement on RFI/transmittal sub-resource routes.
 * BUG-FIX-28: 8 tests covering 403 unauthorized, 200 authorized, and 404 not found.
 * EBATT-523 Sprint 2: transition route A1–A6 (missing RFI ≡ unowned → 403; query-layer binding + result mapping).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { transitionRfiStatusForUser } from '@/lib/comms';

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/api/tenant', () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: 'ebatt',
    domain: 'ebatt.ai',
    corsOrigin: 'https://ebatt.ai',
  }),
}));

// Mock comms library functions to avoid real D1 calls in the business logic layer
vi.mock('@/lib/comms', async () => {
  const { z } = await import('zod');
  return {
    respondToRfi: vi.fn().mockResolvedValue({ success: true, responseId: 'resp-001' }),
    transitionRfiStatusForUser: vi.fn().mockResolvedValue({ ok: true }),
    rfiStatusEnum: z.enum(['OPEN', 'ANSWERED', 'CLOSED', 'VOID']),
    ackTransmittal: vi.fn().mockResolvedValue({ success: true }),
    ackTransmittalSchema: {
      safeParse: vi.fn().mockReturnValue({
        success: true,
        data: { recipientId: 'recip-001', partyId: 'party-001', ackStatus: 'ACKNOWLEDGED' },
      }),
    },
  };
});

const OWNER_USER_ID = 'user-owner';
const OTHER_USER_ID = 'user-other';
const PROJECT_ID = 'proj-001';
const RFI_ID = 'rfi-001';
const TRANSMITTAL_ID = 'tx-001';
const DENIED_MESSAGE = 'Project not found or access denied';

const mockTransition = vi.mocked(transitionRfiStatusForUser);

// --- D1 mock ---

const mockFirst = vi.fn();
const mockBind = vi.fn();
const mockStatement = { bind: mockBind, first: mockFirst, all: vi.fn(), run: vi.fn() };
mockBind.mockReturnValue(mockStatement);

const mockDb = {
  prepare: vi.fn().mockReturnValue(mockStatement),
  batch: vi.fn().mockResolvedValue([]),
  dump: vi.fn(),
  exec: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockBind.mockReturnValue(mockStatement);
  mockDb.prepare.mockReturnValue(mockStatement);
  (globalThis as any)[Symbol.for('__cloudflare-context__')] = {
    env: { DB: mockDb },
  };
});

function authSuccess(userId: string = OWNER_USER_ID) {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId,
      email: 'test@ebatt.ai',
      tenantId: 'ebatt',
      role: 'user',
    },
  };
}

/**
 * Configure mockFirst to handle the sequence of D1 calls:
 * 1st call: resource lookup (rfis/transmittals) → returns project_id
 * 2nd call: the comms project gate (verifyCommsProjectOwnership) → returns row or null
 */
function setupOwnershipMocks(
  resourceExists: boolean,
  ownerMatches: boolean,
): void {
  let callCount = 0;
  mockFirst.mockImplementation(() => {
    callCount++;
    if (callCount === 1) {
      // Resource lookup (SELECT project_id FROM rfis/transmittals)
      return resourceExists ? { project_id: PROJECT_ID } : null;
    }
    if (callCount === 2) {
      // Ownership check through the comms project gate (project-gate.ts)
      return ownerMatches ? { id: PROJECT_ID } : null;
    }
    return null;
  });
}

// ==================== RFI Respond ====================

describe('POST /api/v1/rfis/[id]/respond — ownership', () => {
  async function callRespondRoute(userId: string): Promise<Response> {
    const { POST } = await import(
      '@/app/api/v1/rfis/[id]/respond/route'
    );
    const req = new NextRequest('http://localhost/api/v1/rfis/rfi-001/respond', {
      method: 'POST',
      body: JSON.stringify({
        messageId: 'msg-001',
        respondedByPartyId: 'party-001',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    mockAuth.mockResolvedValueOnce(authSuccess(userId));
    return POST(req, { params: Promise.resolve({ id: RFI_ID }) });
  }

  it('returns 403 when user does not own the project', async () => {
    setupOwnershipMocks(true, false);
    const res = await callRespondRoute(OTHER_USER_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe('authorization_error');
  });

  it('succeeds when user owns the project', async () => {
    setupOwnershipMocks(true, true);
    const res = await callRespondRoute(OWNER_USER_ID);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('returns 404 when RFI does not exist', async () => {
    setupOwnershipMocks(false, false);
    const res = await callRespondRoute(OWNER_USER_ID);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('RFI not found');
  });
});

// ==================== RFI Transition ====================

describe('POST /api/v1/rfis/[id]/transition — ownership', () => {
  async function callTransitionRoute(userId: string, newStatus = 'CLOSED'): Promise<Response> {
    const { POST } = await import(
      '@/app/api/v1/rfis/[id]/transition/route'
    );
    const req = new NextRequest('http://localhost/api/v1/rfis/rfi-001/transition', {
      method: 'POST',
      body: JSON.stringify({ newStatus }),
      headers: { 'Content-Type': 'application/json' },
    });
    mockAuth.mockResolvedValueOnce(authSuccess(userId));
    return POST(req, { params: Promise.resolve({ id: RFI_ID }) });
  }

  it('returns 403 when user does not own the project', async () => {
    setupOwnershipMocks(true, false);
    const res = await callTransitionRoute(OTHER_USER_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe('authorization_error');
  });

  it('succeeds when user owns the project', async () => {
    setupOwnershipMocks(true, true);
    const res = await callTransitionRoute(OWNER_USER_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('A1: should return 403 authorization_error for a missing RFI (was 404)', async () => {
    setupOwnershipMocks(false, false);
    const res = await callTransitionRoute(OWNER_USER_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe('authorization_error');
    expect(body.error.message).toBe(DENIED_MESSAGE);
  });

  it('A2: should answer an unowned RFI and a missing RFI identically', async () => {
    setupOwnershipMocks(true, false);
    const unowned = await callTransitionRoute(OTHER_USER_ID);
    setupOwnershipMocks(false, false);
    const missing = await callTransitionRoute(OTHER_USER_ID);
    expect(unowned.status).toBe(missing.status);
    expect((await unowned.json()).error).toStrictEqual((await missing.json()).error);
  });

  it('A3: should call transitionRfiStatusForUser with projectId null and the caller ctx', async () => {
    setupOwnershipMocks(true, true);
    const res = await callTransitionRoute(OWNER_USER_ID);
    expect(res.status).toBe(200);
    expect(mockTransition).toHaveBeenCalledTimes(1);
    expect(mockTransition).toHaveBeenCalledWith(
      mockDb,
      { rfiId: RFI_ID, newStatus: 'CLOSED', projectId: null },
      { userId: OWNER_USER_ID, tenantId: 'ebatt' },
    );
  });

  it('A4: should not call transitionRfiStatusForUser for an unowned or a missing RFI', async () => {
    setupOwnershipMocks(true, false);
    await callTransitionRoute(OTHER_USER_ID);
    expect(mockTransition).not.toHaveBeenCalled();
    setupOwnershipMocks(false, false);
    await callTransitionRoute(OWNER_USER_ID);
    expect(mockTransition).not.toHaveBeenCalled();
  });

  it('A5: should map the query layer RFI_NOT_FOUND to the same 403 as a missing RFI', async () => {
    setupOwnershipMocks(false, false);
    const missingBody = await (await callTransitionRoute(OWNER_USER_ID)).json();
    setupOwnershipMocks(true, true);
    mockTransition.mockResolvedValueOnce({ ok: false, reason: 'RFI_NOT_FOUND' });
    const res = await callTransitionRoute(OWNER_USER_ID);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toStrictEqual(missingBody.error);
  });

  it('A6: should map INVALID_TRANSITION to a 400 validation_error with the query message', async () => {
    setupOwnershipMocks(true, true);
    mockTransition.mockResolvedValueOnce({
      ok: false,
      reason: 'INVALID_TRANSITION',
      error: 'Cannot transition from OPEN to CLOSED',
    });
    const res = await callTransitionRoute(OWNER_USER_ID);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('Cannot transition from OPEN to CLOSED');
  });
});

// ==================== Transmittal Ack ====================

describe('POST /api/v1/transmittals/[id]/ack — ownership', () => {
  async function callAckRoute(userId: string): Promise<Response> {
    const { POST } = await import(
      '@/app/api/v1/transmittals/[id]/ack/route'
    );
    const req = new NextRequest('http://localhost/api/v1/transmittals/tx-001/ack', {
      method: 'POST',
      body: JSON.stringify({
        recipientId: 'recip-001',
        partyId: 'party-001',
        ackStatus: 'ACKNOWLEDGED',
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    mockAuth.mockResolvedValueOnce(authSuccess(userId));
    return POST(req, { params: Promise.resolve({ id: TRANSMITTAL_ID }) });
  }

  it('returns 403 when user does not own the project', async () => {
    setupOwnershipMocks(true, false);
    const res = await callAckRoute(OTHER_USER_ID);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe('authorization_error');
  });

  it('succeeds when user owns the project', async () => {
    setupOwnershipMocks(true, true);
    const res = await callAckRoute(OWNER_USER_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it('returns 404 when transmittal does not exist', async () => {
    setupOwnershipMocks(false, false);
    const res = await callAckRoute(OWNER_USER_ID);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.type).toBe('validation_error');
    expect(body.error.message).toBe('Transmittal not found');
  });
});
