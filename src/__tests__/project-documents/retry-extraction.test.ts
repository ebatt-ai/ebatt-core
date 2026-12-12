/**
 * Tests for retryDocumentExtraction AI tool (BUG-FIX-11).
 * Validates tool behavior for retry success, failure, and edge cases.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock extraction engine
const mockExtractProjectParameters = vi.fn();
const mockIsExtractionError = vi.fn();
vi.mock('@/lib/project-documents/extraction-engine', () => ({
  extractProjectParameters: (...args: unknown[]) => mockExtractProjectParameters(...args),
  isExtractionError: (...args: unknown[]) => mockIsExtractionError(...args),
  isDatasheetRouting: (result: unknown) =>
    result != null && typeof result === 'object' && 'routedTo' in result,
}));

// Mock queries
const mockGetUploadById = vi.fn();
const mockListUserUploads = vi.fn();
const mockUpdateUploadStatus = vi.fn();
vi.mock('@/lib/project-documents/queries', () => ({
  getUploadById: (...args: unknown[]) => mockGetUploadById(...args),
  listUserUploads: (...args: unknown[]) => mockListUserUploads(...args),
  updateUploadStatus: (...args: unknown[]) => mockUpdateUploadStatus(...args),
}));

// Mock extraction schemas
vi.mock('@/lib/project-documents/extraction-schemas', () => ({
  identifyGaps: () => [],
}));

// Mock merge engine and gap analyzer
vi.mock('@/lib/project-documents/merge-engine', () => ({
  mergeExtractionResults: vi.fn(),
}));
vi.mock('@/lib/project-documents/gap-analyzer', () => ({
  analyzeGaps: vi.fn(),
}));

import { createProjectDocumentTools } from '@/lib/ai/tools/project-document-tools';
import type { AIEnv } from '@/lib/ai/provider';
import { extractionFailedMessage, failureSentence } from '@/lib/project-documents/extraction-failure';

describe('retryDocumentExtraction tool', () => {
  const mockR2Get = vi.fn();
  const mockEnv: AIEnv = {
    ANTHROPIC_API_KEY: 'test-key',
    DB: {} as any,
    PROJECT_DOCS: { get: mockR2Get } as any,
  };
  const userId = 'user-123';

  beforeEach(() => {
    mockGetUploadById.mockReset();
    mockUpdateUploadStatus.mockReset();
    mockExtractProjectParameters.mockReset();
    mockIsExtractionError.mockReset();
    mockR2Get.mockReset();
  });

  function getRetryTool() {
    const tools = createProjectDocumentTools(mockEnv, userId);
    return tools.retryDocumentExtraction;
  }

  it('should return error when not authenticated', async () => {
    const tools = createProjectDocumentTools(mockEnv);
    const result = await tools.retryDocumentExtraction.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );
    expect(result).toHaveProperty('error');
    expect((result as any).error).toContain('Authentication required');
  });

  it('should return error when document not found', async () => {
    mockGetUploadById.mockResolvedValue(null);

    const tool = getRetryTool();
    const result = await tool.execute!(
      { uploadId: 'nonexistent' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );
    expect(result).toHaveProperty('error');
    expect((result as any).error).toContain('not found');
  });

  it('should reject retry for non-error/non-pending documents', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'review',
      filename: 'test.pdf',
      fileType: 'pdf',
      r2Key: 'docs/test.pdf',
    });

    const tool = getRetryTool();
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );
    expect(result).toHaveProperty('error');
    expect((result as any).error).toContain("status 'review'");
  });

  it('should return error when R2 file not found', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      fileType: 'pdf',
      r2Key: 'docs/test.pdf',
    });
    mockR2Get.mockResolvedValue(null);

    const tool = getRetryTool();
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );
    expect(result).toHaveProperty('error');
    expect((result as any).error).toContain('not found in storage');
  });

  it('should succeed on retry when extraction works', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      fileType: 'pdf',
      r2Key: 'docs/test.pdf',
    });
    mockR2Get.mockResolvedValue({
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(10)),
    });
    mockIsExtractionError.mockReturnValue(false);
    mockExtractProjectParameters.mockResolvedValue({
      projectType: 'general',
      confidence: 0.8,
      params: { systemVoltage: 125 },
      gaps: [],
      warnings: [],
    });

    const tool = getRetryTool();
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );

    expect((result as any).success).toBe(true);
    expect((result as any).retried).toBe(true);
    expect((result as any).status).toBe('review');
    expect((result as any).projectType).toBe('general');
    expect(mockUpdateUploadStatus).toHaveBeenCalledTimes(2); // extracting + review
  });

  it('should return error when retry extraction fails', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      fileType: 'pdf',
      r2Key: 'docs/test.pdf',
    });
    mockR2Get.mockResolvedValue({
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(10)),
    });
    mockIsExtractionError.mockReturnValue(true);
    mockExtractProjectParameters.mockResolvedValue({
      phase: 'extraction',
      message: 'Still failing',
    });

    const tool = getRetryTool();
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain('Retry failed');
    expect((result as any).status).toBe('error');
    expect(mockUpdateUploadStatus).toHaveBeenCalledTimes(2); // extracting + error
  });

  it.each([
    ['extraction', 'provider_unavailable', extractionFailedMessage('provider_unavailable'), failureSentence('provider_unavailable')],
    ['content_prep', 'document_unreadable', 'Unsupported file type: x', 'Unsupported file type: x'],
  ])('should store the %s failure code %s and return its message (EBATT-777)', async (phase, code, message, shown) => {
    mockGetUploadById.mockResolvedValue({ id: 'doc-1', status: 'error', filename: 'test.pdf', fileType: 'pdf', r2Key: 'docs/test.pdf' });
    mockR2Get.mockResolvedValue({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(10)) });
    mockIsExtractionError.mockReturnValue(true);
    mockExtractProjectParameters.mockResolvedValue({ phase, code, message });
    const result = (await getRetryTool().execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    )) as Record<string, unknown>;

    expect(JSON.parse(mockUpdateUploadStatus.mock.calls[1][2].extractedParams)).toEqual({ error: message, phase, code });
    expect(result.failureCode).toBe(code);
    expect(result.failureMessage).toBe(shown);
    expect(result.error).toBe(`Retry failed: ${message}`);
  });

  it('should return error when PROJECT_DOCS binding is unavailable', async () => {
    const envWithoutR2: AIEnv = {
      ANTHROPIC_API_KEY: 'test-key',
      DB: {} as any,
    };

    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      fileType: 'pdf',
      r2Key: 'docs/test.pdf',
    });

    const tools = createProjectDocumentTools(envWithoutR2, userId);
    const result = await tools.retryDocumentExtraction.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );
    expect((result as any).error).toContain('storage unavailable');
  });
});

describe('interpretProjectDocument error display', () => {
  beforeEach(() => {
    mockGetUploadById.mockReset();
  });

  function getInterpretTool(env: AIEnv) {
    const tools = createProjectDocumentTools(env, 'user-123');
    return tools.interpretProjectDocument;
  }

  it('should include phase-specific error message for classification failure', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      extractedParams: { error: 'timeout', phase: 'classification' },
    });

    const tool = getInterpretTool({
      ANTHROPIC_API_KEY: 'test',
      DB: {} as any,
    });
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("couldn't be identified");
    expect((result as any).suggestions).toEqual(
      expect.arrayContaining([expect.stringContaining('retryDocumentExtraction')]),
    );
  });

  it('should include phase-specific error message for extraction failure', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      extractedParams: { error: 'schema mismatch', phase: 'extraction' },
    });

    const tool = getInterpretTool({
      ANTHROPIC_API_KEY: 'test',
      DB: {} as any,
    });
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("couldn't be extracted");
  });

  it('should include phase-specific error message for content_prep failure', async () => {
    mockGetUploadById.mockResolvedValue({
      id: 'doc-1',
      status: 'error',
      filename: 'test.pdf',
      extractedParams: { error: 'bad format', phase: 'content_prep' },
    });

    const tool = getInterpretTool({
      ANTHROPIC_API_KEY: 'test',
      DB: {} as any,
    });
    const result = await tool.execute!(
      { uploadId: 'doc-1' },
      { toolCallId: 'tc1', messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("couldn't be processed");
  });
});
