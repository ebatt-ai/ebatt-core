// @vitest-environment jsdom
/**
 * Tests for EBATT-269 Sprint 2 — useSubmitExpertReply hook.
 *
 * Six Vitest cases per the Sprint 2 plan §Phase 2.
 *
 * The hook renders the EXPERT_ADVICE PDF client-side (via the compiler's
 * generatePdfBlob, which calls @react-pdf/renderer's pdf().toBlob()), computes
 * an in-browser SHA-256, and POSTs a multipart payload to the Sprint-1 reply
 * route. These tests mock the @react-pdf render and stub global.fetch so they
 * exercise only the hook's own logic: FormData assembly (single-source-of-truth
 * replyText, hex sha256, pdfBlob), URL construction, response parsing, error
 * remapping, and the submitting flag. The real PDF render + live round-trip are
 * deferred to the Sprint 4 e2e (mock-trap R1).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

// ----- Module mocks (must be declared before the hook import) -------------

const toBlobMock = vi.fn();
vi.mock('@react-pdf/renderer', () => ({
  pdf: () => ({ toBlob: toBlobMock }),
  // ExpertAdvicePDF imports these; they are never rendered (pdf() is mocked).
  Document: 'Document',
  Page: 'Page',
  Text: 'Text',
  View: 'View',
  StyleSheet: { create: (s: unknown) => s },
}));

import { useSubmitExpertReply } from '@/hooks/useSubmitExpertReply';
import type { ExpertAdvicePDFProps } from '@/components/comms/ExpertAdvicePDF';

// ----- Test fixtures ------------------------------------------------------

const props: ExpertAdvicePDFProps = {
  question: 'What busbar rating do I need for a 480V DC string?',
  reply:
    'Use a minimum 250A continuous-rated busbar with a 1.25 derating factor for the worst-case ambient.',
  project: { name: 'DC-ALPHA', code: 'PRJ-AB12CD', stage: 2 },
  expert: { name: 'Jordan Lee', role: 'Principal Electrical Engineer' },
  submittedAt: 1_700_000_000,
  answeredAt: 1_700_086_400,
};

const successResult = {
  docRegisterId: 'reg-1',
  docVersionId: 'ver-1',
  threadId: 'thread-1',
  notifiedUser: true,
};

const renderedBlob = new Blob(['%PDF-1.7 expert-advice'], {
  type: 'application/pdf',
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  toBlobMock.mockReset();
  toBlobMock.mockResolvedValue(renderedBlob);
  // Fallback F1 (plan §Fallback phases): jsdom's Blob.arrayBuffer() yields a
  // cross-realm ArrayBuffer that Node's SubtleCrypto.digest rejects in this
  // vitest runtime. Stub digest to a deterministic 32-byte buffer — the hook's
  // own hex-encoding (→ 64 lowercase hex) and FormData wiring are still
  // exercised. Real browsers always have a working crypto.subtle; hook code is
  // unchanged.
  vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async () => {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = i;
    return out.buffer;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ----- Cases --------------------------------------------------------------

describe('useSubmitExpertReply — happy path', () => {
  it('POSTs the correct reply URL with replyText/sha256/pdfBlob FormData and returns result', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ success: true, result: successResult }));

    const { result } = renderHook(() => useSubmitExpertReply());

    let returned: typeof successResult | undefined;
    await act(async () => {
      returned = await result.current.submitReply('req-42', props);
    });

    expect(returned).toEqual(successResult);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/v1/expert-queue/req-42/reply');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    });

    const fd = (init as RequestInit).body as FormData;
    expect(fd).toBeInstanceOf(FormData);
    expect(fd.has('replyText')).toBe(true);
    expect(fd.has('sha256')).toBe(true);
    const pdfEntry = fd.get('pdfBlob');
    expect(pdfEntry).toBeInstanceOf(Blob);
    expect((pdfEntry as File).name).toBe('expert-advice.pdf');

    fetchSpy.mockRestore();
  });
});

describe('useSubmitExpertReply — single source of truth', () => {
  it('sends replyText exactly equal to props.reply', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ success: true, result: successResult }));

    const { result } = renderHook(() => useSubmitExpertReply());

    await act(async () => {
      await result.current.submitReply('req-42', props);
    });

    const fd = (fetchSpy.mock.calls[0][1] as RequestInit).body as FormData;
    expect(fd.get('replyText')).toBe(props.reply);

    fetchSpy.mockRestore();
  });
});

describe('useSubmitExpertReply — sha256 shape', () => {
  it('appends a 64-char lowercase hex sha256', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ success: true, result: successResult }));

    const { result } = renderHook(() => useSubmitExpertReply());

    await act(async () => {
      await result.current.submitReply('req-42', props);
    });

    const fd = (fetchSpy.mock.calls[0][1] as RequestInit).body as FormData;
    const sha = fd.get('sha256');
    expect(typeof sha).toBe('string');
    expect(sha).toMatch(/^[a-f0-9]{64}$/);

    fetchSpy.mockRestore();
  });
});

describe('useSubmitExpertReply — error remapping', () => {
  it('surfaces route 400 error.message and rethrows', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { message: 'Invalid reply body', type: 'validation_error' } },
        400,
      ),
    );

    const { result } = renderHook(() => useSubmitExpertReply());

    await expect(
      result.current.submitReply('req-42', props),
    ).rejects.toThrow('Invalid reply body');

    await waitFor(() => expect(result.current.error).toBe('Invalid reply body'));

    fetchSpy.mockRestore();
  });

  it('falls back to statusText when a non-ok response has no JSON body (401)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('', { status: 401, statusText: 'Unauthorized' }),
    );

    const { result } = renderHook(() => useSubmitExpertReply());

    await expect(
      result.current.submitReply('req-42', props),
    ).rejects.toThrow('Unauthorized');

    await waitFor(() => expect(result.current.error).toBe('Unauthorized'));

    fetchSpy.mockRestore();
  });
});

describe('useSubmitExpertReply — submitting state', () => {
  it('flips submitting true in-flight and back to false after resolution', async () => {
    let resolveFetch: (r: Response) => void = () => {};
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { result } = renderHook(() => useSubmitExpertReply());

    expect(result.current.submitting).toBe(false);

    let submitPromise: Promise<unknown>;
    await act(async () => {
      submitPromise = result.current.submitReply('req-42', props);
    });

    await waitFor(() => expect(result.current.submitting).toBe(true));

    await act(async () => {
      resolveFetch(jsonResponse({ success: true, result: successResult }));
      await submitPromise;
    });

    await waitFor(() => expect(result.current.submitting).toBe(false));

    fetchSpy.mockRestore();
  });
});
