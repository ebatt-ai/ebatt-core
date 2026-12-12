/**
 * Unit tests for generateProjectPackage AI tool (EBATT-029C Sprint 3).
 * Tests: FULL_PROJECT returns closeout URL, SINGLE_DOC returns download URL,
 * SINGLE_DOC without docId errors, CATEGORY_BUNDLE without category errors,
 * without auth returns error.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock dependencies used by createPackageTools (design package side)
vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
  getActiveWorkflow: vi.fn(),
}));
vi.mock('@/lib/project-workflow/schemas', () => ({
  STEP_LABELS: {},
  mapWorkflowRow: vi.fn(),
}));
vi.mock('@/lib/design-package/queries', () => ({
  hasPackagePurchase: vi.fn(),
}));
vi.mock('@/lib/credits/manager', () => ({
  getCreditBalance: vi.fn(),
}));
vi.mock('@/lib/credits/types', () => ({
  CREDIT_COSTS: { design_package: 5 },
}));

import { createPackageTools } from '@/lib/ai/tools/package-tools';
import type { AuthedToolActor } from '@/lib/ai/tools/tool-actor';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

const PROJECT_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const DOC_ID = 'doc-001';

/** Tool execute result shape (cast away AsyncIterable union from AI SDK). */
type ToolResult = Record<string, unknown>;

function makeEnv() {
  return { DB: {} } as never;
}

/** Execute generateProjectPackage and cast result. */
async function executeTool(
  tools: ReturnType<typeof createPackageTools>,
  params: Record<string, unknown>,
  callId: string,
): Promise<ToolResult> {
  const result = await tools.generateProjectPackage.execute!(params as never, {
    toolCallId: callId,
    messages: [],
  });
  return result as ToolResult;
}

describe('generateProjectPackage AI tool', () => {
  it('FULL_PROJECT returns closeout URL', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'FULL_PROJECT',
    }, 'tc1');

    expect(result.closeoutUrl).toBe('/api/v1/packages/closeout');
    expect(result.method).toBe('POST');
    expect(result.body).toEqual({ projectId: PROJECT_ID });
    expect(result.packageType).toBe('FULL_PROJECT');
  });

  it('SINGLE_DOC returns download URL with docId', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'SINGLE_DOC', docId: DOC_ID,
    }, 'tc2');

    expect(result.downloadUrl).toBe(
      `/api/v1/packages/download?docId=${DOC_ID}&projectId=${PROJECT_ID}`,
    );
    expect(result.packageType).toBe('SINGLE_DOC');
  });

  it('SINGLE_DOC without docId returns error', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'SINGLE_DOC',
    }, 'tc3');

    expect(result.error).toContain('docId is required');
  });

  it('CATEGORY_BUNDLE without category returns error', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'CATEGORY_BUNDLE',
    }, 'tc4');

    expect(result.error).toContain('category is required');
  });

  it('CATEGORY_BUNDLE with category returns download URL', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    // EBATT-332 Sprint 2 — category vocabulary converged on DOC_TYPES_V2;
    // 'FLOOR' is a valid V2 value (the legacy 'DRAWING' is retired).
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'CATEGORY_BUNDLE', category: 'FLOOR',
    }, 'tc5');

    expect(result.downloadUrl).toBe(
      `/api/v1/packages/download?category=FLOOR&projectId=${PROJECT_ID}`,
    );
  });

  it("generateProjectPackage projectId description reads 'Project context ID'", () => {
    // EBATT-332 Sprint 2 — routes are keyed by project_contexts.id, so the tool's
    // projectId description was corrected from the stale 'Project workflow ID'.
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const shape = (tools.generateProjectPackage.inputSchema as any).shape;
    expect(shape.projectId.description).toBe('Project context ID');
  });

  it('CUSTOM_SELECTION without docIds returns error', async () => {
    const tools = createPackageTools(makeEnv(), testActor('user-1'));
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'CUSTOM_SELECTION',
    }, 'tc6');

    expect(result.error).toContain('docIds is required');
  });

  it('without auth returns error', async () => {
    const tools = createPackageTools(makeEnv(), testActor() as AuthedToolActor);
    const result = await executeTool(tools, {
      projectId: PROJECT_ID, packageType: 'FULL_PROJECT',
    }, 'tc7');

    expect(result.error).toContain('Authentication required');
  });
});
