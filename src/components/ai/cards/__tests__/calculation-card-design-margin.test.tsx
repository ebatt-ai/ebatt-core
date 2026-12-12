// @vitest-environment jsdom
/**
 * EBATT-485 Sprint 3 — the assistant's IEEE 485 calculation card rendered the
 * design-margin MULTIPLIER with a "%" suffix, so a 15 % margin read "1.15%".
 *
 * Acceptance (spec §5 Sprint 3, plan §4.2):
 *  1. designMargin 1.15 renders "15%", not "1.15%".
 *  2. A fractional margin (1.125) survives as "12.5%".
 *  3. The 1.0 boundary renders "0%" — pins that the `!== undefined` guard was
 *     not swapped for a truthiness check, which would drop the row entirely.
 *  4. CONTROL — designMargin undefined omits the row (passes before the fix too).
 *  5. CONTROL — the producer still returns the raw factor: the conversion is
 *     display-side only, so the model keeps reading the multiplier it always
 *     read (spec §4.5). Source-text check; passes before the fix too.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { CalculationCard } from "../calculation-cards";
import type { CalcResult } from "../calculation-cards";
import { marginFactorToPercent } from "@/lib/calculations/shared/constants-public";

afterEach(cleanup);

/**
 * Read one ResultTable row's rendered value.
 *
 * ResultTable (src/components/ui/ResultTable.tsx:41-46) renders the value and
 * the suffix as two SIBLING <span> ELEMENTS inside the <dd>. Testing Library's
 * getNodeText concatenates only DIRECT TEXT-NODE children, so the <dd> has no
 * matchable text of its own and `getByText("15%")` finds NOTHING — before or
 * after the fix. Reading dd.textContent (which does traverse descendants) is
 * the only assertion here that can actually go red. Do not "simplify" this to
 * getByText; that regresses the test to vacuous.
 */
function readRow(label: string): string {
  const dt = screen.getByText(label); // <dt> holds the label as a direct text node
  const dd = dt.nextElementSibling; // React.Fragment emits <dt><dd> as siblings in the <dl>
  if (!dd) throw new Error(`no <dd> sibling for row "${label}"`);
  return dd.textContent ?? "";
}

/** Minimal fixture — no other row can collide with the asserted string. */
const base: CalcResult = { requiredCapacityAh: 120 };

describe("CalculationCard design-margin row", () => {
  it("renders a 1.15 multiplier as 15%, not 1.15%", () => {
    render(<CalculationCard data={{ ...base, designMargin: 1.15 }} />);

    // Sourced from the shared helper so the test cannot drift from it.
    expect(readRow("Design margin")).toBe(`${marginFactorToPercent(1.15)}%`);
    expect(readRow("Design margin")).toBe("15%");
  });

  it("keeps a fractional margin: 1.125 renders as 12.5%", () => {
    render(<CalculationCard data={{ ...base, designMargin: 1.125 }} />);

    expect(readRow("Design margin")).toBe("12.5%");
  });

  it("renders the 1.0 boundary as 0% rather than omitting the row", () => {
    render(<CalculationCard data={{ ...base, designMargin: 1.0 }} />);

    expect(readRow("Design margin")).toBe("0%");
  });

  it("CONTROL: omits the row entirely when designMargin is undefined", () => {
    render(<CalculationCard data={base} />);

    expect(screen.queryByText("Design margin")).toBeNull();
  });

  it("CONTROL: the producer still returns the raw factor and CalcResult still types it as a number", () => {
    const tools = readFileSync(
      join(process.cwd(), "src/lib/ai/tools/calculation-tools.ts"),
      "utf8",
    );
    expect(tools).toContain("designMargin: result.designMargin,");
    expect(tools).not.toContain("marginFactorToPercent");

    // EBATT-929: the row builder (and the designMargin guard) moved to the
    // shared display module; the control follows the file, it is not weakened.
    const card = readFileSync(
      join(process.cwd(), "src/components/ai/cards/calc-result-fields.ts"),
      "utf8",
    );
    expect(card).toContain("designMargin?: number;");
    // The guard must stay an explicit undefined check, never truthiness.
    expect(card).toContain("data.designMargin !== undefined");
  });
});
