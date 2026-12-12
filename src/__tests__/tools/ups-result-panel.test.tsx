// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import {
  UpsResultPanel,
  factorSourceLabel,
} from "@/components/tools/UpsResultPanel";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";

const PROVISIONAL =
  "provisional: end-of-life power estimated from the beginning-of-life table and the end-of-life fraction";

const UPS_RESULT: UpsSizingResult = {
  methodVersion: "UPS-1",
  duty: { loadKw: 6, durationMinutes: 120, endVoltageV: 46 },
  modules: 4,
  tableEntry: {
    durationMinutes: 120,
    endVoltageV: 46,
    valueW: 2400,
    temperatureC: 25,
    lifeBasis: "BOL",
  },
  modulePowerAtEndOfLifeW: 1920,
  factors: {
    designMargin: { value: 1.1, source: "default" },
    endOfLifeFraction: { value: 0.8, source: "default" },
  },
  temperatureBasis: {
    designTemperatureC: 25,
    tableTemperatureC: 25,
    dischargeWindowMinC: -10,
    dischargeWindowMaxC: 55,
    windowCheck: "ok",
  },
  provisional: PROVISIONAL,
};

afterEach(cleanup);

describe("UpsResultPanel — printed basis (EBATT-950 Sprint 4)", () => {
  it("prints the stored row and the module power at end of life", () => {
    render(<UpsResultPanel result={UPS_RESULT} />);

    const panel = screen.getByTestId("ups-result-panel");
    expect(panel).toHaveTextContent("120 min to 46 V — 2400 W at 25 °C, BOL");
    expect(panel).toHaveTextContent("1920 W");
  });

  it("prints each factor with its source mark from the response", () => {
    render(<UpsResultPanel result={UPS_RESULT} />);
    const panel = screen.getByTestId("ups-result-panel");
    expect(panel).toHaveTextContent("1.1 (default)");
    expect(panel).toHaveTextContent("0.8 (default)");

    cleanup();

    const entered: UpsSizingResult = {
      ...UPS_RESULT,
      factors: {
        designMargin: { value: 1.15, source: "entered" },
        endOfLifeFraction: { value: 0.9, source: "entered" },
      },
    };
    render(<UpsResultPanel result={entered} />);
    const enteredPanel = screen.getByTestId("ups-result-panel");
    expect(enteredPanel).toHaveTextContent("1.15 (entered)");
    expect(enteredPanel).toHaveTextContent("0.9 (entered)");

    expect(factorSourceLabel({ value: 1.1, source: "default" })).toBe("default");
    expect(factorSourceLabel({ value: 1.15, source: "entered" })).toBe("entered");
  });

  it("states the discharge-window check from the response", () => {
    render(<UpsResultPanel result={UPS_RESULT} />);
    expect(screen.getByTestId("ups-result-panel")).toHaveTextContent(
      "checked against the stored bounds",
    );

    cleanup();

    const notChecked: UpsSizingResult = {
      ...UPS_RESULT,
      temperatureBasis: {
        ...UPS_RESULT.temperatureBasis,
        dischargeWindowMinC: null,
        dischargeWindowMaxC: null,
        windowCheck: "not-checked",
      },
    };
    render(<UpsResultPanel result={notChecked} />);
    expect(screen.getByTestId("ups-result-panel")).toHaveTextContent(
      "not checked — a discharge-temperature bound is not stored",
    );
  });

  it("prints the method version and the provisional sentence verbatim", () => {
    render(<UpsResultPanel result={UPS_RESULT} />);
    const panel = screen.getByTestId("ups-result-panel");
    expect(panel).toHaveTextContent("UPS-1");
    expect(panel).toHaveTextContent(PROVISIONAL);
  });
});
