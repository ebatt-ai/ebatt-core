// @vitest-environment jsdom
/**
 * Tests for EBATT-215 Sprint 5 Phase 1 — useSaveAiDeliverable hook.
 *
 * Six Vitest cases per spec §5 Sprint 5 row 5 and plan §5 Phase 1.
 *
 * The hook composes useSaveToProject (EBATT-214 Sprint 3) with project
 * context reads and @react-pdf client-side rendering. Tests mock all three
 * external surfaces (useProjectContext, useSaveToProject, @react-pdf/renderer)
 * so they exercise only the hook's own logic: input validation, default
 * status application, and error remapping.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

// ----- Module mocks (must be declared before the hook import) -------------

const toBlobMock = vi.fn();
vi.mock('@react-pdf/renderer', () => ({
  pdf: () => ({ toBlob: toBlobMock }),
}));

const saveMock = vi.fn();
vi.mock('@/hooks/useSaveToProject', () => ({
  useSaveToProject: () => ({
    save: saveMock,
    isSaving: false,
    error: null,
  }),
}));

let projectMock: { id: string; name: string } | null = null;
const activateMock = vi.fn();
vi.mock('@/hooks/useProjectContext', () => ({
  useProjectContext: () => ({
    project: projectMock,
    status: projectMock ? 'ready' : 'idle',
    error: null,
    activate: activateMock,
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  }),
  useActiveProject: () => projectMock,
}));

import { useSaveAiDeliverable } from '@/hooks/useSaveAiDeliverable';

// ----- Test fixtures ------------------------------------------------------

function DummyPdf(): React.ReactElement {
  return React.createElement('Document');
}
const dummyElement = React.createElement(DummyPdf);
const dummyBlob = new Blob(['%PDF-1.7 fake'], { type: 'application/pdf' });

const successResult = {
  docRegisterId: 'reg-1',
  docVersionId: 'ver-1',
  revisionLetter: 'A',
  docNumber: 'PRJ-AB12CD-INSTALL-001',
  sha256: 'a'.repeat(64),
  createdAt: '2026-04-22T00:00:00Z',
};

beforeEach(() => {
  saveMock.mockReset();
  toBlobMock.mockReset();
  activateMock.mockReset();
  activateMock.mockResolvedValue(undefined);
  projectMock = { id: 'proj-1', name: 'DC-ALPHA' };
});

// ----- Cases --------------------------------------------------------------

describe('useSaveAiDeliverable — happy path', () => {
  it('renders PDF and calls save with docType and default status S1', async () => {
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockResolvedValueOnce(successResult);

    const { result } = renderHook(() => useSaveAiDeliverable());

    await act(async () => {
      await result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
        title: 'Installation Checklist',
      });
    });

    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-1',
        docType: 'INSTALL',
        status: 'S1',
        title: 'Installation Checklist',
        pdfBlob: dummyBlob,
      }),
    );
    // isProUpgrade must not be set unless caller asks.
    expect(saveMock.mock.calls[0][0].isProUpgrade).toBeUndefined();
  });
});

describe('useSaveAiDeliverable — default-project bootstrap (#47)', () => {
  it('has project → does NOT call ensure-default, saves directly with project.id', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockResolvedValueOnce(successResult);

    const { result } = renderHook(() => useSaveAiDeliverable());

    await act(async () => {
      await result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      });
    });

    expect(fetchSpy).not.toHaveBeenCalledWith(
      '/api/v1/project-context/ensure-default',
      expect.anything(),
    );
    expect(activateMock).not.toHaveBeenCalled();
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'proj-1' }),
    );
    fetchSpy.mockRestore();
  });

  it('no project → POSTs ensure-default, activates returned id, saves with that id', async () => {
    projectMock = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: true, result: { id: 'proj-new', projectCode: 'PRJ-AB12CD', created: true } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockResolvedValueOnce(successResult);

    const { result } = renderHook(() => useSaveAiDeliverable());

    await act(async () => {
      await result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      });
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/project-context/ensure-default',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(activateMock).toHaveBeenCalledWith('proj-new');
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'proj-new' }),
    );
    fetchSpy.mockRestore();
  });

  it('ensure-default 500 → throws ensure_default_failed, does NOT call save', async () => {
    projectMock = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('boom', { status: 500 }),
    );

    const { result } = renderHook(() => useSaveAiDeliverable());

    await expect(
      result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      }),
    ).rejects.toThrow('ensure_default_failed');

    expect(saveMock).not.toHaveBeenCalled();
    expect(toBlobMock).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('useSaveAiDeliverable — error remapping', () => {
  it('surfaces 401 Unauthorized as "Unauthenticated"', async () => {
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockRejectedValueOnce(new Error('Unauthorized'));

    const { result } = renderHook(() => useSaveAiDeliverable());

    await expect(
      result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      }),
    ).rejects.toThrow('Unauthenticated');
  });

  it('surfaces 500 Internal Server Error as "save_failed"', async () => {
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockRejectedValueOnce(new Error('Internal Server Error'));

    const { result } = renderHook(() => useSaveAiDeliverable());

    await expect(
      result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      }),
    ).rejects.toThrow('save_failed');
  });
});

describe('useSaveAiDeliverable — saving state', () => {
  it('flips saving true during the call and back to false after resolution', async () => {
    toBlobMock.mockResolvedValueOnce(dummyBlob);

    let resolveSave: (v: typeof successResult) => void = () => {};
    saveMock.mockImplementationOnce(
      () =>
        new Promise<typeof successResult>((resolve) => {
          resolveSave = resolve;
        }),
    );

    const { result } = renderHook(() => useSaveAiDeliverable());

    expect(result.current.saving).toBe(false);

    let savePromise: Promise<unknown>;
    await act(async () => {
      savePromise = result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      });
    });

    await waitFor(() => expect(result.current.saving).toBe(true));

    await act(async () => {
      resolveSave(successResult);
      await savePromise;
    });

    await waitFor(() => expect(result.current.saving).toBe(false));
  });
});

describe('useSaveAiDeliverable — success return shape', () => {
  it('returns docNumber and revisionLetter from the save primitive', async () => {
    toBlobMock.mockResolvedValueOnce(dummyBlob);
    saveMock.mockResolvedValueOnce(successResult);

    const { result } = renderHook(() => useSaveAiDeliverable());

    let returned: { docNumber: string; revisionLetter: string } | undefined;
    await act(async () => {
      returned = await result.current.saveDeliverable({
        pdfComponent: dummyElement,
        docType: 'INSTALL',
      });
    });

    expect(returned?.docNumber).toBe('PRJ-AB12CD-INSTALL-001');
    expect(returned?.revisionLetter).toBe('A');
  });
});
