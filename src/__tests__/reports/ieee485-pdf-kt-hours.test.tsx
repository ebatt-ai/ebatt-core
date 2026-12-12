// @vitest-environment node
/**
 * EBATT-788 (OD-2): the paid PDF's Duty Cycle Worksheet prints K_t in hours
 * under "Kt (h)", so ΔI × Kt (h) reads as the printed section term.
 *
 * Rendered from a REAL engine result (the fact-8 profile), not `markerPeriods`:
 * a fixture whose terms are not ΔI × t / Kt would certify a row production
 * never prints (EBATT-456 M1). The product rule itself is asserted in
 * `src/__tests__/calculations/kt-hours.test.ts`.
 */
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { LoadStep } from "@/lib/calculations/shared/types";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { buildSizingResultsRows } from "@/components/tools/IEEE485ComplianceCert";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import { makeIEEE485Props } from "./ieee485-pdf-report-fixture";
import { calculationRecord, makeCertProps } from "./ieee485-record-fixture";

const SYSTEM_VOLTAGE = 125;

/** `power` is in kW; `current` is display-only (the engine recomputes it). */
function dcLoad(id: number, power: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power,
    current: (power * 1000) / SYSTEM_VOLTAGE,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `EBATT-788 step ${id}`,
  };
}

describe("EBATT-788 — the paid PDF's worksheet prints Kt (h)", () => {
  it(
    "should print ΔI, t, Kt (h) and the term for both fact-8 periods, not the 3-dp fraction",
    async () => {
      const loads = [dcLoad(1, 1.25, 0, 480), dcLoad(2, 3.75, 480, 481)];
      const result = calculateIEEE485BatterySize(loads, "vrla", 25, 1.15, SYSTEM_VOLTAGE);
      expect(result).not.toBeNull();
      const element = React.createElement(BatteryReport, {
        ...makeIEEE485Props({ loadCount: 2 }),
        ieee485Result: result,
      }) as React.ReactElement<DocumentProps>;

      const text = await renderText(element);

      expect(text).toContain("Kt (h)");
      expect(text).toContain("+10.0 481 8.01667 80.17");
      expect(text).toContain("+20.0 1 0.12475 2.50");
      expect(text).not.toContain("481 1.000");
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-788: the Calculation Record's Sizing Results row, from the same fact-8
 * engine result. These cases exist because every fixture that reaches this cell
 * carries `periods: []` (EBATT-456 M1): only a real engine result, direct and
 * through the compiler's stored-record JSON round-trip, has the period times
 * production prints from.
 */
describe("EBATT-793 — the Calculation Record prints Kt (h) of the largest term", () => {
  const factEight = () =>
    calculateIEEE485BatterySize(
      [dcLoad(1, 1.25, 0, 480), dcLoad(2, 3.75, 480, 481)],
      "vrla",
      25,
      1.15,
      SYSTEM_VOLTAGE,
    );
  const EXPECTED_ROW = { parameter: "Kt (h) of the largest term", value: "8.01667 (period 1)" };

  it("should print period 1's Kt (h) from the real engine result", () => {
    const result = factEight();
    expect(result).not.toBeNull();

    expect(buildSizingResultsRows(makeCertProps().batterySpecs, result!)[4]).toEqual(EXPECTED_ROW);
  });

  it("should print the same row from a stored record rebuilt by the compiler", async () => {
    const stored = JSON.parse(JSON.stringify(factEight())) as Record<string, unknown>;
    const { buildComplianceCertProps } = await import("@/lib/design-package/compiler");
    const props = buildComplianceCertProps(stored, null);

    expect(props.ieee485Result.periods).toHaveLength(2);
    const rows = buildSizingResultsRows(
      props.batterySpecs,
      props.ieee485Result as Parameters<typeof buildSizingResultsRows>[1],
    );
    expect(rows[4]).toEqual(EXPECTED_ROW);
  });

  it(
    "should render Kt (h) of the largest term 8.01667 (period 1) in the Calculation Record",
    async () => {
      const result = factEight();
      expect(result).not.toBeNull();

      const text = await renderText(calculationRecord({ ...makeCertProps(), ieee485Result: result! }));

      expect(text).toContain("Kt (h) of the largest term");
      expect(text).toContain("8.01667 (period 1)");
    },
    RENDER_TIMEOUT_MS,
  );
});
