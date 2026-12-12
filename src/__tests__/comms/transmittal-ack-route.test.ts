/**
 * Unit tests for POST /api/v1/transmittals/t/[token]/ack (EBATT-217 Sprint 4).
 *
 * Covers 4 cases per sub-plan §6: valid token + ACKED, expired token → 410,
 * cross-transmittal recipient → 403, already-ACKED idempotent → 200 +
 * alreadyAcked:true.
 *
 * Uses vi.resetModules() + dynamic import to reset in-memory rate limiter
 * state between tests (same pattern as feedback-route.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// --- Module mocks ---

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: unknown }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers,
    }),
  },
  NextRequest: vi.fn(),
}));

vi.mock('server-only', () => ({}));

const mockResolveToken = vi.fn();
vi.mock('@/lib/comms/transmittal-tokens', () => ({
  resolveTransmittalToken: (...args: unknown[]) => mockResolveToken(...args),
  generateTransmittalToken: vi.fn(),
}));

const mockAckTransmittal = vi.fn();
vi.mock('@/lib/comms/transmittal-queries', () => ({
  ackTransmittal: (...args: unknown[]) => mockAckTransmittal(...args),
}));

const mockRecompute = vi.fn();
vi.mock('@/lib/comms/auto-advance', () => ({
  recomputeTransmittalAutoAdvance: (...args: unknown[]) => mockRecompute(...args),
}));

vi.mock('@/lib/doc-register/event-ledger', () => ({
  getLatestEventHash: vi.fn().mockResolvedValue(null),
  computeEventHash: vi.fn().mockResolvedValue('event-hash-hex'),
}));

const TOKEN = 'header.sig';
const TRANSMITTAL_ID = 'tx-001';
const RECIPIENT_ID = 'r-001';
const OTHER_TRANSMITTAL_ID = 'tx-other';
const PARTY_ID = 'eng@example.com';

interface MockStmt {
  bind: ReturnType<typeof vi.fn>;
  first: ReturnType<typeof vi.fn>;
  all: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
}

/**
 * Build a D1 mock. `recipientRow` controls what the cross-transmittal guard
 * SELECT returns. The ACKED-event INSERT path is exercised via .run().
 */
function makeDb(recipientRow: { transmittal_id: string } | null): {
  DB: unknown;
  runs: unknown[][];
} {
  const runs: unknown[][] = [];
  const prepareImpl = (sql: string): MockStmt => {
    const stmt: MockStmt = {
      bind: vi.fn(),
      first: vi.fn(),
      all: vi.fn(),
      run: vi.fn().mockImplementation(() => {
        runs.push([sql]);
        return Promise.resolve({ success: true, meta: { changes: 1 } });
      }),
    };
    stmt.bind.mockReturnValue(stmt);
    if (sql.includes('SELECT transmittal_id FROM transmittal_recipients')) {
      stmt.first.mockResolvedValue(recipientRow);
    } else if (sql.includes('FROM transmittal_items ti')) {
      // writeAckedEvent lookup → return a row so INSERT path runs.
      stmt.first.mockResolvedValue({
        doc_id: 'doc-001',
        tenant_id: 'tenant-001',
        project_id: 'proj-001',
      });
    } else {
      stmt.first.mockResolvedValue(null);
      stmt.all.mockResolvedValue({ results: [] });
    }
    return stmt;
  };
  const DB = { prepare: vi.fn(prepareImpl) };
  return { DB, runs };
}

function makeRequest(body: unknown, ipNo: string): unknown {
  const headers = new Headers();
  headers.set('cf-connecting-ip', ipNo);
  return {
    json: () => Promise.resolve(body),
    headers,
  };
}

let ipCounter = 0;

describe('POST /api/v1/transmittals/t/[token]/ack', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    ipCounter += 1;
    process.env.TRANSMITTAL_TOKEN_SECRET = 'test-secret-for-sprint4-ack-route';
  });

  async function callPOST(
    body: unknown,
    dbMock: unknown,
  ): Promise<{ body: Record<string, unknown>; status: number }> {
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for('__cloudflare-context__')
    ] = { env: { DB: dbMock } };
    const { POST } = await import(
      '@/app/api/v1/transmittals/t/[token]/ack/route'
    );
    const req = makeRequest(body, `1.2.3.${ipCounter % 250}`);
    const res = (await POST(req as never, {
      params: Promise.resolve({ token: TOKEN }),
    })) as unknown as { body: Record<string, unknown>; status: number };
    return res;
  }

  it('case 1 — valid token + ACKED ⇒ 200 acknowledged:true, autoAdvance set', async () => {
    mockResolveToken.mockResolvedValue({
      valid: true,
      payload: { transmittalId: TRANSMITTAL_ID, exp: Date.now() / 1000 + 3600 },
    });
    mockAckTransmittal.mockResolvedValue({ success: true });
    mockRecompute.mockResolvedValue({
      advanced: true,
      docsAdvanced: ['doc-001'],
    });
    const { DB } = makeDb({ transmittal_id: TRANSMITTAL_ID });

    const res = await callPOST(
      {
        recipientId: RECIPIENT_ID,
        partyId: PARTY_ID,
        ackStatus: 'ACKED',
      },
      DB,
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      acknowledged: true,
      alreadyAcked: false,
      autoAdvance: { advanced: true, docsAdvanced: ['doc-001'] },
    });
    expect(mockAckTransmittal).toHaveBeenCalledTimes(1);
    expect(mockRecompute).toHaveBeenCalledWith(
      expect.anything(),
      TRANSMITTAL_ID,
      PARTY_ID,
    );
  });

  it('case 2 — expired token ⇒ 410 expired', async () => {
    mockResolveToken.mockResolvedValue({ valid: false, reason: 'expired' });
    const { DB } = makeDb(null);

    const res = await callPOST(
      {
        recipientId: RECIPIENT_ID,
        partyId: PARTY_ID,
        ackStatus: 'ACKED',
      },
      DB,
    );

    expect(res.status).toBe(410);
    expect(res.body).toMatchObject({ error: 'expired' });
    expect(mockAckTransmittal).not.toHaveBeenCalled();
    expect(mockRecompute).not.toHaveBeenCalled();
  });

  it('case 3 — recipient belongs to different transmittal ⇒ 403 recipient_transmittal_mismatch', async () => {
    mockResolveToken.mockResolvedValue({
      valid: true,
      payload: { transmittalId: TRANSMITTAL_ID, exp: Date.now() / 1000 + 3600 },
    });
    // Recipient exists but points at a different transmittal.
    const { DB } = makeDb({ transmittal_id: OTHER_TRANSMITTAL_ID });

    const res = await callPOST(
      {
        recipientId: RECIPIENT_ID,
        partyId: PARTY_ID,
        ackStatus: 'ACKED',
      },
      DB,
    );

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ error: 'recipient_transmittal_mismatch' });
    expect(mockAckTransmittal).not.toHaveBeenCalled();
    expect(mockRecompute).not.toHaveBeenCalled();
  });

  it('case 4 — already-ACKED idempotent ⇒ 200 alreadyAcked:true, autoAdvance null', async () => {
    mockResolveToken.mockResolvedValue({
      valid: true,
      payload: { transmittalId: TRANSMITTAL_ID, exp: Date.now() / 1000 + 3600 },
    });
    mockAckTransmittal.mockResolvedValue({
      success: false,
      error: 'Acknowledgment already finalized',
    });
    const { DB } = makeDb({ transmittal_id: TRANSMITTAL_ID });

    const res = await callPOST(
      {
        recipientId: RECIPIENT_ID,
        partyId: PARTY_ID,
        ackStatus: 'ACKED',
      },
      DB,
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      acknowledged: true,
      alreadyAcked: true,
      autoAdvance: null,
    });
    // Idempotent path must NOT recompute auto-advance or write ACKED event.
    expect(mockRecompute).not.toHaveBeenCalled();
  });
});
