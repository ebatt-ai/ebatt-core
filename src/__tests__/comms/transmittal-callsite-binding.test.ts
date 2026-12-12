/**
 * EBATT-506 Sprint 2 — both createTransmittal call-sites bind the caller's
 * ProjectAuthContext and map the CreateTransmittalResult union. Cases T1–T8
 * (AI tool `createTransmittal`) and R1–R5 (POST /api/v1/transmittals).
 *
 * WHAT GREEN HERE PROVES: the call sites — ctx threading (userId + tenantId,
 * including the createAllTools → createCommsTools hop), the denial mapping
 * (PROJECT_NOT_FOUND → the shared "Project not found" / the route's 403
 * literal; INVALID_RECIPIENT → a distinct error), notification suppression on
 * denial, and that the route's 201 body carries a STRING transmittalId.
 *
 * HONEST LIMITATION: the query layer is mocked — createTransmittal is a vi.fn
 * and no SQL runs. The gate itself (argument order, namespace, order before
 * numbering, unowned ≡ nonexistent) is proven in transmittal-queries.test.ts
 * (Q1–Q6); the deployed edge by scripts/verify-ebatt-506-transmittal-authz-runtime.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  tool: (t: unknown) => t,
}));
// Route and tool both import createTransmittal from the barrel, so one mock covers both.
vi.mock('@/lib/comms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/comms')>()),
  createTransmittal: vi.fn(),
}));
vi.mock('@/lib/comms/notify', () => ({
  sendTransmittalNotification: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/lib/api/auth-middleware', () => ({
  authenticateRequest: vi.fn(),
}));

import { createTransmittal } from '@/lib/comms';
import { sendTransmittalNotification } from '@/lib/comms/notify';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { createCommsTools, INVALID_RECIPIENT_MESSAGE } from '@/lib/ai/tools/comms-tools';
import { createAllTools } from '@/lib/ai/tools';
import { buildProjectNotFoundResult } from '@/lib/ai/tools/auth-required';
import { POST } from '@/app/api/v1/transmittals/route';
import type { AIEnv } from '@/lib/ai/provider';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const USER_ID = 'user-506';
const TENANT_ID = 'tenant-506';
const PROJECT_ID = 'pw-506';
const OTHER_PROJECT_ID = 'pw-506-nonexistent';
const TX_ID = 'tx-1';

const DB = { tag: 'db' } as unknown as AIEnv['DB'];
const TOOL_CTX = { toolCallId: 't1', messages: [] } as never;
const DENIED = { ok: false as const, reason: 'PROJECT_NOT_FOUND' as const };
const BAD_RECIPIENT = { ok: false as const, reason: 'INVALID_RECIPIENT' as const };

const mockCreate = vi.mocked(createTransmittal);
const mockNotify = vi.mocked(sendTransmittalNotification);
const mockAuth = vi.mocked(authenticateRequest);

const PARAMS = {
  subject: 'EBATT-506 call-site',
  purposeCode: 'IFR' as const,
  items: [{ versionId: 'ver-506', requiredAction: 'REVIEW' as const }],
  recipients: [{ partyId: 'party-506', deliveryMethod: 'EMAIL' as const }],
};

async function runTool(
  projectId: string,
  userId: string = USER_ID,
  tenantId?: string,
): Promise<unknown> {
  const tools = createCommsTools({ DB } as AIEnv, testActor(userId, tenantId));
  return await tools.createTransmittal.execute!({ projectId, ...PARAMS } as never, TOOL_CTX);
}

beforeEach(() => {
  mockCreate.mockReset();
  mockNotify.mockClear();
});

describe('createTransmittal AI tool (EBATT-506)', () => {
  it('T1: should return the shared Project-not-found result on PROJECT_NOT_FOUND', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const result = await runTool(PROJECT_ID);
    expect(result).toStrictEqual(buildProjectNotFoundResult(PROJECT_ID));
    expect(result).toStrictEqual({ error: 'Project not found', projectId: PROJECT_ID });
  });

  it('T2: should differ only in the echoed projectId between two denied ids', async () => {
    // "unowned ≡ nonexistent → same reason" is proven at query level (Q2/Q3);
    // here both ids get the same reason and the tool must not add a discriminator.
    mockCreate.mockResolvedValue(DENIED);
    const unowned = (await runTool(PROJECT_ID)) as Record<string, unknown>;
    const nonexistent = (await runTool(OTHER_PROJECT_ID)) as Record<string, unknown>;
    expect({ ...unowned, projectId: 'X' }).toStrictEqual({ ...nonexistent, projectId: 'X' });
    expect(unowned.projectId).toBe(PROJECT_ID);
    expect(nonexistent.projectId).toBe(OTHER_PROJECT_ID);
  });

  it('T3: should not send a notification on either denial reason', async () => {
    mockCreate.mockResolvedValueOnce(DENIED).mockResolvedValueOnce(BAD_RECIPIENT);
    await runTool(PROJECT_ID);
    await runTool(PROJECT_ID);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockNotify).not.toHaveBeenCalled();
  });

  it('T4: should return the unchanged success shape and notify once on success', async () => {
    mockCreate.mockResolvedValue({ ok: true, transmittalId: TX_ID });
    const result = await runTool(PROJECT_ID);
    expect(result).toStrictEqual({
      transmittalId: TX_ID,
      itemCount: 1,
      recipientCount: 1,
      purposeCode: 'IFR',
    });
    expect(mockNotify).toHaveBeenCalledOnce();
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ transmittalId: TX_ID }));
  });

  it('T5: should pass ctx with the default tenant, or the supplied tenant', async () => {
    mockCreate.mockResolvedValue({ ok: true, transmittalId: TX_ID });
    await runTool(PROJECT_ID);
    expect(mockCreate).toHaveBeenLastCalledWith(
      DB,
      expect.objectContaining({ projectId: PROJECT_ID, issuedBy: USER_ID }),
      { userId: USER_ID, tenantId: 'ebatt' },
    );
    await runTool(PROJECT_ID, USER_ID, TENANT_ID);
    expect(mockCreate).toHaveBeenLastCalledWith(
      DB,
      expect.objectContaining({ issuedBy: USER_ID }),
      { userId: USER_ID, tenantId: TENANT_ID },
    );
  });

  it('T6: should thread tenantId from createAllTools into the tool ctx', async () => {
    mockCreate.mockResolvedValue({ ok: true, transmittalId: TX_ID });
    const tools = createAllTools(
      { DB } as AIEnv,
      testActor(USER_ID, TENANT_ID),
      { includeProject: true, includeWorkflow: false },
    );
    // The project tier is spread in conditionally, so the static type omits it.
    const registered = (tools as unknown as Partial<ReturnType<typeof createCommsTools>>)
      .createTransmittal;
    expect(registered).toBeDefined();
    await registered!.execute!({ projectId: PROJECT_ID, ...PARAMS } as never, TOOL_CTX);
    expect(mockCreate).toHaveBeenCalledWith(DB, expect.anything(), {
      userId: USER_ID,
      tenantId: TENANT_ID,
    });
  });

  it('T7: should map INVALID_RECIPIENT to a distinct error, not Project not found', async () => {
    mockCreate.mockResolvedValue(BAD_RECIPIENT);
    const result = await runTool(PROJECT_ID);
    expect(result).toStrictEqual({ error: INVALID_RECIPIENT_MESSAGE });
    expect(result).not.toEqual(buildProjectNotFoundResult(PROJECT_ID));
  });

  it('T8: should refuse an unauthenticated caller without calling createTransmittal', async () => {
    const result = await createCommsTools({ DB } as AIEnv, testActor()).createTransmittal.execute!(
      { projectId: PROJECT_ID, ...PARAMS } as never,
      TOOL_CTX,
    );
    expect(result).toStrictEqual({ error: 'Authentication required' });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

// --- REST route ---

const routeGate = { owns: true };
const fakeDb = {
  prepare: vi.fn(() => ({
    bind: () => ({
      first: vi.fn(() => Promise.resolve(routeGate.owns ? { id: PROJECT_ID } : null)),
    }),
  })),
};
const SECRET_KEYS = ['RESEND_API_KEY', 'TRANSMITTAL_TOKEN_SECRET'] as const;
const savedEnv: Partial<Record<(typeof SECRET_KEYS)[number], string | undefined>> = {};

function postRequest(): NextRequest {
  return new NextRequest('http://localhost/api/v1/transmittals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: PROJECT_ID, issuedBy: 'body-issuer', ...PARAMS }),
  });
}

interface RouteBody {
  success: boolean;
  error: { type: string; message: string };
  result: { transmittalId: unknown };
}

async function post(): Promise<{ status: number; body: RouteBody }> {
  const res = await POST(postRequest());
  return { status: res.status, body: (await res.json()) as RouteBody };
}

describe('POST /api/v1/transmittals (EBATT-506)', () => {
  beforeEach(() => {
    routeGate.owns = true;
    (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')] = {
      env: { DB: fakeDb },
    };
    for (const k of SECRET_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    mockAuth.mockResolvedValue({
      success: true,
      context: { userId: USER_ID, tenantId: TENANT_ID },
    } as never);
  });

  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('__cloudflare-context__')];
    for (const k of SECRET_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it('R1: should return 403 with the route denial literal on query-layer PROJECT_NOT_FOUND', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const { status, body } = await post();
    expect(status).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe('authorization_error');
    expect(body.error.message).toBe('Project not found or access denied');
  });

  it('R2: should return the identical error object when the route gate denies first', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const queryLayer = await post();
    mockCreate.mockClear();
    routeGate.owns = false;
    const routeLayer = await post();
    expect(routeLayer.status).toBe(403);
    expect(routeLayer.body.error).toEqual(queryLayer.body.error);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('R3: should return 400 validation_error on INVALID_RECIPIENT', async () => {
    mockCreate.mockResolvedValue(BAD_RECIPIENT);
    const { status, body } = await post();
    expect(status).toBe(400);
    expect(body.error.type).toBe('validation_error');
  });

  it('R4: should return 201 with a string transmittalId on success', async () => {
    mockCreate.mockResolvedValue({ ok: true, transmittalId: TX_ID });
    const { status, body } = await post();
    expect(status).toBe(201);
    expect(typeof body.result.transmittalId).toBe('string');
    expect(body.result.transmittalId).toBe(TX_ID);
  });

  it('R5: should pass ctx from auth.context, with issuedBy overridden by the session user', async () => {
    mockCreate.mockResolvedValue({ ok: true, transmittalId: TX_ID });
    await post();
    expect(mockCreate).toHaveBeenCalledOnce();
    const [, input, ctx] = mockCreate.mock.calls[0];
    expect(ctx).toEqual({ userId: USER_ID, tenantId: TENANT_ID });
    expect(input.issuedBy).toBe(USER_ID);
  });
});
