// @vitest-environment jsdom
/**
 * EBATT-927 (W1-6): the 60 s poll reports the stored `extracting` status with
 * `timedOut`, never `pending`, and the hook schedules exactly one status read at
 * the stall limit which triggers one retry. Fake timers drive both the poll and
 * the delayed check.
 */
import { act, renderHook } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useFileUpload } from "@/hooks/useFileUpload";
import { failureSentence } from "@/lib/project-documents/extraction-failure";

const UPLOAD_URL = "/api/v1/project-documents/upload";
const RETRY_URL = "/api/v1/project-documents/u1/retry";
const POLL_MS = 2000;
const UPLOAD_BODY = {
  success: true,
  result: {
    uploadId: "u1",
    filename: "spec.pdf",
    fileType: "pdf",
    status: "extracting",
  },
};
const POLL_BODY = { success: true, result: { status: "extracting" } };
const STALLED_BODY = {
  success: true,
  result: {
    status: "extracting",
    stalled: true,
    stalledCode: "extraction_stalled",
  },
};

let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Answers the upload, the first 30 status polls, then the delayed stalled read,
 * and routes the retry to `retry`. Returns a counter of status calls.
 */
function installFetch(retry: () => Promise<unknown>): () => number {
  let statusCalls = 0;
  fetchMock.mockImplementation((url: string) => {
    if (url === UPLOAD_URL) {
      return Promise.resolve(jsonResponse(UPLOAD_BODY));
    }
    if (url === RETRY_URL) return retry();
    statusCalls += 1;
    return Promise.resolve(
      jsonResponse(statusCalls <= 30 ? POLL_BODY : STALLED_BODY),
    );
  });
  return () => statusCalls;
}

/** Upload a PDF that stays extracting for all 30 polls. */
async function uploadToTimeout(result: {
  current: ReturnType<typeof useFileUpload>;
}): Promise<void> {
  const pdf = new File(["%PDF-1.4"], "spec.pdf", { type: "application/pdf" });
  await act(async () => {
    const pending = result.current.handleFileChange({
      target: { files: [pdf] },
    } as unknown as React.ChangeEvent<HTMLInputElement>);
    for (let i = 0; i < 30; i += 1) {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    }
    await pending;
  });
}

/** Fires the delayed stall check; the retry promise may still be pending. */
async function fireStallCheck(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(625_000);
    await Promise.resolve();
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useFileUpload stall handling (EBATT-927)", () => {
  it("should return extracting + timedOut after 30 extracting polls, never pending", async () => {
    installFetch(() => Promise.resolve(jsonResponse({ success: true })));
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));

    await uploadToTimeout(result);

    expect(onSuccess).toHaveBeenCalledTimes(1);
    const [arg] = onSuccess.mock.calls[0];
    expect(arg.status).toBe("extracting");
    expect(arg.timedOut).toBe(true);
    expect(arg.status).not.toBe("pending");
  });

  it("should show the retrying notice, make one retry, then the retried notice", async () => {
    const retry = deferred<unknown>();
    const statusCalls = installFetch(() => retry.promise);
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    await uploadToTimeout(result);

    await fireStallCheck();

    expect(result.current.uploadError).toBe("Extraction stalled — retrying…");
    expect(statusCalls()).toBe(31);
    const retryCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        url === RETRY_URL && (init as RequestInit | undefined)?.method === "POST",
    );
    expect(retryCalls).toHaveLength(1);

    await act(async () => {
      retry.resolve(
        jsonResponse({
          success: true,
          result: { retried: true, status: "error", failureCode: "provider_auth" },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.uploadError).toBe(
      `Extraction stalled — retried; extraction failed. ${failureSentence("provider_auth")}`,
    );
  });

  it("should show the plain retried notice when the retry carries no failure code", async () => {
    const retry = deferred<unknown>();
    installFetch(() => retry.promise);
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    await uploadToTimeout(result);
    await fireStallCheck();

    await act(async () => {
      retry.resolve(
        jsonResponse({
          success: true,
          result: { retried: true, status: "review" },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.uploadError).toBe("Extraction stalled — retried.");
  });

  it("should include the server message when the retry is refused", async () => {
    installFetch(() =>
      Promise.resolve(
        jsonResponse(
          {
            success: false,
            error: { message: "Cannot retry document with status 'extracting'." },
          },
          false,
          409,
        ),
      ),
    );
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    await uploadToTimeout(result);

    await fireStallCheck();

    expect(result.current.uploadError).toBe(
      "Extraction stalled — retry failed: Cannot retry document with status 'extracting'.",
    );
  });

  it("should use the generic notice when the retry fetch rejects", async () => {
    installFetch(() => Promise.reject(new Error("network down")));
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    await uploadToTimeout(result);

    await fireStallCheck();

    expect(result.current.uploadError).toBe("Extraction stalled — retry failed.");
  });

  it("should clear the delayed check on unmount", async () => {
    installFetch(() => Promise.resolve(jsonResponse({ success: true })));
    const onSuccess = vi.fn();
    const { result, unmount } = renderHook(() => useFileUpload(onSuccess));
    await uploadToTimeout(result);
    const before = fetchMock.mock.calls.length;

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(625_000);
    });

    expect(fetchMock.mock.calls.length).toBe(before);
    expect(fetchMock.mock.calls.some(([url]) => url === RETRY_URL)).toBe(false);
  });
});
