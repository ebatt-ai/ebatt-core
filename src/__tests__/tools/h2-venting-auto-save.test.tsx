// @vitest-environment jsdom
/**
 * Tests for Sprint-6 H2 venting auto-save wiring.
 * Exercises the shared `useCalculatorAutoSave` hook with docType='H2VENT'
 * to confirm the H2 calculator's configuration threads correctly through
 * the save primitive. Pattern-copies Sprint-5 ieee485-auto-save.test.tsx.
 *
 * Acceptance matrix rows 3 & 5 from EBATT-214 Sprint 6 plan
 * (§Verification Contract) are covered here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Mock the Sprint-3 save hook BEFORE importing the hook under test so the
// module graph picks up the mock.
const saveMock = vi.fn();
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({
    save: saveMock,
    isSaving: false,
    error: null,
  }),
}));

// Mock the active-project hook (null-safe variant).
let activeProjectMock: { id: string; name: string } | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useActiveProject: () => activeProjectMock,
  useProjectContext: () => {
    throw new Error(
      "useProjectContext should not be called from useCalculatorAutoSave",
    );
  },
}));

import { useCalculatorAutoSave } from "@/hooks/useCalculatorAutoSave";

function fakeBlob(): Blob {
  return new Blob(["%PDF-1.7 fake"], { type: "application/pdf" });
}

beforeEach(() => {
  saveMock.mockReset();
  activeProjectMock = { id: "proj-1", name: "DC-TEST" };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("H2 venting autoSave — DRAFT path", () => {
  it("calls save with docType='H2VENT' status='S0' and surfaces a banner", async () => {
    saveMock.mockResolvedValueOnce({
      docRegisterId: "reg-1",
      docVersionId: "ver-1",
      revisionLetter: "A",
      docNumber: "DC-TEST-H2VENT-001",
      sha256: "a".repeat(64),
      createdAt: "2026-04-21T00:00:00Z",
    });

    const { result } = renderHook(() =>
      useCalculatorAutoSave({ docType: "H2VENT" }),
    );

    await act(async () => {
      await result.current.saveDraft(fakeBlob());
    });

    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj-1",
        docType: "H2VENT",
        status: "S0",
      }),
    );
    // isProUpgrade must NOT be set on the draft call.
    expect(saveMock.mock.calls[0][0].isProUpgrade).toBeUndefined();

    expect(result.current.banner?.kind).toBe("info");
    expect(result.current.banner?.text).toContain("Rev A");
    expect(result.current.banner?.text).toContain("DC-TEST-H2VENT-001");
  });
});

describe("H2 venting autoSave — Pro upgrade path", () => {
  it("threads parentDocRegisterId + isProUpgrade=true for H2VENT", async () => {
    saveMock.mockResolvedValueOnce({
      docRegisterId: "reg-1",
      docVersionId: "ver-1",
      revisionLetter: "A",
      docNumber: "DC-TEST-H2VENT-001",
      sha256: "a".repeat(64),
      createdAt: "2026-04-21T00:00:00Z",
    });
    saveMock.mockResolvedValueOnce({
      docRegisterId: "reg-1",
      docVersionId: "ver-2",
      revisionLetter: "B",
      docNumber: "DC-TEST-H2VENT-001",
      sha256: "b".repeat(64),
      createdAt: "2026-04-21T01:00:00Z",
    });

    const { result } = renderHook(() =>
      useCalculatorAutoSave({ docType: "H2VENT" }),
    );

    await act(async () => {
      await result.current.saveDraft(fakeBlob());
    });
    await act(async () => {
      await result.current.saveProUpgrade(fakeBlob());
    });

    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(saveMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        projectId: "proj-1",
        docType: "H2VENT",
        status: "S3",
        isProUpgrade: true,
        parentDocRegisterId: "reg-1",
      }),
    );
    expect(result.current.banner?.text).toContain("Rev B");
  });
});

describe("H2 venting autoSave — no active project", () => {
  it("does not call save and shows the sign-in banner", async () => {
    activeProjectMock = null;

    const { result } = renderHook(() =>
      useCalculatorAutoSave({ docType: "H2VENT" }),
    );

    await act(async () => {
      await result.current.saveDraft(fakeBlob());
    });

    expect(saveMock).not.toHaveBeenCalled();
    expect(result.current.banner?.kind).toBe("info");
    expect(result.current.banner?.text).toMatch(/sign in.*project/i);
  });
});

describe("H2 venting autoSave — save failure", () => {
  it("surfaces an error banner when save rejects (local download proceeds)", async () => {
    saveMock.mockRejectedValueOnce(new Error("network down"));

    const { result } = renderHook(() =>
      useCalculatorAutoSave({ docType: "H2VENT" }),
    );

    await act(async () => {
      await result.current.saveDraft(fakeBlob());
    });

    await waitFor(() => {
      expect(result.current.banner?.kind).toBe("error");
    });
    expect(result.current.banner?.text).toMatch(/save failed/i);
    expect(result.current.banner?.text).toMatch(/downloaded locally/i);
  });
});

describe("H2 venting autoSave — Pro upgrade without prior draft", () => {
  it("warns the user and skips the save call", async () => {
    const { result } = renderHook(() =>
      useCalculatorAutoSave({ docType: "H2VENT" }),
    );

    await act(async () => {
      await result.current.saveProUpgrade(fakeBlob());
    });

    expect(saveMock).not.toHaveBeenCalled();
    expect(result.current.banner?.text).toMatch(/draft first/i);
  });
});
