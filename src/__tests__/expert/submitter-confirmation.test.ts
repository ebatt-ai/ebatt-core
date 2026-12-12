/**
 * Route + helper tests for the EBATT-285 submitter confirmation email.
 *
 * SPEC §5 cases:
 *   1. Confirmation sent on success — fetch hits api.resend.com with the
 *      submitter's email + the right subject; route returns 201.
 *   2. Email send failure is fail-open — fetch rejects → route still 201,
 *      expertRequestId present (creation unaffected).
 *   3. No RESEND_API_KEY → confirmation skipped (no api.resend.com fetch); 201.
 *   4. sendResendEmail helper unit — false on empty key / {ok:false} / reject;
 *      true on {ok:true}.
 *
 * EXPERT_NOTIFICATION_EMAIL is kept UNSET so the only asserted api.resend.com
 * call is the confirmation (dispatchExpertNotification short-circuits at
 * route.ts:43 when no recipient). The __cloudflare-context__ symbol install +
 * teardown mirror src/__tests__/expert/calcom-webhook-route.test.ts; createExpertRequest
 * is mocked so the test exercises the route's dispatch path, not the credit/D1 logic.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { sendResendEmail } from '@/lib/comms/resend';

// --- Mocks for the route's collaborators (createExpertRequest internals untouched). ---
const mockAuthenticateRequest = vi.fn();
const mockVerifyOwnership = vi.fn();
const mockCreateExpertRequest = vi.fn();

vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}));
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyOwnership(...args),
}));
vi.mock('@/lib/expert/queries', () => ({
  createExpertRequest: (...args: unknown[]) => mockCreateExpertRequest(...args),
}));

const RESEND_URL = 'https://api.resend.com/emails';
const SUBMITTER = 'submitter@example.com';
const QUESTION =
  'For a 480 VDC substation battery sized to IEEE 485, what derating applies at 35 C?';

function installEnv(opts: { resendKey?: string | null } = {}): void {
  const env: Record<string, unknown> = { DB: {} };
  // EXPERT_NOTIFICATION_EMAIL intentionally unset → expert notification short-circuits.
  if (opts.resendKey !== null) env.RESEND_API_KEY = opts.resendKey ?? 'test-key';
  (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = { env };
}

function authSuccess(email: string): Record<string, unknown> {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: 'user-1',
      email,
      tenantId: 'ebatt',
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: {},
  };
}

function makeRequest(): NextRequest {
  return new NextRequest('https://ebatt.ai/api/v1/expert-requests', {
    method: 'POST',
    body: JSON.stringify({ projectId: 'proj-1', questionBody: QUESTION }),
    headers: { 'content-type': 'application/json' },
  });
}

async function callPost(req: NextRequest): Promise<Response> {
  const { POST } = await import('@/app/api/v1/expert-requests/route');
  return POST(req);
}

function resendCalls(fetchMock: ReturnType<typeof vi.fn>): unknown[][] {
  return fetchMock.mock.calls.filter((c) => c[0] === RESEND_URL);
}

beforeEach(() => {
  mockAuthenticateRequest.mockResolvedValue(authSuccess(SUBMITTER));
  mockVerifyOwnership.mockResolvedValue(true);
  mockCreateExpertRequest.mockResolvedValue({
    ok: true,
    expertRequestId: 'er-1',
    docRegisterPlaceholderId: 'dr-1',
    creditsCharged: 5,
    creditsRemaining: 5,
  });
  installEnv();
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('POST /api/v1/expert-requests — submitter confirmation (EBATT-285)', () => {
  it('case 1 — sends the confirmation to the submitter and returns 201', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    const res = await callPost(makeRequest());
    expect(res.status).toBe(201);

    const calls = resendCalls(fetchMock);
    expect(calls).toHaveLength(1); // confirmation only (expert notification skipped, no recipient)
    const body = JSON.parse((calls[0][1] as RequestInit).body as string);
    expect(body.to).toBe(SUBMITTER);
    expect(body.subject).toContain('received your expert review request');
    expect(body.text).toContain('er-1');
  });

  it('case 2 — email send failure is fail-open: route still 201, request created', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

    const res = await callPost(makeRequest());
    expect(res.status).toBe(201);

    const data = (await res.json()) as { result?: { expertRequestId?: string } };
    expect(data.result?.expertRequestId).toBe('er-1');
  });

  it('case 3 — no RESEND_API_KEY: confirmation skipped, no Resend fetch, still 201', async () => {
    installEnv({ resendKey: null });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    const res = await callPost(makeRequest());
    expect(res.status).toBe(201);
    expect(resendCalls(fetchMock)).toHaveLength(0);
  });
});

describe('sendResendEmail helper (EBATT-285)', () => {
  it('returns false on an empty apiKey and never calls fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      sendResendEmail({ apiKey: '', from: 'a@x', to: 'b@x', subject: 's' }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns true when fetch resolves ok', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    await expect(
      sendResendEmail({ apiKey: 'k', from: 'a@x', to: 'b@x', subject: 's' }),
    ).resolves.toBe(true);
  });

  it('returns false when fetch resolves a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    await expect(
      sendResendEmail({ apiKey: 'k', from: 'a@x', to: 'b@x', subject: 's' }),
    ).resolves.toBe(false);
  });

  it('returns false when fetch rejects (network error)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));
    await expect(
      sendResendEmail({ apiKey: 'k', from: 'a@x', to: 'b@x', subject: 's' }),
    ).resolves.toBe(false);
  });
});
