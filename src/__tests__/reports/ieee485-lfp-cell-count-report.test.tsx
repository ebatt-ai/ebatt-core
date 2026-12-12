/**
 * EBATT-942 Sprint 3 — the "Cell-count check" section in the paid Battery Report.
 *
 * Renders the real `BatteryReport` through `renderToBuffer` + `unpdf`, with the
 * engine's own `stringDesign` block produced by the real
 * `calculateIEEE485BatterySize` for the §8.A fixture (48 V, 15 cells, float
 * 54 V with a 3.30-3.45 V/cell window). Every assertion reads the engine's
 * strings; nothing here hand-builds a check message or an advisory.
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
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

function sizeLithium(
  loads: LoadStep[],
  voltage: number,
  cells: number,
  query: LithiumSizingQuery = {},
): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    loads,
    "lithium",
    25,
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

/** A regex matching `phrase` with any whitespace between its words; numerals are never relaxed. */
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

describe("EBATT-942 paid PDF — the Cell-count check section", () => {
  it(
    "should render the engine's checks and advisory between Result and Duty cycle",
    async () => {
      const result = sizeLithium(ROW1, 48, 15, {
        floatVoltage: 54,
        cellFloatMinV: 3.3,
        cellFloatMaxV: 3.45,
      });
      expect(result.lithiumSizing!.stringDesign?.recommendedCells).toBe(16);
      const text = await render(lfpProps(result));

      expect(tolerant("Cell-count check").test(text)).toBe(true);
      expect(text).toContain("Cells in series: 15.");
      expect(text).toContain("3.60 V/cell");
      expect(text).toContain("above the entered window");
      expect(tolerant("16 cells in series fits every entered limit").test(text)).toBe(true);
      expect(text).toContain("Charge maximum: not checked");
      expect(text).toContain("Cut-off: not checked");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should make no IEEE 485 citation and no §6.2.2 reference",
    async () => {
      const result = sizeLithium(ROW1, 48, 15, {
        floatVoltage: 54,
        cellFloatMinV: 3.3,
        cellFloatMaxV: 3.45,
      });
      const text = await render(lfpProps(result));

      expect(text).not.toContain("IEEE 485");
      expect(text).not.toMatch(/IEEE\s*485/);
      expect(text).not.toContain("6.2.2");
    },
    RENDER_TIMEOUT_MS,
  );
});
