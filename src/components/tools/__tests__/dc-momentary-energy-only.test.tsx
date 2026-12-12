// @vitest-environment jsdom
/**
 * EBATT-765 (ruling I, #701) — the momentary-load "energy only" disclosure on the
 * DCSC requirement panel and the DCSC report (spec §5, cases 1–8).
 *
 *   1. `hasMomentaryLoad` — continuous-only false; any momentary row true, even
 *      an incomplete one.
 *   2. Panel without the prop — no line; the design-aid note still renders.
 *   3. Panel with `momentaryLoadPresent={false}` — no line.
 *   4. Panel with the flag — the line's text is MOMENTARY_LOAD_NOTE, it has no
 *      `role`, and no role="note" exists when `warnings` is empty.
 *   5. Panel with the flag and one warning — both render, neither contains the
 *      other.
 *   6. The sentence survives into a rendered PDF only when the flag is set.
 *   7. The Sizing Requirement budget with the line stays atomic.
 *   8. The sentence names no standard, manufacturer or Kt/Rt symbol.
 *
 * MOMENTARY_LOAD_NOTE is referenced BY SYMBOL in every assertion, never pasted.
 * Scope: these prove the components render what they were handed. Whether the
 * configurator hands the right flag is dcsc-momentary-save-flag.test.tsx (save)
 * and the e2e B1–B3 supplement (panel); whether the engine behaves as the
 * sentence says is dc-momentary-energy-only-effect.test.ts and §8.A RA-765c/d.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { DcRequirementPanel } from "@/components/tools/DcRecommendationCards";
import { MOMENTARY_LOAD_NOTE, hasMomentaryLoad } from "@/lib/dc-systems/dc-persistence";
import type { DcLoadFormRow } from "@/lib/dc-systems/configurator-form";
import type { DcSystemDisplayOutputs } from "@/lib/calculations/shared/dc-system-types";
import {
  buildRequirementRows,
  DESIGN_AID_NOTE_LINES,
  MOMENTARY_LOAD_NOTE_LINES,
  TEMPERATURE_NOTICE_LINES,
} from "@/components/tools/DcSystemConfigReportPDF";
import { sectionWrap, MAX_ATOMIC_SECTION_ROWS } from "@/lib/reports/components";
import { RENDER_TIMEOUT_MS, renderText } from "@/__tests__/reports/pdf-render-harness";
import {
  makeDcSystemProps,
  dcSystemDocument,
  SUB_FLOOR_NOTICE,
} from "@/__tests__/reports/dc-system-report-fixture";

const NUMERICS: DcSystemDisplayOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.04,
  totalLoadWatts: 2500,
  totalEnergyDemandWh: 4033.33,
  designEnergyDemandWh: 5041.67,
  optimumBatteryCapacityAh: 202,
  continuousLoadCurrentA: 10.4,
  optimumChargerContinuousRatingA: 25,
};

const LINE_TESTID = "dc-momentary-energy-only";
const DESIGN_AID_TESTID = "dc-capacity-design-aid";
const WARNINGS_TESTID = "dc-requirement-warnings";

const CONTINUOUS: DcLoadFormRow = { id: 1, isContinuous: true, powerWatts: 500, durationMinutes: 480 };
const MOMENTARY: DcLoadFormRow = { id: 2, isContinuous: false, powerWatts: 2000, durationMinutes: 1 };

afterEach(() => {
  cleanup();
});

describe("EBATT-765 — hasMomentaryLoad", () => {
  it("case 1: should be false for continuous rows only and true once any row is momentary", () => {
    expect(hasMomentaryLoad([CONTINUOUS])).toBe(false);
    expect(hasMomentaryLoad([CONTINUOUS, MOMENTARY])).toBe(true);
    // An incomplete momentary row still counts: the row KIND is what matters.
    const blank: DcLoadFormRow = { id: 3, isContinuous: false, powerWatts: "", durationMinutes: "" };
    expect(hasMomentaryLoad([CONTINUOUS, blank])).toBe(true);
  });
});

describe("EBATT-765 — the requirement panel's momentary-load line", () => {
  it("case 2: should render no line when the prop is absent, and keep the design-aid note", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [] }} />);

    expect(screen.queryByTestId(LINE_TESTID)).toBeNull();
    expect(screen.getByTestId(DESIGN_AID_TESTID)).toBeInTheDocument();
  });

  it("case 3: should render no line when momentaryLoadPresent is false", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [] }} momentaryLoadPresent={false} />);

    expect(screen.queryByTestId(LINE_TESTID)).toBeNull();
  });

  it("case 4: should render the sentence with no role, and no note role without warnings", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [] }} momentaryLoadPresent />);

    const line = screen.getByTestId(LINE_TESTID);
    expect(line.textContent).toBe(MOMENTARY_LOAD_NOTE);
    expect(line).not.toHaveAttribute("role");
    expect(screen.queryAllByRole("note")).toHaveLength(0);
  });

  it("case 5: should render both the line and the warnings block, neither inside the other", () => {
    render(
      <DcRequirementPanel requirement={{ ...NUMERICS, warnings: [SUB_FLOOR_NOTICE] }} momentaryLoadPresent />,
    );

    const line = screen.getByTestId(LINE_TESTID);
    const warningBlock = screen.getByTestId(WARNINGS_TESTID);
    expect(line).toHaveTextContent(MOMENTARY_LOAD_NOTE);
    expect(warningBlock).toHaveTextContent(SUB_FLOOR_NOTICE);
    expect(warningBlock.textContent ?? "").not.toContain(MOMENTARY_LOAD_NOTE);
    expect(warningBlock.contains(line)).toBe(false);
  });
});

describe("EBATT-765 — the DCSC report's momentary-load line", () => {
  it(
    "case 6: should print the sentence only when the report props carry the flag",
    async () => {
      const withFlag = await renderText(dcSystemDocument(makeDcSystemProps({ momentaryLoadPresent: true })));
      const withoutFlag = await renderText(dcSystemDocument(makeDcSystemProps()));

      expect(withFlag).toContain(MOMENTARY_LOAD_NOTE);
      expect(withoutFlag).not.toContain(MOMENTARY_LOAD_NOTE);
    },
    RENDER_TIMEOUT_MS * 2,
  );

  it("case 7: should keep the Sizing Requirement section atomic with the line in its budget", () => {
    // NON-VACUITY FIRST: at zero the comparison below is trivially true.
    expect(MOMENTARY_LOAD_NOTE_LINES).toBeGreaterThan(0);

    // Worst case: one sub-floor notice plus the static note plus this line.
    const budget =
      buildRequirementRows(makeDcSystemProps().requirement).length +
      TEMPERATURE_NOTICE_LINES +
      DESIGN_AID_NOTE_LINES +
      MOMENTARY_LOAD_NOTE_LINES;
    expect(budget, `budget ${budget} vs threshold ${MAX_ATOMIC_SECTION_ROWS}`).toBeLessThanOrEqual(
      MAX_ATOMIC_SECTION_ROWS,
    );
    expect(sectionWrap(budget)).toBe(false);
  });

  it("case 8: should name no standard, manufacturer or rating-factor symbol", () => {
    expect(MOMENTARY_LOAD_NOTE).not.toMatch(/IEEE|485|manufacturer|\bK_?t\b|\bR_?t\b/i);
  });
});
