// @vitest-environment jsdom
/**
 * EBATT-718 Sprint 6 — ComparisonResult (SPEC §5 Sprint 6 cases 1–3, §4.9).
 *
 * Presentational: a fixture `BatteryComparison` renders in the order given. Case 2 pins the claim
 * rule — no text node says "verified" for an all-equal comparison (the word boundary leaves the
 * label's "unverified" alone) — and case 3 pins the 10-hour sentence beside a differing capacity
 * only, with page numbers printed only when the reading named one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MACHINE_READ_LABEL, NO_DIFFERENCES_TEXT } from "@/lib/datasheet-compare/types";
import type { BatteryComparison } from "@/lib/datasheet-compare/types";
import ComparisonResult from "@/app/admin-catalogue-review/ComparisonResult";

function comparisonFixture(overrides: Partial<BatteryComparison> = {}): BatteryComparison {
  return {
    batteryId: "7180001",
    batteryName: "EBATT718-12V150",
    extractionId: 7180001,
    extraction: { status: "review", filename: "ra-718.pdf", confidence: 0.86, pageCount: 4 },
    extractedModel: "EBATT718-12V150",
    label: MACHINE_READ_LABEL,
    summary: "1 difference found by the machine reading; 1 value it did not read",
    fields: [
      { column: "nominal_capacity_ah", label: "Nominal capacity", unit: "Ah", stored: 150, extracted: 100, verdict: "differs", tolerance: "relative", page: 2 },
      { column: "design_life_years", label: "Design life", unit: "years", stored: 10, extracted: null, verdict: "missing", tolerance: "exact", page: null },
      { column: "weight_kg", label: "Weight", unit: "kg", stored: 55.5, extracted: 55.5, verdict: "equal", tolerance: "relative", page: 3 },
    ],
    cells: [
      { endVoltageVpc: 1.75, durationMinutes: 60, storedAmps: 100, extractedAmps: 105, verdict: "differs", page: 3 },
      { endVoltageVpc: 1.75, durationMinutes: 120, storedAmps: 60, extractedAmps: 60, verdict: "equal", page: 3 },
    ],
    counts: {
      fields: { differs: 1, missing: 1, extractedOnly: 0, equal: 1 },
      cells: { differs: 1, missing: 0, extractedOnly: 0, equal: 1 },
    },
    warnings: [],
    ...overrides,
  };
}

function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole("row").slice(1);
}

afterEach(cleanup);

describe("ComparisonResult (EBATT-718)", () => {
  it("case 1: renders the label and summary, then the rows in the order the route returned", () => {
    render(<ComparisonResult comparison={comparisonFixture()} />);

    expect(screen.getByText(MACHINE_READ_LABEL)).toBeInTheDocument();
    expect(screen.getByText("1 difference found by the machine reading; 1 value it did not read")).toBeInTheDocument();

    const fields = screen.getByRole("table", { name: "Compared fields" });
    const verdicts = bodyRows(fields).map((row) => within(row).getAllByRole("cell")[0].textContent ?? "");
    expect(verdicts[0]).toMatch(/^Differs/);
    expect(verdicts[1]).toBe("Not read by the machine");
    expect(verdicts[2]).toBe("Equal");

    const cells = screen.getByRole("table", { name: "Compared discharge cells" });
    expect(within(bodyRows(cells)[0]).getAllByRole("cell")[0].textContent).toBe("Differs");
  });

  it("case 2: an all-equal comparison says no differences and never the word verified", () => {
    const cells = comparisonFixture().cells.map((cell) => ({ ...cell, verdict: "equal" as const }));
    const fields = comparisonFixture().fields.map((field) => ({ ...field, verdict: "equal" as const, extracted: field.stored }));
    render(<ComparisonResult comparison={comparisonFixture({ summary: NO_DIFFERENCES_TEXT, fields, cells })} />);

    expect(screen.getByText("No differences found by the machine reading")).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(/\bverified\b/i);
  });

  it("case 3: the 10-hour sentence sits beside a differing capacity only, and pages print when present", () => {
    const sentence = "The machine reading takes the 10-hour figure when a datasheet gives several.";
    render(<ComparisonResult comparison={comparisonFixture()} />);

    const capacityRow = bodyRows(screen.getByRole("table", { name: "Compared fields" }))[0];
    expect(capacityRow).toHaveTextContent(sentence);
    expect(capacityRow).toHaveTextContent("2");

    const cellRow = bodyRows(screen.getByRole("table", { name: "Compared discharge cells" }))[0];
    expect(cellRow).toHaveTextContent("3");

    const missingRow = bodyRows(screen.getByRole("table", { name: "Compared fields" }))[1];
    expect(within(missingRow).getAllByRole("cell")[5].textContent).toBe("");

    cleanup();
    const fields = comparisonFixture().fields.map((field) => ({ ...field, verdict: "equal" as const, extracted: field.stored }));
    render(<ComparisonResult comparison={comparisonFixture({ fields })} />);
    expect(screen.queryByText(sentence)).toBeNull();
  });
});
