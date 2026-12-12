// @vitest-environment jsdom
/**
 * Tests for EBATT-268 Sprint 3 — useExportChatPdf hook.
 *
 * Four Vitest cases (T1–T4 per the Sprint 3 plan §Phase 2). The hook composes
 * useSaveAiDeliverable (render + save + projectId — already covered by its own
 * test) with a prepare-fetch to the export-pdf endpoint and element
 * construction. These tests mock useSaveAiDeliverable and global fetch so they
 * exercise only this hook's own logic: prepare wiring, element construction,
 * and the three prepare failure modes. No real network or @react-pdf render.
 */
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';
import { act, renderHook } from '@testing-library/react';

import ChatTranscriptPDF, {
  type ChatTranscriptPDFProps,
} from '@/components/ai/ChatTranscriptPDF';

// ----- Module mocks (must be declared before the hook import) -------------

const saveDeliverableMock = vi.fn();
vi.mock('@/hooks/useSaveAiDeliverable', () => ({
  useSaveAiDeliverable: () => ({
    saveDeliverable: saveDeliverableMock,
    saving: false,
    error: null,
  }),
}));

import { useExportChatPdf } from '@/hooks/useExportChatPdf';

// ----- Test fixtures ------------------------------------------------------

const inputFixture: ChatTranscriptPDFProps = {
  thread: {
    id: 'thread-1',
    tenant_id: 'tenant-1',
    user_id: 'user-1',
    project_context_id: 'proj-1',
    status: 'active',
    total_turns: 2,
    last_compacted_at: null,
    last_message_at: 1_700_000_100,
    created_at: 1_700_000_000,
    archived_at: null,
    deleted_at: null,
  },
  messages: [],
  project: { name: 'DC-ALPHA', code: 'PRJ-AB12CD', stage: 2 },
  decisionsExtracted: ['Use a 2N redundant UPS topology'],
  userName: 'Test User',
  generatedAt: 1_700_000_200,
};

const saveResult = {
  docRegisterId: 'reg-1',
  docVersionId: 'ver-1',
  revisionLetter: 'A',
  docNumber: 'DC-ALPHA-CHAT_TRANSCRIPT-001',
  sha256: 'a'.repeat(64),
  createdAt: '2026-06-16T00:00:00Z',
};

function preparedResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  saveDeliverableMock.mockReset();
  saveDeliverableMock.mockResolvedValue(saveResult);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ----- Cases --------------------------------------------------------------

describe('useExportChatPdf — T1 happy path', () => {
  it('POSTs the prepare endpoint, builds a ChatTranscriptPDF element, and saves as CHAT_TRANSCRIPT', async () => {
    fetchMock.mockResolvedValueOnce(
      preparedResponse({ success: true, result: { input: inputFixture } }),
    );

    const { result } = renderHook(() => useExportChatPdf());

    let returned: unknown;
    await act(async () => {
      returned = await result.current.exportChatPdf('thread-1');
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/ai/threads/thread-1/export-pdf',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      }),
    );

    expect(saveDeliverableMock).toHaveBeenCalledTimes(1);
    const arg = saveDeliverableMock.mock.calls[0][0];
    expect(arg.docType).toBe('CHAT_TRANSCRIPT');
    expect(arg.title).toBe('Chat transcript — DC-ALPHA');
    expect(arg.pdfComponent.type).toBe(ChatTranscriptPDF);
    expect(arg.pdfComponent.props).toEqual(inputFixture);

    expect(returned).toBe(saveResult);
  });
});

describe('useExportChatPdf — T2 prepare 401', () => {
  it('rejects with Error("Unauthenticated"), does NOT call save, and sets error', async () => {
    fetchMock.mockResolvedValueOnce(preparedResponse({}, 401));

    const { result } = renderHook(() => useExportChatPdf());

    await act(async () => {
      await expect(
        result.current.exportChatPdf('thread-1'),
      ).rejects.toThrow('Unauthenticated');
    });

    expect(saveDeliverableMock).not.toHaveBeenCalled();
    expect(result.current.error?.message).toBe('Unauthenticated');
  });
});

describe('useExportChatPdf — T3 prepare non-401 failure', () => {
  it('rejects with export_prepare_failed_500 and does NOT call save', async () => {
    fetchMock.mockResolvedValueOnce(preparedResponse('boom', 500));

    const { result } = renderHook(() => useExportChatPdf());

    await act(async () => {
      await expect(
        result.current.exportChatPdf('thread-1'),
      ).rejects.toThrow('export_prepare_failed_500');
    });

    expect(saveDeliverableMock).not.toHaveBeenCalled();
  });
});

describe('useExportChatPdf — T4 empty input', () => {
  it('rejects with export_prepare_empty when the envelope has no result.input', async () => {
    fetchMock.mockResolvedValueOnce(
      preparedResponse({ success: true, result: {} }),
    );

    const { result } = renderHook(() => useExportChatPdf());

    await act(async () => {
      await expect(
        result.current.exportChatPdf('thread-1'),
      ).rejects.toThrow('export_prepare_empty');
    });

    expect(saveDeliverableMock).not.toHaveBeenCalled();
  });
});
