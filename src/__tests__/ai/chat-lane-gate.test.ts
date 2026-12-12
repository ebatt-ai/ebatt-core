/**
 * Unit tests for the chat route-lane ownership gate (EBATT-518 Sprint 1, T1–T13).
 *
 * The EBATT-499 ownership primitives are mocked so the lane → primitive mapping,
 * the positional argument order and the short-circuit order are pinned here. The
 * db is opaque: any prepare() on it throws, and every test asserts it was never
 * called, so "the gate prepares no statement" holds behaviourally as well as
 * textually (T12). The real primitives over real D1 are exercised by
 * scripts/verify-ebatt-518-chat-lane-gate-runtime.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectContextOwnership: vi.fn(),
  verifyProjectWorkflowOwnership: vi.fn(),
}));

import {
  verifyProjectContextOwnership,
  verifyProjectWorkflowOwnership,
} from '@/lib/doc-register/ownership';
import { gateChatLanes } from '@/lib/ai/chat-lane-gate';
import type { D1Database } from '@/lib/cloudflare-types';

const contextOwnership = vi.mocked(verifyProjectContextOwnership);
const workflowOwnership = vi.mocked(verifyProjectWorkflowOwnership);

const TENANT = 'ebatt';
const USER = 'user-1';

const prepare = vi.fn(() => {
  throw new Error('gate must not prepare');
});
const db = { prepare } as unknown as D1Database;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('gateChatLanes — absent lanes', () => {
  it('should allow and call no primitive when no lane is supplied (T1)', async () => {
    await expect(gateChatLanes(db, TENANT, USER, {})).resolves.toStrictEqual({ refused: false });
    expect(contextOwnership).not.toHaveBeenCalled();
    expect(workflowOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should treat empty-string ids as absent and call no primitive (T2)', async () => {
    const r = await gateChatLanes(db, TENANT, USER, { projectId: '', workflowId: '' });
    expect(r).toStrictEqual({ refused: false });
    expect(contextOwnership).not.toHaveBeenCalled();
    expect(workflowOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('gateChatLanes — projectId lane', () => {
  it('should allow an owned projectId via the project_contexts primitive only (T3)', async () => {
    contextOwnership.mockResolvedValueOnce(true);
    const r = await gateChatLanes(db, TENANT, USER, { projectId: 'proj-1' });
    expect(r).toStrictEqual({ refused: false });
    expect(contextOwnership).toHaveBeenCalledTimes(1);
    expect(contextOwnership).toHaveBeenCalledWith(db, 'ebatt', 'proj-1', 'user-1');
    expect(workflowOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should refuse the projectId lane when the caller does not own it (T4)', async () => {
    contextOwnership.mockResolvedValueOnce(false);
    const r = await gateChatLanes(db, TENANT, USER, { projectId: 'proj-1' });
    expect(r).toStrictEqual({ refused: true, lane: 'projectId' });
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('gateChatLanes — workflowId lane', () => {
  it('should allow an owned workflowId via the project_workflows primitive only (T5)', async () => {
    workflowOwnership.mockResolvedValueOnce(true);
    const r = await gateChatLanes(db, TENANT, USER, { workflowId: 'wf-1' });
    expect(r).toStrictEqual({ refused: false });
    expect(workflowOwnership).toHaveBeenCalledTimes(1);
    expect(workflowOwnership).toHaveBeenCalledWith(db, 'ebatt', 'wf-1', 'user-1');
    expect(contextOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should refuse the workflowId lane when the caller does not own it (T6)', async () => {
    workflowOwnership.mockResolvedValueOnce(false);
    const r = await gateChatLanes(db, TENANT, USER, { workflowId: 'wf-1' });
    expect(r).toStrictEqual({ refused: true, lane: 'workflowId' });
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('gateChatLanes — no fallback and ordering', () => {
  it('should never retry a refused id against the other namespace (T7)', async () => {
    contextOwnership.mockResolvedValueOnce(false);
    await expect(gateChatLanes(db, TENANT, USER, { projectId: 'proj-1' })).resolves.toStrictEqual({
      refused: true,
      lane: 'projectId',
    });
    expect(workflowOwnership).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'proj-1', expect.anything());

    workflowOwnership.mockResolvedValueOnce(false);
    await expect(gateChatLanes(db, TENANT, USER, { workflowId: 'wf-1' })).resolves.toStrictEqual({
      refused: true,
      lane: 'workflowId',
    });
    expect(contextOwnership).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'wf-1', expect.anything());
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should short-circuit on a refused projectId without checking the workflow lane (T8)', async () => {
    contextOwnership.mockResolvedValueOnce(false);
    const r = await gateChatLanes(db, TENANT, USER, { projectId: 'proj-1', workflowId: 'wf-1' });
    expect(r).toStrictEqual({ refused: true, lane: 'projectId' });
    expect(workflowOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should check the project lane first and refuse an unowned workflowId after it (T9)', async () => {
    contextOwnership.mockResolvedValueOnce(true);
    workflowOwnership.mockResolvedValueOnce(false);
    const r = await gateChatLanes(db, TENANT, USER, { projectId: 'proj-1', workflowId: 'wf-1' });
    expect(r).toStrictEqual({ refused: true, lane: 'workflowId' });
    expect(contextOwnership).toHaveBeenCalledTimes(1);
    expect(workflowOwnership).toHaveBeenCalledTimes(1);
    expect(contextOwnership.mock.invocationCallOrder[0]).toBeLessThan(
      workflowOwnership.mock.invocationCallOrder[0],
    );
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('gateChatLanes — failure modes', () => {
  it.each([
    [{ projectId: 'proj-1' }, 'projectId'],
    [{ workflowId: 'wf-1' }, 'workflowId'],
  ] as const)('should refuse %o for an empty userId without calling a primitive (T10)', async (lanes, lane) => {
    const r = await gateChatLanes(db, TENANT, '', lanes);
    expect(r).toStrictEqual({ refused: true, lane });
    expect(contextOwnership).not.toHaveBeenCalled();
    expect(workflowOwnership).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should propagate a rejected primitive unchanged rather than allow or refuse (T11)', async () => {
    const err = new Error('D1 down');
    contextOwnership.mockRejectedValueOnce(err);
    await expect(gateChatLanes(db, TENANT, USER, { projectId: 'proj-1' })).rejects.toBe(err);

    workflowOwnership.mockRejectedValueOnce(err);
    await expect(gateChatLanes(db, TENANT, USER, { workflowId: 'wf-1' })).rejects.toBe(err);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('should keep the gate source free of prepared statements and SQL (T12)', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/ai/chat-lane-gate.ts'), 'utf8');
    expect(source).not.toMatch(/\.prepare\(/);
    expect(source).not.toMatch(/\bSELECT\b/);
  });

  it('should return deep-equal results with only lane and refused for unowned and missing ids (T13)', async () => {
    contextOwnership.mockResolvedValueOnce(false);
    const notYours = await gateChatLanes(db, TENANT, USER, { projectId: 'not-yours' });
    contextOwnership.mockResolvedValueOnce(false);
    const missing = await gateChatLanes(db, TENANT, USER, { projectId: 'does-not-exist' });
    expect(notYours).toStrictEqual(missing);
    expect(Object.keys(notYours).sort()).toStrictEqual(['lane', 'refused']);
    expect(prepare).not.toHaveBeenCalled();
  });
});
