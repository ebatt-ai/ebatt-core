// @vitest-environment jsdom
/**
 * EBATT-945 Sprint 4 — the recharge block on the AI result card (SPEC §4.7,
 * §5 S4 case 9).
 *
 * The card prints the engine's messages and the charge-temperature sentence
 * verbatim, and renders no block (and no `undefined`/`null` text) for a result
 * saved before the feature.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LithiumResultCard } from "../lithium-result-card";
import type { LithiumResultCardData } from "../lithium-result-card";
import {
  LFP_METHOD_VERSION,
  type LithiumRechargeResult,
} from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const MESSAGES = [
  "Charger current 31.2 A = continuous load 10.4 A + recharge current 20.8 A at 4 h; within the entered charge current limit 300.0 A (100.0 A per module x 3 installed modules).",
  "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
];

const RECHARGE: LithiumRechargeResult = {
  ahToRestore: 83.2,
  continuousLoadA: 10.4,
  rechargeTimeHours: 4,
  requiredRechargeCurrentA: 20.8,
  chargeCurrentLimitPerModuleA: 100,
  chargeCurrentLimitTotalA: 300,
  chargerCurrentA: 31.2,
  status: "sized",
  messages: MESSAGES,
  chargeTemperature: {
    minC: 0,
    maxC: 45,
    status: "allowed",
    message:
      "Charging is allowed at the design temperature 25 °C, inside the entered charge window 0-45 °C.",
  },
  chargeEfficiencyFactor: 1,
  chargeEfficiencyFactorEntered: false,
};

const base: LithiumResultCardData = {
  requiredCapacityAh: 121,
  lithiumSizing: { methodVersion: LFP_METHOD_VERSION },
};

describe("EBATT-945 — LithiumResultCard recharge block", () => {
  it("renders every message and the charge-temperature sentence", () => {
    render(
      <LithiumResultCard
        data={{
          ...base,
          lithiumSizing: { methodVersion: LFP_METHOD_VERSION, recharge: RECHARGE },
        }}
      />,
    );

    const block = screen.getByTestId("lfp-recharge");
    for (const message of MESSAGES) {
      expect(block).toHaveTextContent(message);
    }
    expect(block).toHaveTextContent(
      "Charging is allowed at the design temperature 25 °C, inside the entered charge window 0-45 °C.",
    );
  });

  it("renders no block and no undefined/null text for a result without recharge", () => {
    const { container } = render(<LithiumResultCard data={base} />);
    expect(screen.queryByTestId("lfp-recharge")).toBeNull();
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });
});
