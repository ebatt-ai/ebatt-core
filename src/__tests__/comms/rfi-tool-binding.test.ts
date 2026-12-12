/**
 * EBATT-514 Sprint 3 — the AI tool `manageRFI` binds the caller's
 * ProjectAuthContext to createRfiForUser / listRfisForUser and maps a denial
 * to the shared "Project not found" value. Cases T1–T8. The REST route half
 * (R1–R6, Sprint 2) is in rfi-callsite-binding.test.ts.
 *
 * WHAT GREEN HERE PROVES: the call sites — ctx threading (userId + tenantId,
 * including the createAllTools → createCommsTools hop and the 'ebatt'
 * default), the denial mapping for create and for the list gate, the list
 * gate's argument order (tenant before project), that the created rfiId is a
 * STRING, that list output carries only the mapped fields, D-1 (the raiser is
 * the session user, never a model-supplied id; raisedByPartyId is not in the
 * input schema). EBATT-523 Sprint 2, T9–T14: transition gates the named
 * project first, binds the RFI to it via transitionRfiStatusForUser, and maps
 * denials in two tiers (Project not found, then RFI not found).
 *
 * HONEST LIMITATION: the query layer and the tool's gate are mocked —
 * createRfiForUser, listRfisForUser, transitionRfiStatusForUser and
 * verifyProjectContextOwnership (the comms gate's primitive since EBATT-781
 * Sprint 4) are vi.fn and no SQL runs. The query-layer
 * gate (namespace, tenant predicate, version resolution, unowned ≡
 * nonexistent) is proven in rfi-ownership.test.ts (Q1–Q9), and the
 * query-layer transition by Q10–Q18 in the same file; on the deployed
 * edge, scripts/verify-ebatt-514-rfi-ownership-runtime.ts proves only that
 * the chat route loads this module (RA-514h), not the tool's behaviour.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  tool: (t: unknown) => t,
}));
vi.mock('@/lib/comms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/comms')>()),
  createRfiForUser: vi.fn(),
  listRfisForUser: vi.fn(),
  transitionRfiStatusForUser: vi.fn(),
}));
// Spread: createAllTools loads the whole registry, which reads other exports.
vi.mock('@/lib/doc-register/ownership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/doc-register/ownership')>()),
  verifyProjectWorkflowOwnership: vi.fn(),
  verifyProjectContextOwnership: vi.fn(),
}));

import { createRfiForUser, listRfisForUser, transitionRfiStatusForUser } from '@/lib/comms';
import { verifyProjectContextOwnership, verifyProjectWorkflowOwnership } from '@/lib/doc-register/ownership';
import { createCommsTools, RFI_NOT_FOUND_MESSAGE } from '@/lib/ai/tools/comms-tools';
import { createAllTools } from '@/lib/ai/tools';
import { buildProjectNotFoundResult } from '@/lib/ai/tools/auth-required';
import type { AIEnv } from '@/lib/ai/provider';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const USER = 'user-514';
const TENANT = 'tenant-514';
const PROJECT = 'pc-514';
const RFI_ID = 'rfi-514';
const DENIED = { ok: false as const, reason: 'PROJECT_NOT_FOUND' as const };

const mockCreate = vi.mocked(createRfiForUser);
const mockList = vi.mocked(listRfisForUser);
const mockGate = vi.mocked(verifyProjectContextOwnership);
const mockWorkflowGate = vi.mocked(verifyProjectWorkflowOwnership);
const mockTransition = vi.mocked(transitionRfiStatusForUser);

const DB = { tag: 'db' } as unknown as AIEnv['DB'];
const TOOL_CTX = { toolCallId: 't1', messages: [] } as never;
const TITLE = 'EBATT-514 tool call-site';
const NOT_FOUND = { error: 'Project not found', projectId: PROJECT };

type ManageRfi = ReturnType<typeof createCommsTools>['manageRFI'];

/** Pass `null` for an unauthenticated caller (`undefined` would take the USER default). */
async function runRfi(
  params: Record<string, unknown>,
  userId: string | null = USER,
  tenantId?: string,
): Promise<unknown> {
  const tools = createCommsTools({ DB } as AIEnv, testActor(userId ?? undefined, tenantId));
  return tools.manageRFI.execute!({ projectId: PROJECT, ...params } as never, TOOL_CTX);
}

describe('manageRFI tool (EBATT-514 Sprint 3)', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockList.mockReset();
    mockGate.mockReset();
    mockTransition.mockReset();
  });

  it('T1: should return the shared Project not found value when createRfiForUser denies', async () => {
    mockCreate.mockResolvedValue(DENIED);
    const result = await runRfi({ action: 'create', title: TITLE }, USER, TENANT);
    expect(result).toStrictEqual(buildProjectNotFoundResult(PROJECT));
    expect(result).toStrictEqual(NOT_FOUND);
  });

  it('T2: should thread DB and ctx into createRfiForUser, defaulting tenant and via createAllTools', async () => {
    mockCreate.mockResolvedValue({ ok: true, rfiId: RFI_ID });
    await runRfi({ action: 'create', title: TITLE }, USER, TENANT);
    expect(mockCreate.mock.calls[0][0]).toBe(DB);
    expect(mockCreate.mock.calls[0][2]).toEqual({ userId: USER, tenantId: TENANT });

    await runRfi({ action: 'create', title: TITLE }, USER);
    expect(mockCreate.mock.calls[1][2]).toEqual({ userId: USER, tenantId: 'ebatt' });

    const tools = createAllTools(
      { DB } as AIEnv,
      testActor(USER, TENANT),
      { includeProject: true, includeWorkflow: false },
    );
    // The project tier is spread in conditionally, so the static type omits it.
    const registered = (tools as unknown as Partial<ReturnType<typeof createCommsTools>>).manageRFI;
    expect(registered).toBeDefined();
    await registered!.execute!({ projectId: PROJECT, action: 'create', title: TITLE } as never, TOOL_CTX);
    expect(mockCreate.mock.calls[2][2]).toEqual({ userId: USER, tenantId: TENANT });
  });

  it('T3: should return a string rfiId and the link count on create success', async () => {
    mockCreate.mockResolvedValue({ ok: true, rfiId: RFI_ID });
    const links = [
      { versionId: 'ver-514a', linkType: 'REFERENCE' },
      { versionId: 'ver-514b', linkType: 'AFFECTED' },
    ];
    const result = await runRfi({ action: 'create', title: TITLE, links }, USER, TENANT);
    expect(result).toStrictEqual({ action: 'create', rfiId: RFI_ID, title: TITLE, linkCount: 2 });
    expect(typeof (result as { rfiId: unknown }).rfiId).toBe('string');
  });

  it('T4: should record the session user as raiser, ignoring a model-supplied raisedByPartyId (D-1)', async () => {
    mockCreate.mockResolvedValue({ ok: true, rfiId: RFI_ID });
    await runRfi({ action: 'create', title: TITLE, raisedByPartyId: 'party-from-model' }, USER, TENANT);
    const input = mockCreate.mock.calls[0][1];
    expect(input.raisedByPartyId).toBe(USER);
    expect(input.createdBy).toBe(USER);

    const tool = createCommsTools({ DB } as AIEnv, testActor(USER)).manageRFI as ManageRfi;
    const shape = (tool.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
    expect('raisedByPartyId' in shape).toBe(false);

    mockCreate.mockClear();
    await runRfi({ action: 'create', title: TITLE }, USER, TENANT);
    expect(mockCreate).toHaveBeenCalledOnce();

    mockCreate.mockClear();
    expect(await runRfi({ action: 'create' }, USER, TENANT)).toStrictEqual({
      error: 'title is required for create',
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('T5: should return Project not found and skip listRfisForUser when the list gate denies', async () => {
    mockGate.mockResolvedValue(false);
    const result = await runRfi({ action: 'list' }, USER, TENANT);
    expect(result).toStrictEqual(buildProjectNotFoundResult(PROJECT));
    expect(mockList).not.toHaveBeenCalled();
  });

  it('T6: should call the list gate with (DB, tenantId, projectId, userId) in that order', async () => {
    mockGate.mockResolvedValue(false);
    await runRfi({ action: 'list' }, USER, TENANT);
    expect(mockGate).toHaveBeenCalledWith(DB, TENANT, PROJECT, USER);
  });

  it('T7: should list through listRfisForUser and return only the mapped fields', async () => {
    mockGate.mockResolvedValue(true);
    const row = {
      id: RFI_ID,
      rfiNo: 'RFI-001',
      title: TITLE,
      status: 'OPEN',
      raisedAt: 1_700_000_000,
      dueAt: null,
      projectId: PROJECT,
      raisedByPartyId: 'party-hidden',
    };
    mockList.mockResolvedValue([row] as never);
    const result = await runRfi({ action: 'list', statusFilter: 'OPEN' }, USER, TENANT);
    expect(mockList).toHaveBeenCalledWith(DB, PROJECT, { userId: USER, tenantId: TENANT }, 'OPEN');
    expect(result).toStrictEqual({
      action: 'list',
      rfis: [{ id: RFI_ID, rfiNo: 'RFI-001', title: TITLE, status: 'OPEN', raisedAt: 1_700_000_000, dueAt: null }],
      count: 1,
    });
  });

  it('T8: should refuse unauthenticated calls for every action', async () => {
    for (const action of ['create', 'list', 'transition']) {
      const params = { action, title: TITLE, rfiId: RFI_ID, newStatus: 'CLOSED' };
      expect(await runRfi(params, null)).toStrictEqual({ error: 'Authentication required' });
    }
    for (const fn of [mockGate, mockCreate, mockList, mockTransition]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe('manageRFI transition (EBATT-523 Sprint 2)', () => {
  const TRANSITION = { action: 'transition', rfiId: RFI_ID, newStatus: 'CLOSED' };
  const INVALID = 'Cannot transition from OPEN to CLOSED';

  beforeEach(() => {
    mockCreate.mockReset();
    mockList.mockReset();
    mockGate.mockReset();
    mockTransition.mockReset();
  });

  it('T9: should return Project not found and skip the query when the gate denies', async () => {
    mockGate.mockResolvedValue(false);
    const result = await runRfi(TRANSITION, USER, TENANT);
    expect(result).toStrictEqual(buildProjectNotFoundResult(PROJECT));
    expect(mockTransition).not.toHaveBeenCalled();
  });

  it('T10: should call the gate with (DB, tenantId, projectId, userId) in that order', async () => {
    mockGate.mockResolvedValue(false);
    await runRfi(TRANSITION, USER, TENANT);
    expect(mockGate).toHaveBeenCalledWith(DB, TENANT, PROJECT, USER);
    expect(mockWorkflowGate).not.toHaveBeenCalled();
  });

  it('T11: should bind the named project and ctx into transitionRfiStatusForUser', async () => {
    mockGate.mockResolvedValue(true);
    mockTransition.mockResolvedValue({ ok: true });
    const result = await runRfi(TRANSITION, USER, TENANT);
    expect(mockTransition).toHaveBeenCalledWith(
      DB,
      { rfiId: RFI_ID, newStatus: 'CLOSED', projectId: PROJECT },
      { userId: USER, tenantId: TENANT },
    );
    expect(result).toStrictEqual({ action: 'transition', rfiId: RFI_ID, newStatus: 'CLOSED' });
  });

  it('T12: should map RFI_NOT_FOUND to RFI not found with no projectId key', async () => {
    mockGate.mockResolvedValue(true);
    mockTransition.mockResolvedValue({ ok: false, reason: 'RFI_NOT_FOUND' });
    const result = await runRfi(TRANSITION, USER, TENANT);
    expect(result).toStrictEqual({ error: 'RFI not found' });
    expect(result).toStrictEqual({ error: RFI_NOT_FOUND_MESSAGE });
  });

  it('T13: should return the INVALID_TRANSITION message as the tool error', async () => {
    mockGate.mockResolvedValue(true);
    mockTransition.mockResolvedValue({ ok: false, reason: 'INVALID_TRANSITION', error: INVALID });
    expect(await runRfi(TRANSITION, USER, TENANT)).toStrictEqual({ error: INVALID });
  });

  it('T14: should check required fields before calling the gate or the query', async () => {
    const result = await runRfi({ action: 'transition', newStatus: 'CLOSED' }, USER, TENANT);
    expect(result).toStrictEqual({ error: 'rfiId and newStatus are required for transition' });
    expect(mockGate).not.toHaveBeenCalled();
    expect(mockTransition).not.toHaveBeenCalled();
  });
});

describe('comms tool projectId label (EBATT-781 Sprint 4)', () => {
  it.each(['createTransmittal', 'manageRFI'] as const)(
    'should describe %s projectId as the project context ID the gate admits',
    (name) => {
      const tools = createCommsTools({ DB } as AIEnv, testActor(USER, TENANT));
      const schema = tools[name].inputSchema as unknown as {
        shape: { projectId: { description?: string } };
      };
      expect(schema.shape.projectId.description).toBe('Project context ID');
    },
  );
});
