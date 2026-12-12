/**
 * EBATT-913 Sprint 1 — the LFP section in the paid Battery Report.
 *
 * Renders the real `BatteryReport` through a real `renderToBuffer` + `unpdf`
 * read-back, with the engine's own `lithiumSizing` block produced by the real
 * `calculateIEEE485BatterySize` at margin 1.10. Nothing here hand-builds a
 * sizing figure: the assertions read the strings the block carries.
 *
 * The B2 case uses row 2 with `lowChargeContinuousC: 1` for the non-governing
 * branch (row 6 never crosses the low-charge threshold) and row 2 with `0.3`
 * for the governing branch.
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import {
  LFP_REPORT_TITLE,
  lfpLowChargeLine,
} from "@/components/tools/IEEE485LithiumReportSection";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";

const LITHIUM_DESIGN_MARGIN = 1.1;

/** One DC load. `power` is KILOWATTS (the engine multiplies by 1000). */
function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}`,
  };
}

const ROW1: LoadStep[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const ROW2: LoadStep[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];
const ROW6: LoadStep[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

function sizeLithium(
  loads: LoadStep[],
  voltage: number,
  cells: number,
  temperature = 25,
  query: LithiumSizingQuery = {},
): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    loads,
    "lithium",
    temperature,
    LITHIUM_DESIGN_MARGIN,
    voltage,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    { ...query, cellsInSeries: cells },
  );
  if (!result) throw new Error(`engine returned null for lithium @ ${voltage} V`);
  return result;
}

function lfpProps(result: IEEE485Result): IEEE485PDFReportProps {
  const base = makeIEEE485Props({ loadCount: 2, periodCount: 2 });
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return {
    ...base,
    savedAt: "2026-01-01",
    batterySpecs: {
      ...base.batterySpecs,
      type: "lithium",
      typeName: "Lithium-Ion",
      capacity: result.requiredCellCapacity,
      voltage: result.lithiumSizing.systemVoltage,
    },
    ieee485Result: result,
  };
}

/** `BatteryReport` calls no hooks, so its `<Document>` props can be read directly. */
const titleOf = (props: IEEE485PDFReportProps): unknown =>
  (BatteryReport(props) as React.ReactElement<DocumentProps>).props.title;

const BANNED = /Peukert|Efficiency|Max DoD|IEEE\s*485|Lithium-Ion|electrolyte/i;

/**
 * A regex matching `phrase` with any whitespace (or none) between its words and
 * an optional renderer hyphen-break inside each word; the numerals are never
 * relaxed (Sprint 1 fallback F3).
 */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).map(escape).join("(?:-\\s*)?"));
  return new RegExp(words.join("\\s*"));
}

function render(props: IEEE485PDFReportProps): Promise<string> {
  return renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );
}

describe("EBATT-913 paid PDF — the LFP section replaces the generic body", () => {
  it(
    "should render the row-6 current-governed result from the engine block",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const text = await render(lfpProps(result));

      expect(tolerant(LFP_REPORT_TITLE).test(text)).toBe(true);
      expect(text).toContain("Method LFP-2");
      expect(text).toContain("Rated capacity: 330 Ah");
      expect(tolerant("300.0 A x 1.10 / 1 C = 330.0 Ah").test(text)).toBe(true);
      expect(text).toContain("Sized by: the current limit");
      expect(text).toContain("Racks required: 4; installed: 5");
      expect(text).toContain("Governing check: current.");
      expect(text).toContain("Lithium iron phosphate (LFP)");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render the row-1 ampere-hour working line and the 483 Ah headline",
    async () => {
      const result = sizeLithium(ROW1, 48, 15);
      const text = await render(lfpProps(result));

      expect(
        tolerant("333.4 x 1.10 / (0.95 x 1.00 x 0.80) = 482.5 Ah").test(text),
      ).toBe(true);
      expect(text).toContain("Rated capacity: 483 Ah");
      expect(text).toContain("Governing check: ampere-hours.");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should title the document with the LFP title, its draft suffix and the provisional stamp",
    async () => {
      const row6 = sizeLithium(ROW6, 115.2, 36);
      const row6Title = `${LFP_REPORT_TITLE} (provisional: continuous current rating not entered; 1 C assumed)`;
      expect(titleOf(lfpProps(row6))).toBe(row6Title);
      expect(titleOf({ ...lfpProps(row6), tier: "draft" })).toBe(
        `${row6Title} - Draft Evaluation`,
      );

      const cold = sizeLithium(ROW2, 115.2, 36, 5);
      expect(cold.lithiumSizing!.provisional).toBe(
        "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      );
      const provisionalTitle = `${LFP_REPORT_TITLE} (provisional: no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed)`;
      expect(titleOf(lfpProps(cold))).toBe(provisionalTitle);

      const text = await render(lfpProps(cold));
      expect(tolerant(provisionalTitle).test(text)).toBe(true);
      expect(text).toContain(
        "Rated capacity: 235 Ah (provisional: no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed)",
      );
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print no generic-lithium figure, no IEEE attribution and no accuracy notice",
    async () => {
      for (const result of [sizeLithium(ROW6, 115.2, 36), sizeLithium(ROW1, 48, 15)]) {
        const text = await render(lfpProps(result));
        expect(text).toContain("Lithium iron phosphate (LFP)");
        expect(text, `banned token found in ${result.requiredCellCapacity} Ah render`).not.toMatch(
          BANNED,
        );
        expect(text).not.toContain(IEEE485_ACCURACY_NOTICE.heading);
        expect(text).not.toContain(IEEE485_ACCURACY_NOTICE.body);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the low-charge line unchanged when it governs (row 2, 0.3 C)",
    async () => {
      const result = sizeLithium(ROW2, 115.2, 36, 25, { lowChargeContinuousC: 0.3 });
      const block = result.lithiumSizing!;
      expect(block.governedBy).toBe("low-charge");
      expect(block.working.lowCharge).not.toBeNull();
      expect(lfpLowChargeLine(block)).toBe(block.working.lowCharge);
      expect(block.working.lowCharge!.endsWith("; the smaller 289.3 Ah applies")).toBe(true);

      const text = await render(lfpProps(result));
      expect(tolerant(`Low charge: ${block.working.lowCharge}`).test(text)).toBe(true);
      expect(tolerant("Sized by: the low-charge limit").test(text)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should rewrite the low-charge line when it does not govern (row 2, 1 C)",
    async () => {
      const result = sizeLithium(ROW2, 115.2, 36, 25, { lowChargeContinuousC: 1 });
      const block = result.lithiumSizing!;
      expect(block.governedBy).toBe("ampere-hours");
      expect(block.working.lowCharge).not.toBeNull();

      const line = lfpLowChargeLine(block);
      expect(line).not.toBeNull();
      expect(
        line!.endsWith(
          "; the smaller 132.0 Ah is below the 234.5 Ah sized, so it does not govern",
        ),
      ).toBe(true);

      const text = await render(lfpProps(result));
      expect(
        tolerant("the smaller 132.0 Ah is below the 234.5 Ah sized, so it does not govern").test(
          text,
        ),
      ).toBe(true);
      expect(text).not.toContain("; the smaller 132.0 Ah applies");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should mark every factor with its value and default/entered source",
    async () => {
      const row6 = sizeLithium(ROW6, 115.2, 36);
      const block6 = row6.lithiumSizing!;
      const percent = (value: number): string => `${(value * 100).toFixed(1)} %`;
      const text6 = await render(lfpProps(row6));
      expect(text6).toContain("Factors and ratings");
      expect(text6).toContain(
        `Design margin ${percent(block6.factors.designMargin.value)} ${block6.factors.designMargin.source}`,
      );
      expect(text6).toContain(
        `End of life ${percent(block6.factors.endOfLifeFraction.value)} ${block6.factors.endOfLifeFraction.source}`,
      );
      expect(text6).toContain(
        `Continuous rating ${block6.factors.continuousC.value} C ${block6.factors.continuousC.source}`,
      );
      expect(["default", "entered"]).toContain(block6.factors.designMargin.source);

      const cold = sizeLithium(ROW2, 115.2, 36, 5);
      const coldBlock = cold.lithiumSizing!;
      expect(coldBlock.factors.coldCapacityFraction.source).toBe("default");
      const coldText = await render(lfpProps(cold));
      expect(coldText).toContain(
        `Cold capacity not entered (${percent(coldBlock.ampereHours.coldFraction)} applied) ${coldBlock.factors.coldCapacityFraction.source}`,
      );

      const entered = sizeLithium(ROW2, 115.2, 36, 5, { coldCapacityFraction: 0.7 });
      expect(entered.lithiumSizing!.provisional).toBe(
        "current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      );
      const enteredText = await render(lfpProps(entered));
      expect(enteredText).toContain("Cold capacity 70.0 % entered");
      expect(enteredText).not.toContain("provisional: no cold derate applied");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render one duty-cycle row per engine step, with the row-2 final 13.6 %",
    async () => {
      const row6 = sizeLithium(ROW6, 115.2, 36);
      const block6 = row6.lithiumSizing!;
      const text6 = await render(lfpProps(row6));
      expect(text6).toContain("Duty cycle");
      for (const [index, step] of block6.steps.entries()) {
        expect(text6, `step ${index + 1} row`).toContain(
          `${index + 1} ${step.startTime}-${step.endTime} min ${step.amperes.toFixed(1)} A ${step.durationMinutes} min ${step.ahRemoved.toFixed(1)} ${(step.stateOfCharge * 100).toFixed(1)} %`,
        );
      }

      const row2 = sizeLithium(ROW2, 115.2, 36);
      const block2 = row2.lithiumSizing!;
      expect(block2.steps[block2.steps.length - 1].stateOfCharge).toBeCloseTo(0.136, 3);
      const text2 = await render(lfpProps(row2));
      expect(text2).toContain("13.6 %");
    },
    RENDER_TIMEOUT_MS,
  );
});
