/**
 * Unit tests for the comms project gate (EBATT-781 Sprints 1, 2 and 4).
 * The ownership primitives are mocked so the gate's argument order and its
 * namespace (project_contexts since Sprint 4, no fallback to project_workflows)
 * are pinned here. The owner fragments are checked for bind order, for the
 * kernel creator rule, for passing the org-scope guard, and for being the same
 * strings rfi-queries re-exports. The five comms routes are grep-pinned to call
 * the gate and keep no private ownership copy.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { orgScope } from '@/lib/data/project-scope';
import { scanSource } from '../../../scripts/org-scope-guard';

vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectWorkflowOwnership: vi.fn(),
  verifyProjectContextOwnership: vi.fn(),
}));

import {
  verifyProjectWorkflowOwnership,
  verifyProjectContextOwnership,
} from '@/lib/doc-register/ownership';
import type { D1Database } from '@/lib/cloudflare-types';
import {
  verifyCommsProjectOwnership,
  RFI_OWNER_JOIN,
  RFI_OWNER_PREDICATE,
} from '@/lib/comms/project-gate';
import {
  RFI_OWNER_JOIN as RFI_QUERIES_OWNER_JOIN,
  RFI_OWNER_PREDICATE as RFI_QUERIES_OWNER_PREDICATE,
} from '@/lib/comms/rfi-queries';

const mockWorkflowOwnership = vi.mocked(verifyProjectWorkflowOwnership);
const mockContextOwnership = vi.mocked(verifyProjectContextOwnership);

const db = {} as unknown as D1Database;
const ctx = { userId: 'u-1', tenantId: 't-1' };

describe('verifyCommsProjectOwnership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should call verifyProjectContextOwnership with (db, tenantId, projectId, userId) and return its true', async () => {
    mockContextOwnership.mockResolvedValue(true);

    const owns = await verifyCommsProjectOwnership(db, ctx, 'p-1');

    expect(owns).toBe(true);
    expect(mockContextOwnership).toHaveBeenCalledWith(db, 't-1', 'p-1', 'u-1');
    expect(mockContextOwnership).toHaveBeenCalledTimes(1);
    expect(mockWorkflowOwnership).not.toHaveBeenCalled();
  });

  it('should return false when the primitive returns false and never consult project_workflows', async () => {
    mockContextOwnership.mockResolvedValue(false);

    const owns = await verifyCommsProjectOwnership(db, ctx, 'p-1');

    expect(owns).toBe(false);
    expect(mockContextOwnership).toHaveBeenCalledTimes(1);
    expect(mockWorkflowOwnership).not.toHaveBeenCalled();
  });

  it.each([
    ['another user in the same tenant', { userId: 'u-2', tenantId: 't-1' }, 'p-1'],
    ['the owner under another tenant', { userId: 'u-1', tenantId: 't-2' }, 'p-1'],
    ['a project_workflows id the caller owns', { userId: 'u-1', tenantId: 't-1' }, 'pw-1'],
  ])('should refuse %s with the primitive\'s false and no workflow fallback', async (_case, caller, projectId) => {
    mockContextOwnership.mockResolvedValue(false);
    mockWorkflowOwnership.mockResolvedValue(true);

    const owns = await verifyCommsProjectOwnership(db, caller, projectId);

    expect(owns).toBe(false);
    expect(mockContextOwnership).toHaveBeenCalledWith(db, caller.tenantId, projectId, caller.userId);
    expect(mockWorkflowOwnership).not.toHaveBeenCalled();
  });
});

describe('comms owner fragments', () => {
  it('should bind exactly two placeholders, user before tenant', () => {
    expect((RFI_OWNER_PREDICATE.match(/\?/g) ?? []).length).toBe(2);
    expect(RFI_OWNER_PREDICATE).toMatch(/user_id = \?.*tenant_id = \?/);
  });

  it('should need no join: ownership lives entirely in the predicate', () => {
    expect(RFI_OWNER_JOIN).toBe('');
  });

  it('should carry the kernel creator rule, which has exactly one bind', () => {
    const creatorRule = orgScope('pc', 'u-1', 'write');
    expect(RFI_OWNER_PREDICATE).toContain(creatorRule.orgSql);
    expect(creatorRule.orgParams).toEqual(['u-1']);
  });

  it('should read project_contexts only', () => {
    expect(RFI_OWNER_PREDICATE).toContain('FROM project_contexts pc');
    expect(RFI_OWNER_PREDICATE).not.toContain('project_workflows');
    expect(RFI_OWNER_PREDICATE).not.toMatch(/\busers\b/);
  });

  it('should pass the org-scope guard with no baseline entry (amendment 4)', () => {
    const path = 'src/lib/comms/project-gate.ts';
    expect(scanSource(path, readFileSync(resolve(process.cwd(), path), 'utf8'))).toEqual([]);
  });

  it('should re-export the same fragments from rfi-queries', () => {
    expect(RFI_QUERIES_OWNER_JOIN).toBe(RFI_OWNER_JOIN);
    expect(RFI_QUERIES_OWNER_PREDICATE).toBe(RFI_OWNER_PREDICATE);
  });
});

const COMMS_ROUTES = [
  'src/app/api/v1/rfis/route.ts',
  'src/app/api/v1/rfis/[id]/respond/route.ts',
  'src/app/api/v1/rfis/[id]/transition/route.ts',
  'src/app/api/v1/transmittals/route.ts',
  'src/app/api/v1/transmittals/[id]/ack/route.ts',
];

describe('comms routes use the comms project gate (Sprint 2)', () => {
  it.each(COMMS_ROUTES)(
    'should gate %s through verifyCommsProjectOwnership with no private copy',
    (path) => {
      const source = readFileSync(resolve(process.cwd(), path), 'utf8');

      expect(source).not.toContain('async function verifyProjectOwnership');
      expect(source).not.toContain('FROM project_workflows');
      expect(source).not.toMatch(/project_workflows/);
      expect(source).toContain(
        "import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate'",
      );
      expect(source).toMatch(/verifyCommsProjectOwnership\(/);
    },
  );
});
