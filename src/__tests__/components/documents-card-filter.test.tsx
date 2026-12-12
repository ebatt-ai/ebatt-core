// @vitest-environment jsdom
/**
 * EBATT-224 Sprint 4 — DocumentsCard filter pills (FR-quote-5).
 *
 * Acceptance matrix (SPEC §5 Sprint 4 row 3, 6 cases):
 *   1. "All" pill shows every row.
 *   2. Each group pill (Calculations / Drawings / Manuals / Quotes & Comms)
 *      filters to the documented DocType set.
 *   3. Mutual exclusion — clicking another pill replaces the active one
 *      (single-select radiogroup contract).
 *   4. sessionStorage persists the active filter across remount.
 *   5. ARIA labels are present and correct (radiogroup + radio + aria-checked).
 *   6. A DocType not in any group still appears under "All".
 */
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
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
    id: `doc-${Math.random().toString(36).slice(2, 8)}`,
    docNumber: "PRJ-ABC-IEEE485-001",
    title: "Sample Document",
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

const PROJECT_ID = "proj-filter-test";

// One row per pill bucket plus an "uncategorised" row to cover case 6.
const ROWS: DocumentsCardRow[] = [
  makeRow({ id: "calc-1", docType: "IEEE485", title: "IEEE 485 Sizing" }),
  makeRow({ id: "draw-1", docType: "FLOOR", title: "Floor Plan" }),
  makeRow({ id: "manual-1", docType: "INSTALL", title: "Install Manual" }),
  makeRow({ id: "container-1", docType: "CONTAINER", title: "Container Plan" }),
  makeRow({ id: "rfq-1", docType: "QUOTE_RFQ", title: "RFQ Snapshot" }),
  makeRow({ id: "po-1", docType: "PO", title: "Purchase Order" }),
  // Uncategorised — not in any FILTER_GROUPS bucket.
  makeRow({ id: "uncat-1", docType: "OTHER", title: "Uncategorised Doc" }),
];

beforeEach(() => {
  window.sessionStorage.clear();
  // Stub fetch so any drawer mount stays inert.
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
  window.sessionStorage.clear();
});

function rowButtons(): HTMLButtonElement[] {
  const region = screen.getByTestId("documents-card");
  return within(region)
    .getAllByRole("row")
    .filter((el): el is HTMLButtonElement => el.tagName === "BUTTON");
}

function clickPill(label: RegExp): void {
  const pillsRoot = screen.getByTestId("documents-card-filter-pills");
  const pill = within(pillsRoot).getByRole("radio", { name: label });
  fireEvent.click(pill);
}

describe("DocumentsCard filter pills (EBATT-224 Sprint 4 FR-quote-5)", () => {
  it("[1] 'All' shows every row including uncategorised DocTypes", () => {
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);
    expect(rowButtons()).toHaveLength(ROWS.length);
    expect(screen.getByText("Uncategorised Doc")).toBeInTheDocument();
  });

  it("[2] each group pill filters to its documented DocType set", () => {
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);

    clickPill(/^Calculations$/);
    let titles = rowButtons().map((b) => b.textContent ?? "");
    expect(titles.some((t) => t.includes("IEEE 485 Sizing"))).toBe(true);
    expect(titles.every((t) => !t.includes("Floor Plan"))).toBe(true);
    expect(titles.every((t) => !t.includes("Purchase Order"))).toBe(true);

    clickPill(/^Drawings$/);
    titles = rowButtons().map((b) => b.textContent ?? "");
    expect(titles.some((t) => t.includes("Floor Plan"))).toBe(true);
    expect(titles.every((t) => !t.includes("Install Manual"))).toBe(true);

    clickPill(/^Manuals$/);
    titles = rowButtons().map((b) => b.textContent ?? "");
    // Install Manual + Container Plan both belong in Manuals (CONTAINER per §2.6).
    expect(titles.some((t) => t.includes("Install Manual"))).toBe(true);
    expect(titles.some((t) => t.includes("Container Plan"))).toBe(true);
    expect(titles.every((t) => !t.includes("RFQ Snapshot"))).toBe(true);

    clickPill(/^Quotes & Communications$/);
    titles = rowButtons().map((b) => b.textContent ?? "");
    expect(titles.some((t) => t.includes("RFQ Snapshot"))).toBe(true);
    expect(titles.some((t) => t.includes("Purchase Order"))).toBe(true);
    expect(titles.every((t) => !t.includes("IEEE 485 Sizing"))).toBe(true);
  });

  it("[3] is mutually exclusive — only one pill is aria-checked at a time", () => {
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);

    clickPill(/^Calculations$/);
    let pills = within(
      screen.getByTestId("documents-card-filter-pills"),
    ).getAllByRole("radio");
    let checked = pills.filter(
      (p) => p.getAttribute("aria-checked") === "true",
    );
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAttribute("data-filter-value", "calculations");

    clickPill(/^Drawings$/);
    pills = within(
      screen.getByTestId("documents-card-filter-pills"),
    ).getAllByRole("radio");
    checked = pills.filter((p) => p.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAttribute("data-filter-value", "drawings");
  });

  it("[4] persists the selected filter to sessionStorage across remount", () => {
    const { unmount } = render(
      <ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>,
    );
    clickPill(/^Quotes & Communications$/);
    expect(
      window.sessionStorage.getItem(`ebatt:documents-filter:${PROJECT_ID}`),
    ).toBe("quotes-comms");

    unmount();
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);

    const pills = within(
      screen.getByTestId("documents-card-filter-pills"),
    ).getAllByRole("radio");
    const checked = pills.filter(
      (p) => p.getAttribute("aria-checked") === "true",
    );
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAttribute("data-filter-value", "quotes-comms");

    const titles = rowButtons().map((b) => b.textContent ?? "");
    expect(titles.some((t) => t.includes("RFQ Snapshot"))).toBe(true);
    expect(titles.every((t) => !t.includes("IEEE 485 Sizing"))).toBe(true);
  });

  it("[5] exposes correct ARIA labels (radiogroup + 5 radios + aria-checked)", () => {
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);
    const group = screen.getByRole("radiogroup", {
      name: /Filter documents by category/i,
    });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(5);
    const labels = radios.map((r) => r.textContent?.trim());
    expect(labels).toEqual([
      "All",
      "Calculations",
      "Drawings",
      "Manuals",
      "Quotes & Communications",
    ]);
    // On first mount, "All" is the active default.
    const checked = radios.filter(
      (r) => r.getAttribute("aria-checked") === "true",
    );
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAttribute("data-filter-value", "all");
  });

  it("[6] uncategorised DocTypes still appear under 'All' but not under any group", () => {
    render(<ToastProvider><DocumentsCard projectId={PROJECT_ID} documents={ROWS} /></ToastProvider>);
    // All view: present.
    expect(screen.getByText("Uncategorised Doc")).toBeInTheDocument();

    // Switch to each group pill — uncategorised must disappear from each.
    for (const label of [
      /^Calculations$/,
      /^Drawings$/,
      /^Manuals$/,
      /^Quotes & Communications$/,
    ]) {
      clickPill(label);
      expect(screen.queryByText("Uncategorised Doc")).not.toBeInTheDocument();
    }

    // Back to All: it returns.
    clickPill(/^All$/);
    expect(screen.getByText("Uncategorised Doc")).toBeInTheDocument();
  });
});
