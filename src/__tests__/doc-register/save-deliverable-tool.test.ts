/**
 * save-deliverable-tool tests — EBATT-214 Sprint 6 Phase 4.
 *
 * Covers:
 *   T1 factory returns exactly {saveDeliverableToRegister}
 *   T2 Zod parses valid HYBRID input
 *   T3 Zod rejects invalid docType
 *   T4 Zod rejects empty pdfBase64
 *   T5 base64 round-trip decodes %PDF-1.4 header correctly
 *   T6 execute without userId returns {error: 'Authentication required'}
 *   T7 execute without env.PROJECT_DOCS returns {error: /R2 bucket/i}
 *   T8 happy path returns shape mapped from saveGeneratedDocument result
 *   T9 saveDeliverableToRegister is NOT present in the tools barrel
 *   T3.1  (EBATT-505) ProjectAccessDeniedError → exactly buildProjectNotFoundResult
 *   T3.2  (EBATT-505) absent projectId → identical value to buildProjectNotFoundResult
 *   T3.3a (EBATT-505) unrelated Error keeps the "Save failed: …" shape
 *   T3.3b (EBATT-505) plain SaveValidationError keeps its message (only the subclass maps)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock server-only (imported transitively by the tools barrel → calculation engine).
vi.mock('server-only', () => ({}));

// vi.hoisted() runs before vi.mock hoisting, so the factory closure
// can reference the mock fn safely.
const { saveGeneratedDocumentMock } = vi.hoisted(() => ({
  saveGeneratedDocumentMock: vi.fn(),
}));
// importOriginal keeps the REAL error classes, so the tool's
// `instanceof ProjectAccessDeniedError` resolves against the class the
// primitive actually throws (EBATT-505).
vi.mock('@/lib/doc-register/save', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/doc-register/save')>()),
  saveGeneratedDocument: saveGeneratedDocumentMock,
}));

import { createSaveDeliverableTool } from '@/lib/ai/tools/save-deliverable-tool';
import { ProjectAccessDeniedError, SaveValidationError } from '@/lib/doc-register/save';
import { buildProjectNotFoundResult } from '@/lib/ai/tools/auth-required';
import type { AIEnv } from '@/lib/ai/provider';
// EBATT-564 (#1278): the tools barrel's graph loads here, during collection.
// Loaded inside the barrel-isolation case it took about 10 s on the IWO worker,
// twice that case's budget.
import * as barrel from '@/lib/ai/tools/index';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

function makeEnv(overrides: Partial<AIEnv> = {}): AIEnv {
  return {
    ANTHROPIC_API_KEY: 'test-key',
    DB: {} as AIEnv['DB'],
    PROJECT_DOCS: {} as AIEnv['PROJECT_DOCS'],
    ...overrides,
  };
}

beforeEach(() => {
  saveGeneratedDocumentMock.mockReset();
});

describe('createSaveDeliverableTool — factory shape', () => {
  it('returns exactly {saveDeliverableToRegister}', () => {
    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    const keys = Object.keys(tools);
    expect(keys).toEqual(['saveDeliverableToRegister']);
    expect(tools.saveDeliverableToRegister).toBeDefined();
  });
});

describe('createSaveDeliverableTool — Zod input schema', () => {
  it('parses a valid HYBRID input', () => {
    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    const schema = tools.saveDeliverableToRegister.inputSchema as {
      parse: (v: unknown) => unknown;
    };
    const parsed = schema.parse({
      pdfBase64: 'YWJj',
      projectId: 'p1',
      docType: 'HYBRID',
    });
    expect(parsed).toMatchObject({
      pdfBase64: 'YWJj',
      projectId: 'p1',
      docType: 'HYBRID',
    });
  });

  it('rejects an invalid docType', () => {
    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    const schema = tools.saveDeliverableToRegister.inputSchema as {
      safeParse: (v: unknown) => { success: boolean };
    };
    const res = schema.safeParse({
      pdfBase64: 'YWJj',
      projectId: 'p1',
      docType: 'FOO',
    });
    expect(res.success).toBe(false);
  });

  it('rejects empty pdfBase64', () => {
    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    const schema = tools.saveDeliverableToRegister.inputSchema as {
      safeParse: (v: unknown) => { success: boolean };
    };
    const res = schema.safeParse({
      pdfBase64: '',
      projectId: 'p1',
      docType: 'HYBRID',
    });
    expect(res.success).toBe(false);
  });
});

describe('createSaveDeliverableTool — base64 decoding', () => {
  it('decodes %PDF-1.4 header correctly via atob', () => {
    // '%PDF-1.4\n' encoded as base64 is 'JVBERi0xLjQK'
    const decoded = atob('JVBERi0xLjQK');
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
    expect(Array.from(bytes)).toEqual([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
    ]);
  });
});

describe('createSaveDeliverableTool — execute guards', () => {
  it('returns {error: Authentication required} when userId is undefined', async () => {
    const tools = createSaveDeliverableTool(makeEnv(), testActor());
    const result = await tools.saveDeliverableToRegister.execute!(
      {
        pdfBase64: 'YWJj',
        projectId: 'p1',
        docType: 'HYBRID',
        status: 'S0',
      },
      { toolCallId: 't1', messages: [] } as never,
    );
    expect(result).toEqual({ error: 'Authentication required' });
    expect(saveGeneratedDocumentMock).not.toHaveBeenCalled();
  });

  it('returns an R2-bucket error when PROJECT_DOCS binding is missing', async () => {
    const env = makeEnv({ PROJECT_DOCS: undefined });
    const tools = createSaveDeliverableTool(env, testActor('user-1'));
    const result = (await tools.saveDeliverableToRegister.execute!(
      {
        pdfBase64: 'YWJj',
        projectId: 'p1',
        docType: 'HYBRID',
        status: 'S0',
      },
      { toolCallId: 't1', messages: [] } as never,
    )) as { error: string };
    expect(result.error).toMatch(/R2 bucket/i);
    expect(saveGeneratedDocumentMock).not.toHaveBeenCalled();
  });
});

describe('createSaveDeliverableTool — happy path', () => {
  it('returns the saveGeneratedDocument result shape', async () => {
    saveGeneratedDocumentMock.mockResolvedValueOnce({
      docRegisterId: 'dr_1',
      docVersionId: 'dv_1',
      revisionLetter: 'A',
      docNumber: 'DC-TEST-HYBRID-001',
      sha256: 'a'.repeat(64),
      createdAt: '2026-04-21T00:00:00Z',
    });

    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    const result = (await tools.saveDeliverableToRegister.execute!(
      {
        pdfBase64: 'JVBERi0xLjQK',
        projectId: 'p1',
        docType: 'HYBRID',
        status: 'S0',
      },
      { toolCallId: 't1', messages: [] } as never,
    )) as Record<string, unknown>;

    expect(saveGeneratedDocumentMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      docRegisterId: 'dr_1',
      docVersionId: 'dv_1',
      revisionLetter: 'A',
      docNumber: 'DC-TEST-HYBRID-001',
      sha256: 'a'.repeat(64),
      createdAt: '2026-04-21T00:00:00Z',
    });
  });
});

/**
 * EBATT-505 Sprint 3. Inside this suite "non-owner" and "nonexistent" are the
 * same mocked throw — saveGeneratedDocument raises ProjectAccessDeniedError for
 * both. What makes them indistinguishable lives in the primitive (Sprint 2
 * T2.3) and at runtime (RA-505c); here T3.2 pins that the tool returns exactly
 * the shared buildProjectNotFoundResult value, with T3.1's key set.
 */
describe('createSaveDeliverableTool — ownership denial (EBATT-505)', () => {
  async function executeWith(projectId: string): Promise<Record<string, unknown>> {
    const tools = createSaveDeliverableTool(makeEnv(), testActor('user-1'));
    return (await tools.saveDeliverableToRegister.execute!(
      { pdfBase64: 'JVBERi0xLjQK', projectId, docType: 'HYBRID', status: 'S0' },
      { toolCallId: 't1', messages: [] } as never,
    )) as Record<string, unknown>;
  }

  it('T3.1 maps a non-owner denial to exactly {error, projectId} via the primitive', async () => {
    saveGeneratedDocumentMock.mockRejectedValueOnce(new ProjectAccessDeniedError());

    const result = await executeWith('p-other');

    expect(result).toEqual({ error: 'Project not found', projectId: 'p-other' });
    expect(Object.keys(result).sort()).toEqual(['error', 'projectId']);
    // The denial came from the primitive; the tool issued no second check.
    expect(saveGeneratedDocumentMock).toHaveBeenCalledTimes(1);
    expect(saveGeneratedDocumentMock).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p-other', userId: 'user-1' }),
    );
  });

  it('T3.2 returns the shared buildProjectNotFoundResult value for an absent project', async () => {
    saveGeneratedDocumentMock.mockRejectedValueOnce(new ProjectAccessDeniedError());
    const missing = await executeWith('p-missing');
    saveGeneratedDocumentMock.mockRejectedValueOnce(new ProjectAccessDeniedError());
    const unowned = await executeWith('p-other');

    expect(JSON.stringify(missing)).toBe(JSON.stringify(buildProjectNotFoundResult('p-missing')));
    expect(Object.keys(missing).sort()).toEqual(Object.keys(unowned).sort());
  });

  it('T3.3a keeps the "Save failed: …" shape for an unrelated failure', async () => {
    saveGeneratedDocumentMock.mockRejectedValueOnce(new Error('R2 put failed'));

    expect(await executeWith('p1')).toEqual({ error: 'Save failed: R2 put failed' });
  });

  it('T3.3b keeps the message of a plain SaveValidationError (only the subclass maps)', async () => {
    saveGeneratedDocumentMock.mockRejectedValueOnce(
      new SaveValidationError('Parent document not found'),
    );

    expect(await executeWith('p1')).toEqual({ error: 'Save failed: Parent document not found' });
  });
});

describe('createSaveDeliverableTool — barrel isolation', () => {
  it('is NOT registered in src/lib/ai/tools/index.ts (createAllTools)', async () => {
    const env = makeEnv();
    const allTools = barrel.createAllTools(env, testActor('user-1'), {
      includeWorkflow: true,
    });
    expect('saveDeliverableToRegister' in allTools).toBe(false);
  });
});
