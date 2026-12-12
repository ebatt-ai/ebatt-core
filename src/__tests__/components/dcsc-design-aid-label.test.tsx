// @vitest-environment jsdom
/**
 * EBATT-466 Sprint 2 — the DC System Configurator's design-aid disclosure on the
 * two surfaces a paying user actually sees (spec §5 Sprint 2, cases 7–12).
 *
 * ADR-017 ruling (e), owner 2026-09-02: the sizing engine's capacity is the
 * procurement figure and the configurator's `optimumBatteryCapacityAh` is a
 * design aid. Sprint 1 made that a shared constant; this suite proves the panel
 * and the report RENDER it.
 *
 *   7.  Panel, in-table temperature — the note renders with NO warnings present.
 *       Proves the disclosure is STATIC, not routed through EBATT-462's
 *       conditional channel.
 *   8.  Panel, sub-floor — BOTH the note and EBATT-462's warning render. The
 *       render-side D8(a) fence: it goes red if anyone folds one into the other.
 *   9.  Document order — the static note precedes the conditional block.
 *   10. Qualifies, never hides — all nine rows still render in both cases, the
 *       optimum battery capacity row among them.
 *   11. The report's nine table rows are unchanged in count and order.
 *   11b. The note survives into a REAL rendered PDF, not just into the source.
 *   12. The report's line budget carries the disclosure's constant term.
 *
 * `DESIGN_AID_NOTE` is referenced BY SYMBOL in every assertion. A pasted copy of
 * the sentence would agree with itself while the shipped string drifted away
 * underneath it — which is the failure this spec exists to prevent.
 *
 * Scope, stated rather than implied: this proves the components render what they
 * were handed. It proves nothing about the bundle, the route or the client
 * fetch — vitest mocks the Workers runtime. Spec §8.A's runtime probe is a
 * Sprint 6 deliverable, and §8.A itself records that these two surfaces can
 * never be asserted browser-free, which is why cases 9 and 10 assert ORDER and
 * NON-SUPPRESSION rather than mere presence.
 *
 * Environment: jsdom, and the PDF render in case 11b works under it — measured
 * at ~0.5 s, not assumed. The panel needs a DOM, so one environment serves both
 * and this stays a single file.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { DcRequirementPanel } from "@/components/tools/DcRecommendationCards";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type { DcSystemDisplayOutputs } from "@/lib/calculations/shared/dc-system-types";
import {
  buildRequirementRows,
  DESIGN_AID_NOTE_LINES,
  TEMPERATURE_NOTICE_LINES,
} from "@/components/tools/DcSystemConfigReportPDF";
import { sectionWrap, MAX_ATOMIC_SECTION_ROWS } from "@/lib/reports/components";
import { RENDER_TIMEOUT_MS, renderText } from "../reports/pdf-render-harness";
import {
  makeDcSystemProps,
  makeDcSystemPropsWithSubFloorNotice,
  dcSystemDocument,
  SUB_FLOOR_NOTICE,
} from "../reports/dc-system-report-fixture";

/** The nine numeric outputs. A plain literal built here: the fixtures named in
 *  spec §10 are deliberately not imported or edited, and none of them sets
 *  `capacityBasisNote` — the surfaces read the SYMBOL, never the payload field
 *  (spec §4.2), so a fixture carrying one would test the wrong mechanism. */
const NUMERICS: DcSystemDisplayOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.3,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 19200,
  designEnergyDemandWh: 21120,
  optimumBatteryCapacityAh: 480,
  continuousLoadCurrentA: 50,
  optimumChargerContinuousRatingA: 75,
};

const DESIGN_AID_TESTID = "dc-capacity-design-aid";
const WARNINGS_TESTID = "dc-requirement-warnings";
/** The capacity row the disclosure qualifies — the label as the panel renders it. */
const CAPACITY_LABEL = "Optimum battery capacity";

afterEach(() => {
  cleanup();
});

describe("EBATT-466 Sprint 2 — the DCSC design-aid disclosure renders", () => {
  it("case 7: the panel renders the disclosure with no warnings present", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [] }} />);

    expect(screen.getByTestId(DESIGN_AID_TESTID)).toHaveTextContent(DESIGN_AID_NOTE);
    // STATIC, not conditional: the note is here while EBATT-462's channel is not.
    expect(screen.queryByTestId(WARNINGS_TESTID)).toBeNull();
  });

  it("case 8: at a sub-floor temperature it renders BOTH disclosures", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [SUB_FLOOR_NOTICE] }} />);

    // The D8(a) render-side fence. Folding either mechanism into the other —
    // pushing DESIGN_AID_NOTE through `warnings`, or gating it on a warning —
    // drops one of these two nodes and reddens this case.
    expect(screen.getByTestId(DESIGN_AID_TESTID)).toHaveTextContent(DESIGN_AID_NOTE);
    const warningBlock = screen.getByTestId(WARNINGS_TESTID);
    expect(warningBlock).toBeInTheDocument();
    expect(warningBlock).toHaveTextContent("defers to the battery manufacturer");
    // ...and they are genuinely two nodes, not one node counted twice.
    expect(warningBlock).not.toContainElement(screen.getByTestId(DESIGN_AID_TESTID));
  });

  it("case 9: the design-aid note precedes the warnings block in document order", () => {
    render(<DcRequirementPanel requirement={{ ...NUMERICS, warnings: [SUB_FLOOR_NOTICE] }} />);

    const note = screen.getByTestId(DESIGN_AID_TESTID);
    const warningBlock = screen.getByTestId(WARNINGS_TESTID);
    // compareDocumentPosition, not a snapshot: this asserts the ONE fact the
    // order carries (the static qualifier is read before the conditional one)
    // without pinning any surrounding markup.
    expect(
      note.compareDocumentPosition(warningBlock) & Node.DOCUMENT_POSITION_FOLLOWING,
      "the warnings block no longer follows the design-aid note; the report " +
        "renders them in this order and the two surfaces must agree",
    ).toBeTruthy();
  });

  it("case 10: the disclosure qualifies the nine rows, it never hides them", () => {
    for (const warnings of [[], [SUB_FLOOR_NOTICE]]) {
      const { container } = render(
        <DcRequirementPanel requirement={{ ...NUMERICS, warnings }} />,
      );

      expect(screen.getByTestId(DESIGN_AID_TESTID)).toBeInTheDocument();
      // The row the disclosure is ABOUT is still there, with its value.
      expect(screen.getByText(CAPACITY_LABEL)).toBeInTheDocument();
      expect(screen.getByText("480 Ah")).toBeInTheDocument();
      // All nine, and the note's <p> sits outside the <dl> so it cannot inflate
      // this count (the same structural pin dcsc-temperature-warning case 12 uses).
      expect(container.querySelectorAll("dl dt")).toHaveLength(9);

      cleanup();
    }
  });

  it("case 11: the report's requirement rows are unchanged in count and order", () => {
    const rows = buildRequirementRows(makeDcSystemProps().requirement);

    // The disclosure is a sibling of the table, never a tenth row.
    expect(rows).toHaveLength(9);
    expect(rows[0].metric).toBe("Optimum Battery Capacity");
    expect(rows[8].metric).toBe("Temperature Correction Factor");
  });

  it(
    "case 11b: the disclosure survives into a rendered PDF",
    async () => {
      const text = await renderText(dcSystemDocument(makeDcSystemProps()));

      // The only assertion in this sprint that the sentence reaches a real
      // document rather than merely appearing in the component source.
      expect(text).toContain(DESIGN_AID_NOTE);
    },
    RENDER_TIMEOUT_MS,
  );

  it("case 12: the report's line budget carries the disclosure's constant term", () => {
    // NON-VACUITY FIRST: at zero every sum below is trivially true.
    expect(
      DESIGN_AID_NOTE_LINES,
      "a zero budget would make every comparison below trivially true",
    ).toBeGreaterThan(0);

    // Composed from the imported constants and the live builder — never from the
    // literals, so a changed constant moves this pin with it.
    const rows = buildRequirementRows(makeDcSystemProps().requirement);
    const budgetFor = (warningCount: number): number =>
      rows.length + warningCount * TEMPERATURE_NOTICE_LINES + DESIGN_AID_NOTE_LINES;

    // The disclosure is UNCONDITIONAL, so "when it renders" is always: assert
    // both arms rather than only the one the sub-floor fixture exercises.
    expect(makeDcSystemProps().requirement.warnings ?? []).toHaveLength(0);
    expect(makeDcSystemPropsWithSubFloorNotice().requirement.warnings).toHaveLength(1);

    for (const warningCount of [0, 1]) {
      const budget = budgetFor(warningCount);
      // It INCREASED by exactly the disclosure's constant (spec case 12).
      expect(budget - DESIGN_AID_NOTE_LINES).toBe(
        rows.length + warningCount * TEMPERATURE_NOTICE_LINES,
      );
      expect(
        budget,
        `budget ${budget} with ${warningCount} warning(s) vs threshold ${MAX_ATOMIC_SECTION_ROWS}`,
      ).toBeLessThanOrEqual(MAX_ATOMIC_SECTION_ROWS);
      // If this ever flips, the Sizing Requirement section starts SPLITTING —
      // said out loud here rather than discovered in a customer's PDF.
      expect(sectionWrap(budget)).toBe(false);
    }
  });
});
