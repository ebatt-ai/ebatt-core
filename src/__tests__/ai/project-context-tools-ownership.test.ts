/**
 * EBATT-503 Sprint 3 — `getProjectFact` / `listProjectFacts`
 * (src/lib/ai/tools/project-context-tools.ts) must call the ownership-scoped reads,
 * never the unscoped legacy pair. Cases T8–T12.
 *
 * WHAT GREEN HERE PROVES: that the tools call the scoped functions, and the exact
 * ARGUMENT ORDER. `(db, tenantId, projectId, userId, …)` is four adjacent strings —
 * transposing tenant and project still type-checks and authorises across projects.
 *
 * HONEST LIMITATION: the query layer is mocked entirely — no SQL, no binds, no row
 * filtering — so these cases cannot prove the statement is valid SQLite or that a
 * non-owner is actually denied. Three layers, none redundant: Sprint 2
 * (design-package/project-knowledge-ownership.test.ts) pins SQL text and bind order
 * against a stub; SPEC §8.A (scripts/verify-ebatt-503-…-runtime.ts) runs the
 * production statement against real local D1 over both id namespaces; this file pins
 * the call site between them.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('ai', () => ({ tool: (t: unknown) => t }));

// Only the four project_knowledge readers are replaced; every other export stays real.
// Replacing the LEGACY pair too is what lets T12 assert they were never reached.
vi.mock('@/lib/design-package/package-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/design-package/package-queries')>()),
  getProjectKnowledge: vi.fn(),
  listProjectKnowledge: vi.fn(),
  getProjectKnowledgeForUser: vi.fn(),
  listProjectKnowledgeForUser: vi.fn(),
}));

import { createProjectContextTools } from '@/lib/ai/tools/project-context-tools';
import {
  getProjectKnowledge,
  listProjectKnowledge,
  getProjectKnowledgeForUser,
  listProjectKnowledgeForUser,
} from '@/lib/design-package/package-queries';
import type { AIEnv } from '@/lib/ai/provider';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const TENANT_ID = 'ebatt';
const USER_ID = 'u-1';
const PROJECT_ID = 'pc-1';
const KEY = 'sizing.required_capacity_ah';

const DB = {} as AIEnv['DB'];
const CTX = { toolCallId: 't1', messages: [] } as never;
const mockGet = vi.mocked(getProjectKnowledgeForUser);
const mockList = vi.mocked(listProjectKnowledgeForUser);

const makeTools = () => createProjectContextTools({ DB } as AIEnv, testActor(USER_ID, TENANT_ID));

beforeEach(() => {
  // Without this T12 inherits calls from earlier cases and passes vacuously.
  vi.clearAllMocks();
  mockGet.mockResolvedValue(null);
  mockList.mockResolvedValue([]);
});

describe('EBATT-503 T8–T9 — getProjectFact is ownership-scoped', () => {
  it('T8: passes (db, tenantId, projectId, userId, key, scope) in that order', async () => {
    await makeTools().getProjectFact.execute!(
      { projectId: PROJECT_ID, key: KEY, scope: 'global' } as never,
      CTX,
    );
    expect(mockGet).toHaveBeenCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID, KEY, 'global');
  });

  it('T9: a denial returns exactly { found, key } — indistinguishable from a miss', async () => {
    const result = (await makeTools().getProjectFact.execute!(
      { projectId: PROJECT_ID, key: KEY } as never,
      CTX,
    )) as Record<string, unknown>;

    expect(result).toEqual({ found: false, key: KEY });
    // Any extra field would let the model tell "not yours" from "not there" (AC#2).
    expect(Object.keys(result).sort()).toEqual(['found', 'key']);
  });
});

describe('EBATT-503 T10–T11 — listProjectFacts is ownership-scoped', () => {
  it('T10: passes (db, tenantId, projectId, userId, options) with the category prefix', async () => {
    const tools = makeTools();

    await tools.listProjectFacts.execute!(
      { projectId: PROJECT_ID, category: 'sizing' } as never,
      CTX,
    );
    expect(mockList).toHaveBeenLastCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID, {
      keyPrefix: 'sizing.',
    });

    await tools.listProjectFacts.execute!({ projectId: PROJECT_ID } as never, CTX);
    expect(mockList).toHaveBeenLastCalledWith(DB, TENANT_ID, PROJECT_ID, USER_ID, {
      keyPrefix: undefined,
    });
  });

  it('T11: an empty result returns { count: 0, facts: [] }', async () => {
    const result = await makeTools().listProjectFacts.execute!(
      { projectId: PROJECT_ID } as never,
      CTX,
    );
    expect(result).toEqual({ count: 0, facts: [] });
  });
});

describe('EBATT-503 T12 — regression sentinel', () => {
  it('T12: neither tool reaches the unscoped legacy readers', async () => {
    const tools = makeTools();
    await tools.getProjectFact.execute!({ projectId: PROJECT_ID, key: KEY } as never, CTX);
    await tools.listProjectFacts.execute!(
      { projectId: PROJECT_ID, category: 'sizing' } as never,
      CTX,
    );

    // Goes red if a future edit reverts the Sprint 3 binding. The legacy pair is
    // deliberately KEPT in package-queries.ts (other callers remain), so a revert
    // type-checks and would otherwise ship silently.
    expect(getProjectKnowledge).not.toHaveBeenCalled();
    expect(listProjectKnowledge).not.toHaveBeenCalled();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledTimes(1);
  });
});
