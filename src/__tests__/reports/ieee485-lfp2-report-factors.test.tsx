/**
 * EBATT-939 Sprint 2 — the LFP-2 factors in the paid report's factor table.
 *
 * `buildLfpFactorRows` appends four conditional rows after `Rack capacity`:
 * Starting charge, Maximum discharge temperature, Cell chemistry and Current
 * rating by temperature, each carrying the engine's own `default` / `entered`
 * source. A stored LFP-1 block (no new factor keys) must render the factor
 * table it renders today, so the parity case clones the real LFP-2 block and
 * deletes the five new keys before building the rows.
 *
 * Pure row builder; no PDF render. The rows are produced by the real engine
 * (`calculateIEEE485BatterySize`) so no sizing figure is hand-built here.
 */
// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({})); // MUST precede the engine import

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { buildLfpFactorRows } from "@/components/tools/IEEE485LithiumReportSection";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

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

/** The #3076 case: one 0.4992 kW DC load over 0–480 min at 48 V, 15 cells. */
const LOADS: LoadStep[] = [dcLoad(1, 0.4992, 0, 480)];

function factorsOf(result: IEEE485Result) {
  if (!result.lithiumSizing) throw new Error("the engine result carries no lithiumSizing block");
  return result.lithiumSizing;
}

const row = (rows: ReturnType<typeof buildLfpFactorRows>, factor: string) =>
  rows.find((entry) => entry.factor === factor);

describe("EBATT-939 — the LFP-2 factor rows", () => {
  it("appends the default rows after Rack capacity", () => {
    const block = factorsOf(sizeLithium(LOADS, 48, 15));
    const rows = buildLfpFactorRows(block);

    expect(row(rows, "Starting charge")).toEqual({
      factor: "Starting charge",
      value: "100.0 %",
      source: "default",
    });
    expect(row(rows, "Maximum discharge temperature")).toEqual({
      factor: "Maximum discharge temperature",
      value: "55 °C",
      source: "default",
    });
    expect(row(rows, "Cell chemistry")).toEqual({
      factor: "Cell chemistry",
      value: "LFP",
      source: "default",
    });
    expect(row(rows, "Current rating by temperature")).toBeUndefined();

    const order = rows.map((entry) => entry.factor);
    const rack = order.indexOf("Rack capacity");
    expect(order.indexOf("Starting charge")).toBeGreaterThan(rack);
    expect(order.indexOf("Maximum discharge temperature")).toBeGreaterThan(rack);
    expect(order.indexOf("Cell chemistry")).toBeGreaterThan(rack);
  });

  it("labels entered factors with their entered source", () => {
    const block = factorsOf(
      sizeLithium(LOADS, 48, 15, 25, {
        startingCharge: 0.8,
        maxDischargeTemperature: 45,
        cellChemistry: "LFP",
      }),
    );
    const rows = buildLfpFactorRows(block);

    expect(row(rows, "Starting charge")).toEqual({
      factor: "Starting charge",
      value: "80.0 %",
      source: "entered",
    });
    expect(row(rows, "Maximum discharge temperature")).toEqual({
      factor: "Maximum discharge temperature",
      value: "45 °C",
      source: "entered",
    });
    expect(row(rows, "Cell chemistry")).toEqual({
      factor: "Cell chemistry",
      value: "LFP",
      source: "entered",
    });
  });

  it("renders the entered table, the applied temperature and the applied continuous rating", () => {
    const block = factorsOf(
      sizeLithium(LOADS, 48, 15, 10, {
        currentRatingByTemperature: [
          { temperatureC: 0, continuousC: 0.5 },
          { temperatureC: 25, continuousC: 1 },
        ],
      }),
    );
    const rows = buildLfpFactorRows(block);

    expect(row(rows, "Current rating by temperature")).toEqual({
      factor: "Current rating by temperature",
      value: "0 °C: 0.5 C, 25 °C: 1 C (applied at 0 °C)",
      source: "entered",
    });
    expect(row(rows, "Continuous rating")).toEqual({
      factor: "Continuous rating",
      value: "0.5 C",
      source: "entered",
    });
  });

  it("returns none of the four rows for an LFP-1 block with the new keys deleted", () => {
    const block = factorsOf(sizeLithium(LOADS, 48, 15));
    const lfp1 = { ...block, factors: { ...block.factors } };
    delete lfp1.factors.startingCharge;
    delete lfp1.factors.maxDischargeTemperature;
    delete lfp1.factors.cellChemistry;
    delete lfp1.factors.currentRatingByTemperature;
    delete lfp1.factors.currentRatingAppliedAtC;

    const rows = buildLfpFactorRows(lfp1);
    expect(row(rows, "Starting charge")).toBeUndefined();
    expect(row(rows, "Maximum discharge temperature")).toBeUndefined();
    expect(row(rows, "Cell chemistry")).toBeUndefined();
    expect(row(rows, "Current rating by temperature")).toBeUndefined();

    // Every residual row is the pre-existing row, unchanged.
    expect(rows).toEqual(buildLfpFactorRows(block).slice(0, rows.length));
  });
});
