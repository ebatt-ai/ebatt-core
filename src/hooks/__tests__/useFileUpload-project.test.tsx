// @vitest-environment jsdom
/**
 * EBATT-539 Sprint 4 (D-9) — the Assistant's upload carries the resolved project.
 *
 * T4-1 … T4-4 exercise the pure resolveUploadProjectId(). T4-5, T4-6 and the two
 * added cases (T4-6b loading race, T4-6c no provider) drive useFileUpload under a
 * minimal ProjectCtx value and read the multipart body the hook hands to fetch.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import React from "react";

import { resolveUploadProjectId, useFileUpload } from "@/hooks/useFileUpload";
import { failureSentence } from "@/lib/project-documents/extraction-failure";
import {
  ProjectCtx,
  type ProjectContextValue,
  type ProviderStatus,
} from "@/contexts/ProjectContextProvider";

const UPLOAD_URL = "/api/v1/project-documents/upload";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      result: { uploadId: "u1", filename: "spec.pdf", fileType: "pdf", status: "pending" },
    }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
});

function makeWrapper(
  project: { id: string } | null,
  status: ProviderStatus,
): React.FC<{ children: React.ReactNode }> {
  // The hook reads only `project` and `status` from the context value.
  const value = { project, status } as unknown as ProjectContextValue;
  return function Wrapper({ children }) {
    return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
  };
}

/** Upload one PDF through the hook; returns the FormData body and onSuccess mock. */
async function uploadPdf(
  wrapper?: React.FC<{ children: React.ReactNode }>,
): Promise<{ body: FormData; onSuccess: ReturnType<typeof vi.fn> }> {
  const onSuccess = vi.fn();
  const { result } = renderHook(() => useFileUpload(onSuccess), { wrapper });
  const pdf = new File(["%PDF-1.4"], "spec.pdf", { type: "application/pdf" });
  await act(() =>
    result.current.handleFileChange({
      target: { files: [pdf] },
    } as unknown as React.ChangeEvent<HTMLInputElement>),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe(UPLOAD_URL);
  const body = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
  return { body, onSuccess };
}

describe("resolveUploadProjectId (EBATT-539 D-9)", () => {
  it("T4-1 returns the active project's id over the URL's projectId", () => {
    expect(resolveUploadProjectId({ id: "p1" }, "ready", "?projectId=p2")).toBe("p1");
  });

  it("T4-2 falls back to the URL's projectId while the provider is idle or loading", () => {
    expect(resolveUploadProjectId(null, "loading", "?projectId=p2")).toBe("p2");
    expect(resolveUploadProjectId(null, "idle", "?projectId=p2")).toBe("p2");
  });

  it("T4-3 returns null when the provider failed to load the project", () => {
    expect(resolveUploadProjectId(null, "error", "?projectId=p2")).toBeNull();
  });

  it("T4-4 returns null with no provider, and with no projectId in the URL", () => {
    expect(resolveUploadProjectId(null, null, "?projectId=p2")).toBeNull();
    expect(resolveUploadProjectId(null, "idle", "")).toBeNull();
  });
});

describe("useFileUpload sends the resolved projectId (EBATT-539)", () => {
  it("T4-5 appends the active project's id and the file to the upload body", async () => {
    window.history.replaceState({}, "", "/ai-assistant?projectId=p2");
    const { body, onSuccess } = await uploadPdf(makeWrapper({ id: "p1" }, "ready"));

    expect(body.get("projectId")).toBe("p1");
    expect((body.get("file") as File).name).toBe("spec.pdf");
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0].uploadId).toBe("u1");
  });

  it("T4-6 sends no projectId when no project is active and the URL has none", async () => {
    window.history.replaceState({}, "", "/ai-assistant");
    const { body } = await uploadPdf(makeWrapper(null, "idle"));

    expect(body.has("projectId")).toBe(false);
    expect(body.get("file")).toBeInstanceOf(File);
  });

  it("T4-6b sends the URL's projectId while the provider is still loading it", async () => {
    window.history.replaceState({}, "", "/ai-assistant?projectId=p2");
    const { body } = await uploadPdf(makeWrapper(null, "loading"));

    expect(body.get("projectId")).toBe("p2");
  });

  it("T4-6c sends no projectId when rendered without a provider", async () => {
    window.history.replaceState({}, "", "/ai-assistant?projectId=p2");
    const { body } = await uploadPdf();

    expect(body.has("projectId")).toBe(false);
  });
});

describe("EBATT-544 a failed extraction", () => {
  const STATUS_URL = "/api/v1/project-documents/u1/status";
  const POLL_MS = 2000;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Upload one PDF that starts extracting, answer the first poll with statusResult. */
  async function uploadAndPoll(
    statusResult: Record<string, unknown>,
  ): Promise<ReturnType<typeof vi.fn>> {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          result: { uploadId: "u1", filename: "spec.pdf", fileType: "pdf", status: "extracting" },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, result: statusResult }),
      });
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    const pdf = new File(["%PDF-1.4"], "spec.pdf", { type: "application/pdf" });
    await act(async () => {
      const p = result.current.handleFileChange({
        target: { files: [pdf] },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      await p;
    });
    return onSuccess;
  }

  it("passes no stored error text to onSuccess when extraction failed", async () => {
    const onSuccess = await uploadAndPoll({
      status: "error",
      extractedParams: { error: "[B] invalid x-api-key", phase: "extraction" },
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    const [arg, filename] = onSuccess.mock.calls[0];
    expect(arg.status).toBe("error");
    expect(arg.uploadId).toBe("u1");
    expect(arg).not.toHaveProperty("extractionError");
    expect(arg).not.toHaveProperty("extractedParams");
    expect(JSON.stringify(arg)).not.toContain("x-api-key");
    expect(filename).toBe("spec.pdf");
    // EBATT-777: a row written before the code was stored gets the unknown sentence.
    expect(arg.failureNotice).toBe(failureSentence("unknown"));
  });

  it("passes the stored code's sentence as failureNotice, never the stored text (EBATT-777)", async () => {
    const onSuccess = await uploadAndPoll({
      status: "error",
      extractedParams: { error: "[B] invalid x-api-key", phase: "extraction", code: "provider_auth" },
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    const [arg] = onSuccess.mock.calls[0];
    expect(arg.failureNotice).toBe(failureSentence("provider_auth"));
    expect(arg).not.toHaveProperty("extractedParams");
    expect(JSON.stringify(arg)).not.toContain("x-api-key");
    expect(JSON.stringify(arg)).not.toContain("[B]");
  });

  it("treats a prototype key stored as code as unknown (EBATT-777)", async () => {
    const onSuccess = await uploadAndPoll({
      status: "error",
      extractedParams: { error: "x", code: "toString" },
    });

    expect(onSuccess.mock.calls[0][0].failureNotice).toBe(failureSentence("unknown"));
  });

  it("still passes extractedParams to onSuccess when extraction reached review", async () => {
    const onSuccess = await uploadAndPoll({
      status: "review",
      extractedParams: { systemVoltage: 108 },
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0].extractedParams.systemVoltage).toBe(108);
    expect(onSuccess.mock.calls[0][0]).not.toHaveProperty("failureNotice");
  });

  it("polls the upload's status route after an extracting upload", async () => {
    await uploadAndPoll({ status: "error", extractedParams: { error: "x" } });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(UPLOAD_URL);
    expect(fetchMock.mock.calls[1][0]).toBe(STATUS_URL);
  });
});

describe("EBATT-981 one pick uploads once", () => {
  it("T-981-14 ignores a second pick while the first upload is in flight, then uploads normally", async () => {
    window.history.replaceState({}, "", "/ai-assistant");
    let releaseHeld: (value: unknown) => void = () => {};
    const held = new Promise<unknown>((resolve) => {
      releaseHeld = resolve;
    });
    fetchMock.mockImplementationOnce(() => held);

    const onSuccess = vi.fn();
    const { result } = renderHook(() => useFileUpload(onSuccess));
    const changeEvent = (file: File) =>
      ({ target: { files: [file] } }) as unknown as React.ChangeEvent<HTMLInputElement>;

    const fileA = new File(["A"], "a.pdf", { type: "application/pdf" });
    const fileB = new File(["B"], "b.pdf", { type: "application/pdf" });

    let first!: Promise<void>;
    await act(async () => {
      first = result.current.handleFileChange(changeEvent(fileA));
      await result.current.handleFileChange(changeEvent(fileB));
    });
    // The second change event never reached fetch while the first was held.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseHeld({
        ok: true,
        json: async () => ({
          success: true,
          result: { uploadId: "uA", filename: "a.pdf", fileType: "pdf", status: "pending" },
        }),
      });
      await first;
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    const body = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
    expect((body.get("file") as File).name).toBe("a.pdf");

    // After it settles, a third pick uploads normally.
    const fileC = new File(["C"], "c.pdf", { type: "application/pdf" });
    await act(() => result.current.handleFileChange(changeEvent(fileC)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onSuccess).toHaveBeenCalledTimes(2);
    const secondBody = (fetchMock.mock.calls[1][1] as RequestInit).body as FormData;
    expect((secondBody.get("file") as File).name).toBe("c.pdf");
  });
});
