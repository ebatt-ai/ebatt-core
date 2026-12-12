// @vitest-environment jsdom
/**
 * EBATT-218 Sprint 2 — RevisionHistoryPanel sealed/integrity-hash tests.
 *
 * T1: integrity-hash row renders for every revision
 * T2: "Copy full hash" writes 64-char hash to navigator.clipboard
 * T3: click flips label to "Copied ✓" for 1.5s (fake timers)
 * T4: "Sealed externally" label appears only when sealedExternally=1
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import RevisionHistoryPanel from "@/components/documents/RevisionHistoryPanel";
import type { DocVersionDisplay } from "@/components/documents/types";

const HASH_A = "a1b2c3d4e5f6" + "0".repeat(52);
const HASH_B = "f6e5d4c3b2a1" + "1".repeat(52);

function makeVersions(overrides: Array<Partial<DocVersionDisplay>> = []): DocVersionDisplay[] {
  const defaults: DocVersionDisplay[] = [
    {
      id: "ver-1",
      docId: "doc-1",
      revNumber: 1,
      status: "S0",
      sha256: HASH_A,
      filename: "report-revA.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 1024,
      changeReason: null,
      changeCategory: null,
      createdBy: "user-1",
      createdAt: 1_700_000_000,
    },
    {
      id: "ver-2",
      docId: "doc-1",
      revNumber: 2,
      status: "S3",
      sha256: HASH_B,
      filename: "report-revB.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 2048,
      changeReason: null,
      changeCategory: null,
      sealedExternally: 1,
      createdBy: "user-1",
      createdAt: 1_700_001_000,
    },
  ];

  return defaults.map((d, i) => ({ ...d, ...(overrides[i] ?? {}) }));
}

function setupFetch(versions: DocVersionDisplay[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        result: { doc: null, versions },
      }),
    }),
  );
}

const mockWriteText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: mockWriteText },
    writable: true,
    configurable: true,
  });
  mockWriteText.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("RevisionHistoryPanel — sealed/integrity-hash (EBATT-218 Sprint 2)", () => {
  it("T1: integrity-hash row renders for every revision", async () => {
    const versions = makeVersions();
    setupFetch(versions);

    render(<RevisionHistoryPanel docId="doc-1" projectId="proj-1" />);

    await waitFor(() => {
      const rows = screen.getAllByTestId("integrity-hash-row");
      expect(rows).toHaveLength(2);
    });

    const rows = screen.getAllByTestId("integrity-hash-row");
    expect(rows[0]).toHaveTextContent(HASH_A.slice(0, 12));
    expect(rows[1]).toHaveTextContent(HASH_B.slice(0, 12));
  });

  it("T2: 'Copy full hash' writes full 64-char hash to navigator.clipboard", async () => {
    setupFetch(makeVersions());

    render(<RevisionHistoryPanel docId="doc-1" projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getAllByTestId("copy-hash-btn")).toHaveLength(2);
    });

    const buttons = screen.getAllByTestId("copy-hash-btn");
    fireEvent.click(buttons[0]);

    await waitFor(() => {
      expect(mockWriteText).toHaveBeenCalledWith(HASH_A);
    });
  });

  it("T3: click flips label to 'Copied ✓' for 1.5s", async () => {
    setupFetch(makeVersions());

    render(<RevisionHistoryPanel docId="doc-1" projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getAllByTestId("copy-hash-btn")).toHaveLength(2);
    });

    const btn = screen.getAllByTestId("copy-hash-btn")[0];

    // Switch to fake timers only now that the async fetch/render has settled
    // (global fake timers would stall waitFor's polling). This fakes just the
    // component's 1.5s reset timer created on click. afterEach restores real.
    vi.useFakeTimers();

    // Click triggers async clipboard write + state update
    await act(async () => {
      fireEvent.click(btn);
    });

    expect(btn).toHaveTextContent("Copied ✓");

    // Advance the fake clock past the 1.5s reset window — no wall-clock wait.
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(btn).toHaveTextContent("Copy full hash");
  });

  it("T4: 'Sealed externally' label appears only when sealedExternally=1", async () => {
    setupFetch(makeVersions());

    render(<RevisionHistoryPanel docId="doc-1" projectId="proj-1" />);

    await waitFor(() => {
      expect(screen.getAllByTestId("integrity-hash-row")).toHaveLength(2);
    });

    const sealedLabels = screen.getAllByTestId("sealed-label");
    expect(sealedLabels).toHaveLength(1);
    expect(sealedLabels[0]).toHaveTextContent("Sealed externally");
  });
});
