/**
 * EBATT-913 Sprint 2 — the LFP Calculation Record branch and the design-package
 * compiler carry.
 *
 * The record renders the same section the paid PDF does on block presence
 * (operator amendment B3), and the compiler copies a stored `lithiumSizing`
 * block through its narrow mirror only when the block passes the structural
 * guard. Every render goes through the real `renderToBuffer` + `unpdf` read-back
 * with the engine's own block produced by `calculateIEEE485BatterySize`.
 */
// @vitest-environment node
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import {
  LFP_SCOPE_LINE,
  lithiumRecordTitle,
} from "@/components/tools/IEEE485LithiumReportSection";
import { GENERIC_ESTIMATE_RECORD_TITLE } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { calculationRecord, makeCertProps } from "./ieee485-record-fixture";

const LITHIUM_DESIGN_MARGIN = 1.1;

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

function certProps(result: IEEE485Result): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return {
    ...base,
    metadata: { ...base.metadata, generatedAt: "2026-01-01", reportId: "EBATT-913-TEST" },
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

function renderRecord(props: IEEE485ComplianceCertProps): Promise<string> {
  return renderText(calculationRecord(props) as React.ReactElement<DocumentProps>);
}

const loadCompiler = () => import("@/lib/design-package/compiler");

describe("EBATT-913 Calculation Record — the LFP branch", () => {
  it(
    "should render the LFP title, the section and none of the generic rows",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const block = result.lithiumSizing!;
      const text = await renderRecord(certProps(result));

      expect(text.replace(/-\s*/g, "")).toContain(
        lithiumRecordTitle(block.provisional).replace(/-\s*/g, ""),
      );
      expect(text).toContain("Calculation state:");
      expect(text).toContain("Method LFP-2");
      expect(text).toContain("Rated capacity: 330 Ah");
      expect(text).toContain("Sized by: the current limit");
      expect(text).toContain(LFP_SCOPE_LINE);
      expect(text).toContain("Design margin");
      expect(text).toContain("Duty cycle");
      // The engine's own row/factor values, not only the section headings
      // (Sprint 2 reviewer LOW). `buildLfpDutyRows` prints these from the block.
      expect(text).toContain("10.0 A"); // row-6 step 1 (1.152 kW at 115.2 V)
      expect(text).toContain("300.0 A"); // row-6 step 2 (34.56 kW at 115.2 V)
      expect(text).toContain("not entered (100.0 % applied)"); // cold factor, default, 25 °C
      for (const banned of [
        "Effective Efficiency",
        "Temperature Correction Factor",
        "Peak-to-Average Current Ratio",
        "Peukert",
        "IEEE 485",
      ]) {
        expect(text, `the LFP record printed "${banned}"`).not.toContain(banned);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should carry the provisional stamp in the record title for a cold result",
    async () => {
      const result = sizeLithium(ROW2, 115.2, 36, 5);
      const block = result.lithiumSizing!;
      expect(block.provisional).toBe(
        "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      );
      const text = await renderRecord(certProps(result));
      expect(text.replace(/-\s*/g, "")).toContain(
        lithiumRecordTitle(block.provisional).replace(/-\s*/g, ""),
      );
      expect(text).toContain(
        "provisional: no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      );
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("EBATT-913 design-package compiler — the stored LFP block", () => {
  const stored = (result: IEEE485Result): Record<string, unknown> =>
    JSON.parse(JSON.stringify(result)) as Record<string, unknown>;

  it("should pass a valid stored block through unchanged", async () => {
    const result = sizeLithium(ROW6, 115.2, 36);
    const { buildComplianceCertProps } = await loadCompiler();
    const built = buildComplianceCertProps(stored(result), null);
    expect(built.ieee485Result.lithiumSizing).toEqual(result.lithiumSizing);
  });

  it("should drop an absent block, a methodVersion-only block, an incomplete factor set and a non-finite step", async () => {
    const result = sizeLithium(ROW6, 115.2, 36);
    const { buildComplianceCertProps } = await loadCompiler();
    const base = stored(result);

    const absent = { ...base };
    delete absent.lithiumSizing;
    expect(buildComplianceCertProps(absent, null).ieee485Result.lithiumSizing).toBeUndefined();

    expect(
      buildComplianceCertProps({ ...base, lithiumSizing: { methodVersion: "LFP-1" } }, null)
        .ieee485Result.lithiumSizing,
    ).toBeUndefined();

    const incompleteFactors = stored(result);
    const factors = (incompleteFactors.lithiumSizing as { factors: Record<string, unknown> }).factors;
    delete factors.designMargin;
    expect(
      buildComplianceCertProps(incompleteFactors, null).ieee485Result.lithiumSizing,
    ).toBeUndefined();

    const nonFiniteStep = stored(result);
    (nonFiniteStep.lithiumSizing as { steps: Array<{ amperes: number }> }).steps[0].amperes =
      Number.NaN;
    expect(
      buildComplianceCertProps(nonFiniteStep, null).ieee485Result.lithiumSizing,
    ).toBeUndefined();
  });

  it(
    "should take the generic record path whenever the block is dropped",
    async () => {
      const result = sizeLithium(ROW6, 115.2, 36);
      const { buildComplianceCertProps } = await loadCompiler();

      /** Render the record exactly as the design package hands it over. */
      const renderDropped = async (input: Record<string, unknown>): Promise<string> => {
        const built = buildComplianceCertProps(input, { chemistry: "lithium" });
        const props: IEEE485ComplianceCertProps = {
          ...makeCertProps(),
          batterySpecs: built.batterySpecs,
          calculations: built.calculations as IEEE485ComplianceCertProps["calculations"],
          // The compiler's narrow mirror is what the design package actually hands
          // the record; absent optional fields are its documented stored-record shape.
          ieee485Result: built.ieee485Result as unknown as IEEE485ComplianceCertProps["ieee485Result"],
        };
        return renderRecord(props);
      };

      // Each of the four structural drops takes the generic path, not only the
      // absent-block case (Sprint 2 reviewer LOW).
      const absent = stored(result);
      delete absent.lithiumSizing;

      const incompleteFactors = stored(result);
      delete (incompleteFactors.lithiumSizing as { factors: Record<string, unknown> }).factors
        .designMargin;

      const nonFiniteStep = stored(result);
      (nonFiniteStep.lithiumSizing as { steps: Array<{ amperes: number }> }).steps[0].amperes =
        Number.NaN;

      const dropped: Array<[string, Record<string, unknown>]> = [
        ["absent", absent],
        ["methodVersion-only", { ...stored(result), lithiumSizing: { methodVersion: "LFP-1" } }],
        ["incomplete factors", incompleteFactors],
        ["non-finite step", nonFiniteStep],
      ];
      for (const [label, input] of dropped) {
        const text = await renderDropped(input);
        expect(text, `the ${label} block did not fall back to the generic record`).toContain(
          GENERIC_ESTIMATE_RECORD_TITLE,
        );
        expect(text, `the ${label} block still rendered the LFP record`).not.toContain(
          "Method LFP-1",
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );
});
