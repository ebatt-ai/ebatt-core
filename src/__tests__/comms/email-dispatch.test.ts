/**
 * Unit tests for email-dispatch.ts (EBATT-217 Sprint 4).
 *
 * Covers 6 cases per sub-plan §6: EMAIL 200, EMAIL 401, fetch throws,
 * PORTAL skip, mixed batch, UPDATE failure after 200.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { dispatchTransmittalEmail } from '@/lib/comms/email-dispatch';

const TOKEN_SECRET = 'test-secret-for-sprint4-email-dispatch-32b-or-longer';
const RESEND_KEY = 're_test_key';
const BASE_URL = 'https://ebatt.ai';

function createMockDb() {
  const mockRun = vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } });
  const mockBind = vi.fn();
  const statement = { bind: mockBind, run: mockRun, first: vi.fn(), all: vi.fn() };
  mockBind.mockReturnValue(statement);
  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  };
  return { db, mockRun, mockBind };
}

const BASE_INPUT = {
  transmittalId: 'tx-001',
  transmittalNo: 'T-001',
  subject: 'Design Package Issue 1',
  purposeCode: 'IFR' as const,
  tokenSecret: TOKEN_SECRET,
  resendApiKey: RESEND_KEY,
  baseUrl: BASE_URL,
};

describe('dispatchTransmittalEmail', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('case 1 — EMAIL recipient, Resend 200 ⇒ sent + UPDATE fires', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'msg_abc' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    const { db, mockRun, mockBind } = createMockDb();

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'eng@example.com', deliveryMethod: 'EMAIL' },
      ],
    });

    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toEqual({
      recipientId: 'r-1',
      status: 'sent',
      emailProviderMessageId: 'msg_abc',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    // UPDATE with (messageId, recipientId)
    expect(mockRun).toHaveBeenCalledTimes(1);
    const bindCall = mockBind.mock.calls[mockBind.mock.calls.length - 1];
    expect(bindCall[0]).toBe('msg_abc');
    expect(bindCall[1]).toBe('r-1');
  });

  it('sends the privacy-source line before the signature in a text-only payload (EBATT-872)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'msg_abc' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    const { db } = createMockDb();

    await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'eng@example.com', deliveryMethod: 'EMAIL' },
      ],
    });

    const payload = JSON.parse(
      String(fetchSpy.mock.calls[0][1]?.body),
    ) as { text: string; html?: string };
    const line =
      'An eBatt.ai user gave us your email address to send you this. How we handle it: https://ebatt.ai/privacy';
    expect(payload.text).toContain(line);
    expect(payload.text.indexOf(line)).toBeLessThan(payload.text.indexOf('— eBatt.ai'));
    expect('html' in payload).toBe(false);
  });

  it('case 2 — EMAIL recipient, Resend 401 ⇒ failed resend_non_2xx + no UPDATE', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('unauthorized', { status: 401 }),
    );
    const { db, mockRun } = createMockDb();

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'eng@example.com', deliveryMethod: 'EMAIL' },
      ],
    });

    expect(result.results[0]).toEqual({
      recipientId: 'r-1',
      status: 'failed',
      error: 'resend_non_2xx',
      httpStatus: 401,
    });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('case 3 — EMAIL recipient, fetch throws ⇒ failed resend_network', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('network down'));
    const { db, mockRun } = createMockDb();

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'eng@example.com', deliveryMethod: 'EMAIL' },
      ],
    });

    expect(result.results[0]).toEqual({
      recipientId: 'r-1',
      status: 'failed',
      error: 'resend_network',
    });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('case 4 — PORTAL recipient ⇒ skipped_portal + fetch NOT called', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { db, mockRun } = createMockDb();

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'party-001', deliveryMethod: 'PORTAL' },
      ],
    });

    expect(result.results[0]).toEqual({
      recipientId: 'r-1',
      status: 'skipped_portal',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('case 5 — mixed batch (2 EMAIL, 1 PORTAL; one email fails) ⇒ 3 results, fetch × 2', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'msg_good' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('forbidden', { status: 403 }));
    const { db } = createMockDb();

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'ok@example.com', deliveryMethod: 'EMAIL' },
        { recipientId: 'r-2', partyId: 'bad@example.com', deliveryMethod: 'EMAIL' },
        { recipientId: 'r-3', partyId: 'party-xyz', deliveryMethod: 'PORTAL' },
      ],
    });

    expect(result.results).toHaveLength(3);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const byId = new Map(result.results.map((r) => [r.recipientId, r]));
    expect(byId.get('r-1')?.status).toBe('sent');
    expect(byId.get('r-2')?.status).toBe('failed');
    expect(byId.get('r-3')?.status).toBe('skipped_portal');
  });

  it('case 6 — UPDATE failure post-200 ⇒ still sent, error logged, no throw', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'msg_abc' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db, mockRun } = createMockDb();
    mockRun.mockRejectedValueOnce(new Error('D1 write failure'));

    const result = await dispatchTransmittalEmail(db as never, {
      ...BASE_INPUT,
      recipients: [
        { recipientId: 'r-1', partyId: 'eng@example.com', deliveryMethod: 'EMAIL' },
      ],
    });

    expect(result.results[0]).toEqual({
      recipientId: 'r-1',
      status: 'sent',
      emailProviderMessageId: 'msg_abc',
    });
    expect(errorSpy).toHaveBeenCalled();
    const logArg = errorSpy.mock.calls[0][0] as string;
    expect(logArg).toContain('transmittal_delivered_update_failed');
  });
});
