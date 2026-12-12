// @vitest-environment jsdom
/**
 * EBATT-962 Sprint 2 — the assistant's IEEE 485 result card states the duty
 * cycle the tool modelled (SPEC §4.4, plan S2.4 Phase 1 / S2.5).
 *
 * Acceptance:
 *  1. Three T1 steps render three `duty-cycle-step` rows with 0–1, 1–479 and
 *     479–480 min and currents 73.2, 23.2, 123.2 A.
 *  2. Two `momentaryEvents` render two `duty-cycle-event` lines with label,
 *     amps and minute.
 *  3. A result carrying neither field renders no `duty-cycle-section` (this is
 *     what keeps every other card and the VRLA golden unchanged).
 *  4. `loadSource: 'profile'` says the saved profile was used; `'scalar'` or
 *     absent says the values were given.
 *  5. A CalculationCard with warnings renders no "IEEE 485 COMPLIANT" pill; an
 *     empty warnings array does render it (control).
 *  6. A `needsInput` result is routed to the needs-input card, not the
 *     calculation card.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { CalculationCard } from "../calculation-cards";
import type { CalcResult } from "../calculation-cards";
import { DutyCycleSection, type DutyCycleCardData } from "../duty-cycle-section";
import { getToolCard } from "../../ToolResultCard";

afterEach(cleanup);

const T1_STEPS: DutyCycleCardData["dutyCycle"] = [
  { description: "Continuous load (full autonomy)", startTime: 0, endTime: 1, currentA: 73.2 },
  { description: "1-479min", startTime: 1, endTime: 479, currentA: 23.2 },
  { description: "Momentary at 479", startTime: 479, endTime: 480, currentA: 123.2 },
];

const EVENTS: DutyCycleCardData["momentaryEvents"] = [
  { label: "Inrush", amps: 200, startMinute: 0, durationSeconds: 60 },
  { label: "Trip", amps: 50, startMinute: 479, durationSeconds: 30 },
];

const base: CalcResult = { requiredCapacityAh: 176 };

describe("DutyCycleSection — T1 steps", () => {
  it("renders one row per step with its minute range and current", () => {
    render(<DutyCycleSection data={{ dutyCycle: T1_STEPS }} />);

    const rows = screen.getAllByTestId("duty-cycle-step");
    expect(rows).toHaveLength(3);

    expect(within(rows[0]).getByText("0–1 min")).toBeInTheDocument();
    expect(within(rows[0]).getByText("73.2 A")).toBeInTheDocument();

    expect(within(rows[1]).getByText("1–479 min")).toBeInTheDocument();
    expect(within(rows[1]).getByText("23.2 A")).toBeInTheDocument();

    expect(within(rows[2]).getByText("479–480 min")).toBeInTheDocument();
    expect(within(rows[2]).getByText("123.2 A")).toBeInTheDocument();
  });

  it("renders a footer with the autonomy in hours and the average current", () => {
    render(<DutyCycleSection data={{ dutyCycle: T1_STEPS, totalDurationHours: 8, avgCurrentA: 42.5 }} />);

    expect(screen.getByTestId("duty-cycle-footer")).toHaveTextContent(
      "Every step the sizing used; autonomy 8 h; average 42.5 A.",
    );
  });
});

describe("DutyCycleSection — momentary events", () => {
  it("renders one line per event with label, amps and start minute", () => {
    render(<DutyCycleSection data={{ momentaryEvents: EVENTS }} />);

    const events = screen.getAllByTestId("duty-cycle-event");
    expect(events).toHaveLength(2);
    expect(events[0]).toHaveTextContent("Inrush — 200 A at minute 0 for 1 min");
    expect(events[1]).toHaveTextContent("Trip — 50 A at minute 479 for 0.5 min");
  });

  it("renders no event line when loadSource is 'profile' (the profile is the sizing source)", () => {
    render(
      <DutyCycleSection data={{ dutyCycle: T1_STEPS, momentaryEvents: EVENTS, loadSource: "profile" }} />,
    );

    expect(screen.queryAllByTestId("duty-cycle-event")).toHaveLength(0);
    expect(screen.getAllByTestId("duty-cycle-step")).toHaveLength(3);
  });
});

describe("DutyCycleSection — empty and source line", () => {
  it("renders nothing when neither a duty cycle nor events are present", () => {
    render(<DutyCycleSection data={{ totalDurationHours: 8, avgCurrentA: 42.5 }} />);

    expect(screen.queryByTestId("duty-cycle-section")).not.toBeInTheDocument();
  });

  it("names the saved profile when loadSource is 'profile'", () => {
    render(<DutyCycleSection data={{ dutyCycle: T1_STEPS, loadSource: "profile" }} />);

    expect(screen.getByText("Sized from the project's saved load profile.")).toBeInTheDocument();
  });

  it("says the values were given when loadSource is 'scalar' or absent", () => {
    const { unmount } = render(<DutyCycleSection data={{ dutyCycle: T1_STEPS, loadSource: "scalar" }} />);
    expect(screen.getByText("Built from the values you gave.")).toBeInTheDocument();
    unmount();

    render(<DutyCycleSection data={{ dutyCycle: T1_STEPS }} />);
    expect(screen.getByText("Built from the values you gave.")).toBeInTheDocument();
  });
});

describe("CalculationCard — duty-cycle wiring", () => {
  it("renders the duty-cycle block when the result carries a duty cycle", () => {
    render(<CalculationCard data={{ ...base, dutyCycle: T1_STEPS }} />);

    expect(screen.getByTestId("duty-cycle-section")).toBeInTheDocument();
    expect(screen.getAllByTestId("duty-cycle-step")).toHaveLength(3);
  });
});

describe("CalculationCard — compliance pill control", () => {
  it("renders no IEEE 485 COMPLIANT pill when warnings are present", () => {
    render(<CalculationCard data={{ ...base, warnings: ["Design margin below 1.1"] }} />);

    expect(screen.queryByText("IEEE 485 COMPLIANT")).not.toBeInTheDocument();
  });

  it("renders the pill when warnings are empty (control)", () => {
    render(<CalculationCard data={{ ...base, warnings: [] }} />);

    expect(screen.getByText("IEEE 485 COMPLIANT")).toBeInTheDocument();
  });
});

describe("getToolCard — needsInput routing", () => {
  it("routes a needsInput IEEE 485 result to the needs-input card", () => {
    render(
      getToolCard("calculateIEEE485", {
        needsInput: true,
        missing: ["momentaryLoadWatts"],
        error: "The project does not hold momentaryLoadWatts.",
      }),
    );

    expect(screen.getByTestId("needs-input-card")).toBeInTheDocument();
    expect(screen.queryByText("Required capacity")).not.toBeInTheDocument();
  });
});

describe("DutyCycleSection — current rounding (#3346)", () => {
  it("rounds the footer average to at most one decimal place", () => {
    render(<DutyCycleSection data={{ dutyCycle: T1_STEPS, avgCurrentA: 23.462499999999995 }} />);

    const footer = screen.getByTestId("duty-cycle-footer");
    expect(footer).toHaveTextContent("average 23.5 A");
    expect(footer).not.toHaveTextContent("23.462499999999995");
  });

  it("rounds a step current to at most one decimal place", () => {
    render(
      <DutyCycleSection
        data={{
          dutyCycle: [{ description: "Continuous load", startTime: 0, endTime: 60, currentA: 23.462499999999995 }],
        }}
      />,
    );

    const row = screen.getByTestId("duty-cycle-step");
    expect(within(row).getByText("23.5 A")).toBeInTheDocument();
    expect(row).not.toHaveTextContent("23.462499999999995");
  });
});

describe("DutyCycleSection — a step's own window is printed once (#3346)", () => {
  it("hides a hyphen description that only restates the step's window", () => {
    render(
      <DutyCycleSection
        data={{
          dutyCycle: [{ description: "0-1min", startTime: 0, endTime: 1, currentA: 23.462499999999995 }],
        }}
      />,
    );

    const row = screen.getByTestId("duty-cycle-step");
    expect(row).toHaveTextContent("0–1 min");
    expect(row).toHaveTextContent("23.5 A");
    expect(row).not.toHaveTextContent("0-1min");

    const section = screen.getByTestId("duty-cycle-section");
    expect(section.textContent?.split("0–1 min").length).toBe(2);
  });

  it("hides an en-dash description too (hyphen and en dash normalise alike)", () => {
    render(
      <DutyCycleSection
        data={{
          dutyCycle: [{ description: "0–1min", startTime: 0, endTime: 1, currentA: 23.2 }],
        }}
      />,
    );

    expect(screen.getByTestId("duty-cycle-step")).not.toHaveTextContent("0–1min");
  });

  it("keeps the same description on a step with a different window", () => {
    render(
      <DutyCycleSection
        data={{
          dutyCycle: [{ description: "0-1min", startTime: 479, endTime: 480, currentA: 23.2 }],
        }}
      />,
    );

    const row = screen.getByTestId("duty-cycle-step");
    expect(within(row).getByText("0-1min")).toBeInTheDocument();
    expect(row).toHaveTextContent("479–480 min");
  });

  it("keeps a compound description that carries more than the window", () => {
    render(
      <DutyCycleSection
        data={{
          dutyCycle: [
            { description: "Total continuous load + 0-1min", startTime: 0, endTime: 1, currentA: 23.2 },
          ],
        }}
      />,
    );

    expect(screen.getByTestId("duty-cycle-step")).toHaveTextContent("Total continuous load + 0-1min");
  });
});

describe("DutyCycleSection — momentary event rounding (#3346)", () => {
  it("rounds a raw event current and keeps an integer current as-is", () => {
    render(
      <DutyCycleSection
        data={{
          momentaryEvents: [
            { label: "Inrush", amps: 76.66666666666667, startMinute: 0, durationSeconds: 60 },
            { label: "Trip", amps: 200, startMinute: 479, durationSeconds: 30 },
          ],
        }}
      />,
    );

    const events = screen.getAllByTestId("duty-cycle-event");
    expect(events[0]).toHaveTextContent("Inrush — 76.7 A at minute 0 for 1 min");
    expect(events[1]).toHaveTextContent("Trip — 200 A at minute 479 for 0.5 min");
    expect(events[1]).not.toHaveTextContent("200.0");
  });
});
