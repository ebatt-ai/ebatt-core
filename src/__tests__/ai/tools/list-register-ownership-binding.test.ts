/**
 * EBATT-504 Sprint 2 — `searchProjectDocuments` and `manageDocumentRegister`
 * (`list`) must gate on verifyProjectContextOwnership, return the shared
 * `buildProjectNotFoundResult` on deny, and read through `listRegisterForUser`.
 * Cases T6–T10. EBATT-513 Sprint 3 adds the write-path cases: T9c/d is rewritten
 * (transition and verify_chain are now gated) and T12–T16 pin the single gate.
 *
 * WHAT GREEN HERE PROVES: the call site — gate order, the uniform denial shape,
 * and the exact ARGUMENT ORDER `(db, tenantId, projectId, userId)`. Four adjacent
 * strings: a transposition still type-checks, so distinct constants are used.
 *
 * HONEST LIMITATION: the query layer is mocked — no SQL runs. The statement is
 * pinned by Sprint 1 (doc-register/list-register-ownership.test.ts) and executed
 * against real local D1 by scripts/verify-ebatt-504-list-register-ownership-runtime.ts.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('ai', () => ({ tool: (t: unknown) => t }));
vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: vi.fn(),
  verifyProjectWorkflowOwnership: vi.fn(),
}));
// The barrel `@/lib/doc-register` re-exports from ./queries, so this one mock
// covers both tool files' import paths (T9(c) proves it for transitionDocStatus).
vi.mock('@/lib/doc-register/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/doc-register/queries')>()),
  listRegister: vi.fn(),
  listRegisterForUser: vi.fn(),
  transitionDocStatus: vi.fn(),
}));
vi.mock('@/lib/doc-register/event-ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/doc-register/event-ledger')>()),
  verifyEventChainForUser: vi.fn(),
}));

import { createProjectContextTools } from '@/lib/ai/tools/project-context-tools';
import { createDocRegisterTools } from '@/lib/ai/tools/doc-register-tools';
import { PROJECT_NOT_FOUND_MESSAGE } from '@/lib/ai/tools/auth-required';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { listRegister, listRegisterForUser, transitionDocStatus } from '@/lib/doc-register/queries';
import { verifyEventChainForUser } from '@/lib/doc-register/event-ledger';
import type { DocRegisterEntry } from '@/lib/doc-register/types';
import type { AIEnv } from '@/lib/ai/provider';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const TENANT_ID = 'tenant-504';
const USER_ID = 'user-504';
const PROJECT_ID = 'pc-504';

const DB = {} as AIEnv['DB'];
const CTX = { toolCallId: 't1', messages: [] } as never;
const mockOwns = vi.mocked(verifyProjectContextOwnership);
const mockScoped = vi.mocked(listRegisterForUser);

const search = async (extra: Record<string, unknown> = {}): Promise<unknown> =>
  await createProjectContextTools({ DB } as AIEnv, testActor(USER_ID, TENANT_ID)).searchProjectDocuments.execute!(
    { projectId: PROJECT_ID, ...extra } as never,
    CTX,
  );
const manage = async (action: string, extra: Record<string, unknown> = {}): Promise<unknown> =>
  await createDocRegisterTools({ DB } as AIEnv, testActor(USER_ID, TENANT_ID)).manageDocumentRegister.execute!(
    { projectId: PROJECT_ID, action, ...extra } as never,
    CTX,
  );

function entry(id: string, docType: DocRegisterEntry['docType']): DocRegisterEntry {
  return {
    id, tenantId: TENANT_ID, projectId: PROJECT_ID, docNumber: `DN-${id}`, title: `Title ${id}`,
    docType, originator: 'USER', currentRev: 0, currentStatus: 'S0', userId: USER_ID,
    createdAt: 1, updatedAt: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockOwns.mockResolvedValue(true);
  mockScoped.mockResolvedValue([]);
});

describe('EBATT-504 T6–T7 — denial is the shared not-found value', () => {
  it('T6: searchProjectDocuments denies with exactly { error, projectId } and reads nothing', async () => {
    mockOwns.mockResolvedValue(false);
    const result = (await search()) as Record<string, unknown>;

    expect(result).toEqual({ error: PROJECT_NOT_FOUND_MESSAGE, projectId: PROJECT_ID });
    expect(Object.keys(result).sort()).toEqual(['error', 'projectId']);
    expect(mockOwns).toHaveBeenCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(mockScoped).not.toHaveBeenCalled();
    expect(listRegister).not.toHaveBeenCalled();
  });

  it('T7: manageDocumentRegister list denies identically to searchProjectDocuments', async () => {
    mockOwns.mockResolvedValue(false);
    const t6 = await search();
    const t7 = (await manage('list')) as Record<string, unknown>;

    expect(t7).toEqual({ error: PROJECT_NOT_FOUND_MESSAGE, projectId: PROJECT_ID });
    expect(JSON.stringify(t7)).toBe(JSON.stringify(t6));
    expect(mockOwns).toHaveBeenLastCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(mockScoped).not.toHaveBeenCalled();
    expect(listRegister).not.toHaveBeenCalled();
  });
});

describe('EBATT-504 T8 — owner gets the scoped register in the unchanged shape', () => {
  it('T8: both tools return the scoped rows; the docType filter still applies', async () => {
    mockScoped.mockResolvedValue([entry('d1', 'DRAWING'), entry('d2', 'SPECIFICATION')]);

    const found = (await search()) as { matchCount: number; documents: Array<Record<string, unknown>> };
    expect(found.matchCount).toBe(2);
    expect(Object.keys(found.documents[0]).sort()).toEqual(
      ['currentRev', 'currentStatus', 'docNumber', 'docType', 'id', 'title'],
    );

    const listed = (await manage('list')) as { action: string; count: number; documents: Array<Record<string, unknown>> };
    expect(listed.action).toBe('list');
    expect(listed.count).toBe(2);
    expect(Object.keys(listed.documents[0]).sort()).toEqual(
      ['currentRev', 'currentStatus', 'docNumber', 'docType', 'id', 'originator', 'title'],
    );

    const filtered = (await search({ docType: ['DRAWING'] })) as { matchCount: number };
    expect(filtered.matchCount).toBe(1);
  });
});

describe('EBATT-504 T9 — call-site binding; transition/verify_chain gated (EBATT-513, P05)', () => {
  it('T9a/b: both tools call listRegisterForUser(db, tenantId, projectId, userId), never listRegister', async () => {
    await search();
    await manage('list');

    expect(mockScoped).toHaveBeenCalledTimes(2);
    expect(mockScoped).toHaveBeenNthCalledWith(1, DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(mockScoped).toHaveBeenNthCalledWith(2, DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(listRegister).not.toHaveBeenCalled();
  });

  it('T9c/d: transition and verify_chain are ownership-gated and pass the caller through', async () => {
    vi.mocked(transitionDocStatus).mockResolvedValue({ success: true } as never);
    vi.mocked(verifyEventChainForUser).mockResolvedValue({ valid: true, eventsChecked: 0 });

    await manage('transition', { docId: 'doc-1', targetStatus: 'S1' });
    await manage('verify_chain');

    expect(mockOwns).toHaveBeenCalledTimes(2);
    expect(mockOwns).toHaveBeenNthCalledWith(1, DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(mockOwns).toHaveBeenNthCalledWith(2, DB, TENANT_ID, PROJECT_ID, USER_ID);
    expect(transitionDocStatus).toHaveBeenCalledWith(DB, TENANT_ID, 'doc-1', PROJECT_ID, 'S1', USER_ID);
    expect(verifyEventChainForUser).toHaveBeenCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID);
  });
});

describe('EBATT-504 T10 — the gate sits inside the existing try', () => {
  it('T10: a throwing ownership lookup returns { error } from both tools instead of throwing', async () => {
    mockOwns.mockRejectedValue(new Error('D1 unavailable'));

    await expect(search()).resolves.toEqual({ error: 'D1 unavailable' });
    await expect(manage('list')).resolves.toEqual({ error: 'D1 unavailable' });
    expect(mockScoped).not.toHaveBeenCalled();
  });
});

/**
 * The `ai` SDK types `inputSchema` as an opaque `FlexibleSchema`; the `ai` mock
 * above keeps the raw zod object, so narrow to the one member T13 reads.
 */
type ActionEnumSchema = { shape: { action: { options: readonly string[] } } };

const DENIAL = { error: PROJECT_NOT_FOUND_MESSAGE, projectId: PROJECT_ID };
const TRANSITION_ARGS = { docId: 'doc-1', targetStatus: 'S1' };

describe('EBATT-513 — write-path gate', () => {
  it('T12: transition denies with exactly { error, projectId }, byte-identical to list', async () => {
    mockOwns.mockResolvedValue(false);
    const t = (await manage('transition', TRANSITION_ARGS)) as Record<string, unknown>;

    expect(t).toEqual(DENIAL);
    expect(Object.keys(t).sort()).toEqual(['error', 'projectId']);
    expect(JSON.stringify(t)).toBe(JSON.stringify(await manage('list')));
    expect(transitionDocStatus).not.toHaveBeenCalled();
  });

  it('T13: every action in the live enum is denied before any query runs', async () => {
    const schema = createDocRegisterTools({ DB } as AIEnv, testActor(USER_ID, TENANT_ID)).manageDocumentRegister
      .inputSchema as unknown as ActionEnumSchema;
    const options = schema.shape.action.options;
    // Anti-vacuity: a broken introspection returning [] must not pass the loop.
    expect(options.length).toBeGreaterThanOrEqual(3);
    expect(options).toEqual(expect.arrayContaining(['list', 'transition', 'verify_chain']));

    mockOwns.mockResolvedValue(false);
    for (const action of options) {
      // docId/targetStatus are passed so a denial cannot come from transition's own checks.
      await expect(manage(action, TRANSITION_ARGS)).resolves.toEqual(DENIAL);
    }

    expect(mockOwns).toHaveBeenCalledTimes(options.length);
    expect(mockScoped).not.toHaveBeenCalled();
    expect(transitionDocStatus).not.toHaveBeenCalled();
    expect(verifyEventChainForUser).not.toHaveBeenCalled();
  });

  it('T14: verify_chain denies for a non-owner and never reads the ledger', async () => {
    mockOwns.mockResolvedValue(false);

    await expect(manage('verify_chain')).resolves.toEqual(DENIAL);
    expect(verifyEventChainForUser).not.toHaveBeenCalled();
  });

  it('T15: an owner gets the query-layer results in the unchanged shapes', async () => {
    vi.mocked(transitionDocStatus).mockResolvedValue({
      success: false,
      error: 'Document not found (tenant/project mismatch)',
    } as never);
    vi.mocked(verifyEventChainForUser).mockResolvedValue({ valid: false, eventsChecked: 2, brokenAt: 'e2' });

    await expect(manage('transition', TRANSITION_ARGS)).resolves.toEqual({
      action: 'transition',
      success: false,
      docId: 'doc-1',
      targetStatus: 'S1',
      error: 'Document not found (tenant/project mismatch)',
    });
    await expect(manage('verify_chain')).resolves.toEqual({
      action: 'verify_chain',
      valid: false,
      eventsChecked: 2,
      brokenAt: 'e2',
    });
  });

  it('T16: a throwing ownership lookup returns { error } for transition and verify_chain', async () => {
    mockOwns.mockRejectedValue(new Error('D1 unavailable'));

    await expect(manage('transition', TRANSITION_ARGS)).resolves.toEqual({ error: 'D1 unavailable' });
    await expect(manage('verify_chain')).resolves.toEqual({ error: 'D1 unavailable' });
    expect(mockScoped).not.toHaveBeenCalled();
    expect(transitionDocStatus).not.toHaveBeenCalled();
    expect(verifyEventChainForUser).not.toHaveBeenCalled();
  });
});
