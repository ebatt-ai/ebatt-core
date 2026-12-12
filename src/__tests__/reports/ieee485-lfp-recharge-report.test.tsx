/**
 * EBATT-945 Sprint 4 — the Recharge section in the paid Battery Report and the
 * Calculation Record (SPEC §4.7, §5 S4 case 8).
 *
 * Sized through the real engine on the #3076 case (0.4992 kW over 0–480 min at
 * 48 V, 15 cells), so the assertions read the block's own sentences. The
 * not-entered factor sentence legitimately contains "efficiency", so this suite
 * does NOT reuse the other report suite's BANNED helper.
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

const DESIGN_MARGIN = 1.1;

/** The #3076 case: one 0.4992 kW DC load over 0–480 min at 48 V, 15 cells. */
function dcLoad(): LoadStep {
  return {
    id: 1,
    type: "dc",
    power: 0.4992,
    current: 0,
    startTime: 0,
    endTime: 480,
    duration: 480,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: "Load 1",
  };
}

function sizeLithium(
  temperature: number,
  query: LithiumSizingQuery,
): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    [dcLoad()],
    "lithium",
    temperature,
    DESIGN_MARGIN,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    undefined,
    { cellsInSeries: 15, ...query },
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

/** Match a phrase with any whitespace between its words (renderer spacing). */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((word) => Array.from(word).map(escape).join("(?:-\\s*)?"));
  return new RegExp(words.join("\\s*"));
}

function render(props: IEEE485PDFReportProps): Promise<string> {
  return renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );
}

describe("EBATT-945 paid PDF — the Recharge section", () => {
  it(
    "should render the sized charger sentence and the not-entered factor sentence",
    async () => {
      const result = sizeLithium(25, { rechargeTimeHours: 4, chargeCurrentLimitA: 100 });
      const recharge = result.lithiumSizing!.recharge!;
      expect(recharge.status).toBe("sized");
      expect(recharge.chargerCurrentA).toBeCloseTo(31.2, 10);

      const text = await render(lfpProps(result));
      expect(text).toContain("Recharge");
      for (const message of recharge.messages) {
        expect(tolerant(message).test(text), `missing message: ${message}`).toBe(true);
      }
      expect(text).not.toMatch(/IEEE\s*485/);
      expect(text).not.toContain("C/10");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render the blocked charge-temperature sentence for the −5 °C / 0–45 °C case",
    async () => {
      const result = sizeLithium(-5, {
        chargeTemperatureMinC: 0,
        chargeTemperatureMaxC: 45,
      });
      const recharge = result.lithiumSizing!.recharge!;
      expect(recharge.chargeTemperature?.status).toBe("blocked");

      const text = await render(lfpProps(result));
      expect(
        tolerant(
          "Charging is blocked at the design temperature -5 °C: it is below the entered minimum charge temperature 0 °C.",
        ).test(text),
      ).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "should render no Recharge section for a stored block without recharge, keeping the result lines",
    async () => {
      const sized = sizeLithium(25, { rechargeTimeHours: 4, chargeCurrentLimitA: 100 });
      const stored = {
        ...sized,
        lithiumSizing: { ...sized.lithiumSizing! },
      };
      delete (stored.lithiumSizing as { recharge?: unknown }).recharge;

      const text = await render(lfpProps(stored));
      expect(text).not.toContain("Recharge");
      expect(text).not.toContain("Charger current");
      expect(text).toContain("Rated capacity:");
    },
    RENDER_TIMEOUT_MS,
  );
});
