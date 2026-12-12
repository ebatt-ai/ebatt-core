/**
 * EBATT-930 Sprint 2 — the accuracy notice and the sentence-form recovery
 * disclosure in the paid Battery Report.
 *
 * Renders the real `BatteryReport` through a real `renderToBuffer` + `unpdf`
 * read-back, with the engine's own `lithiumSizing` block produced by the real
 * `calculateIEEE485BatterySize` for the #3076 owner case (121 Ah). Nothing here
 * hand-builds a sizing figure: the assertions read what the rendered document
 * carries, so a missing import or a section outside the render tree fails.
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { buildLfpFactorRows } from "@/components/tools/IEEE485LithiumReportSection";
import { LFP1_ACCURACY_NOTICE, lfpAccuracyNotice } from "@/lib/calculations/shared/constants-public";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";

const LITHIUM_DESIGN_MARGIN = 1.1;

const RECOVERY_SENTENCE = "no source: the selected tier's own duration is used";
const PROCUREMENT_SENTENCE =
  "Have results independently verified before relying on them for procurement.";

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
  const base = makeIEEE485Props({ loadCount: 1, periodCount: 1 });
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

const render = (props: IEEE485PDFReportProps): Promise<string> =>
  renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );

/** Collapse a phrase's whitespace the same way `normalizePdfText` collapses the PDF text. */
const collapse = (value: string): string => value.replace(/\s+/g, " ").trim();

describe("EBATT-930 paid PDF — the LFP-2 accuracy notice and recovery sentence", () => {
  /** The #3076 case: one 0.4992 kW DC load over 0–480 min at 48 V, 15 cells. */
  const case3076 = (): IEEE485Result => sizeLithium([dcLoad(1, 0.4992, 0, 480)], 48, 15);

  it(
    "should render the notice heading, body and verification sentence for the 121 Ah case",
    async () => {
      const result = case3076();
      expect(result.lithiumSizing?.headlineAh).toBe(121);

      const text = await render(lfpProps(result));
      expect(text).toContain("Method LFP-2");
      expect(text).toContain(lfpAccuracyNotice("LFP-2").heading);
      expect(text).toContain(collapse(LFP1_ACCURACY_NOTICE.body));
      expect(text).toContain(PROCUREMENT_SENTENCE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should print the sentence-form recovery disclosure and no (NO SOURCE) marker",
    async () => {
      const text = await render(lfpProps(case3076()));
      expect(text).toContain(RECOVERY_SENTENCE);
      expect(text).not.toContain("(NO SOURCE)");
      expect(text).not.toContain("NO SOURCE");
    },
    RENDER_TIMEOUT_MS,
  );

  it("should name the recovery row in the sentence form when the engine has no source", () => {
    const block = case3076().lithiumSizing;
    if (!block) throw new Error("the engine result carries no lithiumSizing block");
    const row = buildLfpFactorRows(block).find((entry) => entry.factor === "Recovery time");
    expect(row).toEqual({ factor: "Recovery time", value: RECOVERY_SENTENCE, source: "default" });
  });

  it("should print an entered recovery time in seconds", () => {
    const block = sizeLithium([dcLoad(1, 0.4992, 0, 480)], 48, 15, 25, {
      recoverySeconds: 600,
    }).lithiumSizing;
    if (!block) throw new Error("the engine result carries no lithiumSizing block");
    const row = buildLfpFactorRows(block).find((entry) => entry.factor === "Recovery time");
    expect(row?.value).toBe("600 s");
  });
});
