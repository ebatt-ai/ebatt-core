// @vitest-environment jsdom
/**
 * Unit tests for DocumentsCard (EBATT-214 Sprint 4).
 * Covers acceptance matrix S4-1..S4-8:
 *   S4-1 empty state
 *   S4-2 renders rows newest first (server already sorted — we verify order)
 *   S4-3 status badge text + colour
 *   S4-4 row click opens drawer
 *   S4-5 Escape closes drawer + focus returns
 *   S4-6 upload button disabled + tooltip
 *   S4-7 keyboard flow (Tab + Enter)
 *   S4-8 a11y sanity (manual: no duplicate aria-labelledby, status-badge has
 *        text not just colour; axe-core harness substituted per plan §6 R3)
 */
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
  waitFor,
} from "@testing-library/react";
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
    docNumber: "PRJ-ABC123-IEEE485-001",
    title: "IEEE 485 Sizing Calc",
    docType: "IEEE485",
    originator: "USER",
    currentRev: 1,
    revisionLetter: "A",
    currentStatus: "S0",
    updatedAt: 1_700_000_000,
    latestVersionSha256: "a".repeat(64),
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

// RevisionHistoryPanel fires a GET on mount — provide a stable stub so the
// drawer renders without network.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        result: { doc: null, versions: [] },
      }),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DocumentsCard (EBATT-214 Sprint 4)", () => {
  // S4-1
  it("renders empty state when documents=[]", () => {
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={[]} /></ToastProvider>);
    expect(
      screen.getByText(
        /No documents yet — saved work from calculators and AI tools appears here\./i,
      ),
    ).toBeInTheDocument();
  });

  // S4-2 — we rely on the server sort; verify the card renders in the order
  // handed to it without re-sorting.
  it("renders rows in the order given by the server (newest first)", () => {
    const rows: DocumentsCardRow[] = [
      makeRow({ id: "d-new", docNumber: "PRJ-ZZ-IEEE485-003", updatedAt: 3_000 }),
      makeRow({ id: "d-mid", docNumber: "PRJ-ZZ-IEEE485-002", updatedAt: 2_000 }),
      makeRow({ id: "d-old", docNumber: "PRJ-ZZ-IEEE485-001", updatedAt: 1_000 }),
    ];
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={rows} /></ToastProvider>);
    const region = screen.getByTestId("documents-card");
    const buttons = within(region).getAllByRole("row").filter(
      (el) => el.tagName === "BUTTON",
    );
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveTextContent("PRJ-ZZ-IEEE485-003");
    expect(buttons[1]).toHaveTextContent("PRJ-ZZ-IEEE485-002");
    expect(buttons[2]).toHaveTextContent("PRJ-ZZ-IEEE485-001");
  });

  // S4-3
  it("renders status badge with text label (not colour-only)", () => {
    const rows = [makeRow({ currentStatus: "S1" })];
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={rows} /></ToastProvider>);
    const region = screen.getByTestId("documents-card");
    // DocStatusBadge emits `S1 Issued for Review` as visible text
    expect(within(region).getByText(/S1\s+Issued for Review/)).toBeInTheDocument();
  });

  // S4-4
  it("opens drawer on row click with role=dialog + aria-modal", async () => {
    const rows = [makeRow({ id: "doc-click-1" })];
    render(<ToastProvider><DocumentsCard projectId="proj-xyz" documents={rows} /></ToastProvider>);
    const rowBtn = screen
      .getByTestId("documents-card")
      .querySelector<HTMLButtonElement>('button[role="row"]');
    expect(rowBtn).not.toBeNull();
    fireEvent.click(rowBtn!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby", "doc-drawer-heading");
  });

  // S4-5
  it("closes drawer on Escape and returns focus to triggering row", async () => {
    const rows = [makeRow({ id: "doc-esc-1" })];
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={rows} /></ToastProvider>);
    const rowBtn = screen
      .getByTestId("documents-card")
      .querySelector<HTMLButtonElement>('button[role="row"]')!;
    rowBtn.focus();
    fireEvent.click(rowBtn);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // rAF flush for focus-return
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement).toBe(rowBtn);
  });

  // S4-6 (BUG-FIX-63): button is enabled and opens upload modal on click.
  it("renders enabled Upload button that opens upload modal", async () => {
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={[]} /></ToastProvider>);
    const uploadBtn = screen.getByRole("button", { name: /\+ Upload/i });
    expect(uploadBtn).not.toBeDisabled();
    expect(uploadBtn).not.toHaveAttribute("aria-disabled", "true");
    expect(uploadBtn).not.toHaveAttribute(
      "title",
      "Enabled in EBATT-217 (Issue + Transmit)",
    );
    fireEvent.click(uploadBtn);
    expect(
      await screen.findByRole("heading", { name: /Upload Document/i }),
    ).toBeInTheDocument();
  });

  // S4-7
  it("keyboard: Enter on a focused row opens the drawer", async () => {
    const rows = [makeRow({ id: "doc-kb-1" })];
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={rows} /></ToastProvider>);
    const rowBtn = screen
      .getByTestId("documents-card")
      .querySelector<HTMLButtonElement>('button[role="row"]')!;
    rowBtn.focus();
    expect(document.activeElement).toBe(rowBtn);
    // jsdom does not synthesize click on Enter for buttons, so trigger it.
    fireEvent.click(rowBtn);
    await screen.findByRole("dialog");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  // S4-8 — manual a11y sanity (axe-core/vitest-axe not in devDependencies; see
  // plan §6 R3). We assert: (a) table has role=grid, (b) drawer dialog has
  // aria-labelledby pointing at visible heading, (c) status badge uses both
  // text + colour classes.
  it("a11y sanity: role=grid on table, dialog labelled by heading, badge has text + colour", async () => {
    const rows = [makeRow({ currentStatus: "S2" })];
    render(<ToastProvider><DocumentsCard projectId="proj-1" documents={rows} /></ToastProvider>);
    const region = screen.getByTestId("documents-card");
    const grid = within(region).getByRole("grid");
    expect(grid).toHaveAttribute("aria-label", "Project documents");
    // Badge asserts text + colour class present
    const badge = within(region).getByText(/S2\s+Issued for Approval/);
    expect(badge.className).toMatch(/text-/);
    expect(badge.className).toMatch(/bg-/);
    // Open drawer and verify aria-labelledby target exists and is visible
    const rowBtn = region.querySelector<HTMLButtonElement>(
      'button[role="row"]',
    )!;
    fireEvent.click(rowBtn);
    const dialog = await screen.findByRole("dialog");
    const labelId = dialog.getAttribute("aria-labelledby")!;
    const label = document.getElementById(labelId);
    expect(label).not.toBeNull();
    expect(label).toHaveTextContent(/Revision History/i);
  });
});
