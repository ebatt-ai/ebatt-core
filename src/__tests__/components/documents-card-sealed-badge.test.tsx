// @vitest-environment jsdom
/**
 * EBATT-218 Sprint 2 — DocumentsCard sealed pill badge tests.
 *
 * T1: pill renders when latestVersionSealedExternally=1
 * T2: pill absent when latestVersionSealedExternally=0
 * T3: pill absent when column is undefined (legacy-row tolerance)
 * T4: pill has correct aria-label="Sealed externally"
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import DocumentsCard from "@/components/projects/DocumentsCard";
import { ToastProvider } from "@/components/ui/ToastProvider";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";

function makeRow(overrides: Partial<DocumentsCardRow> = {}): DocumentsCardRow {
  return {
    id: "doc-1",
    docNumber: "PRJ-001-IEEE485-001",
    title: "IEEE 485 Sizing",
    docType: "IEEE485",
    originator: "USER",
    currentRev: 1,
    revisionLetter: "A",
    currentStatus: "S3",
    updatedAt: 1_700_000_000,
    latestVersionSha256: "a".repeat(64),
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, result: { doc: null, versions: [] } }),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DocumentsCard sealed pill (EBATT-218 Sprint 2)", () => {
  it("T1: renders sealed pill when latestVersionSealedExternally=1", () => {
    render(
      <ToastProvider>
        <DocumentsCard
          projectId="proj-1"
          documents={[makeRow({ latestVersionSealedExternally: 1 })]}
        />
      </ToastProvider>,
    );
    expect(screen.getByLabelText("Sealed externally")).toBeInTheDocument();
  });

  it("T2: pill absent when latestVersionSealedExternally=0", () => {
    render(
      <ToastProvider>
        <DocumentsCard
          projectId="proj-1"
          documents={[makeRow({ latestVersionSealedExternally: 0 })]}
        />
      </ToastProvider>,
    );
    expect(screen.queryByLabelText("Sealed externally")).not.toBeInTheDocument();
  });

  it("T3: pill absent when column is undefined (legacy-row tolerance)", () => {
    const row = makeRow();
    // Simulate legacy row where field might be missing from API response
    (row as unknown as Record<string, unknown>).latestVersionSealedExternally = undefined;
    render(
      <ToastProvider><DocumentsCard projectId="proj-1" documents={[row]} /></ToastProvider>,
    );
    expect(screen.queryByLabelText("Sealed externally")).not.toBeInTheDocument();
  });

  it("T4: pill has correct aria-label", () => {
    render(
      <ToastProvider>
        <DocumentsCard
          projectId="proj-1"
          documents={[makeRow({ latestVersionSealedExternally: 1 })]}
        />
      </ToastProvider>,
    );
    const pill = screen.getByLabelText("Sealed externally");
    expect(pill).toHaveAttribute("aria-label", "Sealed externally");
  });
});
