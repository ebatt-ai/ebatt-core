/**
 * EBATT-977 Sprint 4 — the Current map section in the paid Battery Report and the
 * Calculation Record (SPEC §4.7, §5 S4 cases 1–4).
 *
 * Sized through the real engine on the §8.A duty cycle (10 A × 9 h then 60 A ×
 * 10 min at 48 V, 15 cells, 0 °C, margin 1.10), so the assertions read the
 * block's own rows and sentences. The map is handed over through a typed
 * `LithiumSizingQuery & { currentMap }` variable: the engine's 11th parameter is
 * typed `LithiumSizingQuery`, which has no `currentMap` key, so a fresh literal
 * fails excess-property checking (plan §36, R3).
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { buildCurrentMapRows } from "@/components/tools/IEEE485LithiumCurrentMapSection";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import type { IEEE485PDFReportProps } from "@/generated/types";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import type { LithiumCurrentMapInput } from "@/lib/calculations/shared/ieee485-lithium-result";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";
import { calculationRecord, makeCertProps } from "./ieee485-record-fixture";

const DESIGN_MARGIN = 1.1;

/** The §8.A duty cycle: 0.48 kW / 10 A for 9 h, then 2.88 kW / 60 A for 10 min. */
const LOADS: LoadStep[] = [
  {
    id: 1,
    type: "dc",
    power: 0.48,
    current: 10,
    startTime: 0,
    endTime: 540,
    duration: 540,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "RA-977 base",
  },
  {
    id: 2,
    type: "dc",
    power: 2.88,
    current: 60,
    startTime: 540,
    endTime: 550,
    duration: 10,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "RA-977 peak",
  },
];

const FULL_MAP: LithiumCurrentMapInput = {
  cells: [
    { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 30, short_time_a: null, short_time_seconds: null },
    { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  ],
  moduleAh: 100,
};

const PARTIAL_MAP: LithiumCurrentMapInput = {
  cells: [FULL_MAP.cells[1]],
  moduleAh: 100,
};

const FULL_QUERY: LithiumSizingQuery & { currentMap: LithiumCurrentMapInput } = {
  cellsInSeries: 15,
  currentMap: FULL_MAP,
};

const PARTIAL_QUERY: LithiumSizingQuery & { currentMap: LithiumCurrentMapInput } = {
  cellsInSeries: 15,
  currentMap: PARTIAL_MAP,
};

function sizeLithium(query: LithiumSizingQuery): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    LOADS,
    "lithium",
    0,
    DESIGN_MARGIN,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    query,
  );
  if (!result) throw new Error("engine returned null for lithium @ 48 V");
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

function recordProps(result: IEEE485Result): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return {
    ...base,
    metadata: { ...base.metadata, generatedAt: "2026-01-01", reportId: "EBATT-977-TEST" },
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

function render(props: IEEE485PDFReportProps): Promise<string> {
  return renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );
}

function renderRecord(props: IEEE485ComplianceCertProps): Promise<string> {
  return renderText(calculationRecord(props) as React.ReactElement<DocumentProps>);
}

/** Match a phrase with any whitespace between its words (renderer spacing). */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word).map(escape).join("(?:-\\s*)?"));
  return new RegExp(words.join("\\s*"));
}

const RAISED_SENTENCE = "The current map raised the battery to 300.0 Ah";

describe("EBATT-977 paid PDF — the Current map section", () => {
  it(
    "should render the section heading and the engine's raised sentence",
    async () => {
      const result = sizeLithium(FULL_QUERY);
      const block = result.lithiumSizing!.currentMap!;
      expect(block.status).toBe("applied");

      const text = await render(lfpProps(result));
      expect(text).toContain("Current map");
      for (const message of block.messages) {
        expect(tolerant(message).test(text), `missing message: ${message}`).toBe(true);
      }
      expect(tolerant(RAISED_SENTENCE).test(text)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should project the governing step and an uncovered partial step into table rows",
    async () => {
      const full = sizeLithium(FULL_QUERY);
      const rows = buildCurrentMapRows(full.lithiumSizing!.currentMap!);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        step: "2",
        row: "20 %",
        limit: "30.0",
        basis: "continuous",
        modules: "20.0",
      });

      const partial = sizeLithium(PARTIAL_QUERY);
      const partialRows = buildCurrentMapRows(partial.lithiumSizing!.currentMap!);
      expect(partial.lithiumSizing!.currentMap!.status).toBe("partial");
      expect(partialRows[1]).toMatchObject({
        step: "2",
        row: "none",
        limit: "not checked",
        basis: "not checked",
        modules: "not checked",
      });
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render no Current map for a result sized without a stored map, keeping the result lines",
    async () => {
      const result = sizeLithium({ cellsInSeries: 15 });
      expect(result.lithiumSizing!.currentMap).toBeUndefined();

      const text = await render(lfpProps(result));
      expect(text).not.toContain("Current map");
      expect(text).toContain("Method LFP-2");
      expect(text).toContain("Duty cycle");
      expect(text).toContain("Rated capacity: 145 Ah");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render the Current map section in the Calculation Record",
    async () => {
      const result = sizeLithium(FULL_QUERY);
      const text = await renderRecord(recordProps(result));
      expect(text).toContain("Current map");
      expect(tolerant(RAISED_SENTENCE).test(text)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );
});
