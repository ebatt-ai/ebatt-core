/**
 * EBATT-977 Sprint 1 — the current map's lookup half (ADR-077 amendment).
 *
 * The four lookup helpers choose the temperature row, the at-or-below cell, the
 * short-time or continuous limit and the module count. No caller is wired in
 * this sprint; these tests pin the arithmetic the growth walk will read.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The new module `import "server-only"`, which throws outside a react-server
// condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import {
  limitAt,
  requiredModules,
  selectCell,
  selectTemperatureRow,
} from "@/lib/calculations/server/lithium/current-map";
import {
  LithiumSizingInputError,
  type LithiumLoadStep,
} from "@/lib/calculations/shared/lithium-sizing-types";
import type { LithiumCurrentMapCell } from "@/lib/calculations/shared/ieee485-lithium-result";

function cell(
  temperature_c: number,
  state_of_charge_pct: number,
  continuous_a: number,
  short_time_a: number | null = null,
  short_time_seconds: number | null = null,
): LithiumCurrentMapCell {
  return { temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds };
}

function step(startTime: number, endTime: number, amperes: number): LithiumLoadStep {
  return { startTime, endTime, amperes };
}

describe("selectTemperatureRow", () => {
  const map = [cell(0, 20, 30), cell(25, 20, 40)];

  it("should use the highest stored row at or below the design temperature", () => {
    expect(selectTemperatureRow(map, 10).appliedTemperatureC).toBe(0);
    expect(selectTemperatureRow(map, 25).appliedTemperatureC).toBe(25);
    expect(selectTemperatureRow(map, 40).appliedTemperatureC).toBe(25);
  });

  it("should refuse a design temperature below the coldest row", () => {
    expect(() => selectTemperatureRow(map, -5)).toThrow(LithiumSizingInputError);
    expect(() => selectTemperatureRow(map, -5)).toThrow(
      "coldest current-map row 0 °C",
    );
  });

  it("should return the applied row's cells sorted by state of charge", () => {
    const row = selectTemperatureRow([cell(0, 80, 100), cell(0, 20, 30)], 0);
    expect(row.cells.map((c) => c.state_of_charge_pct)).toEqual([20, 80]);
  });
});

describe("selectCell", () => {
  const cells = [cell(0, 20, 30), cell(0, 80, 100)];

  it("should use the highest row at or below the step's starting charge", () => {
    expect(selectCell(cells, 0.223)?.state_of_charge_pct).toBe(20);
    expect(selectCell(cells, 0.85)?.state_of_charge_pct).toBe(80);
  });

  it("should use the highest row for a start above every row", () => {
    expect(selectCell(cells, 0.9)?.state_of_charge_pct).toBe(80);
  });

  it("should return null for a start below every row", () => {
    expect(selectCell(cells, 0.1)).toBeNull();
  });
});

describe("limitAt", () => {
  const pulseCell = cell(0, 20, 60, 200, 10);

  it("should use the pulse limit when a 10 s run fits the 10 s pulse", () => {
    const steps = [step(0, 10 / 60, 200)];
    expect(limitAt(pulseCell, steps, 200, null)).toEqual({
      limitA: 200,
      basis: "short-time",
    });
  });

  it("should use the continuous limit when the run is 60 s", () => {
    const steps = [step(0, 1, 200)];
    expect(limitAt(pulseCell, steps, 200, null)).toEqual({
      limitA: 60,
      basis: "continuous",
    });
  });

  it("should not credit two 10 s pulses separated by a 2 s gap", () => {
    const steps = [step(0, 10 / 60, 200), step(12 / 60, 22 / 60, 200)];
    expect(limitAt(pulseCell, steps, 200, null)).toEqual({
      limitA: 60,
      basis: "continuous",
    });
  });

  it("should use the continuous limit for a cell with no pulse figures", () => {
    expect(limitAt(cell(0, 20, 30), [step(0, 10 / 60, 200)], 200, null)).toEqual({
      limitA: 30,
      basis: "continuous",
    });
  });
});

describe("requiredModules", () => {
  it("should apply the design margin and round up", () => {
    expect(requiredModules(60, 30, 0.1)).toBe(3);
    expect(requiredModules(10, 100, 0.1)).toBe(1);
    expect(requiredModules(60, 60, 0)).toBe(1);
  });
});

describe("input immutability", () => {
  it("should not mutate the map or the steps", () => {
    const map = [cell(0, 20, 60, 200, 10), cell(0, 80, 100)];
    const steps = [step(0, 10 / 60, 200), step(12 / 60, 22 / 60, 200)];
    const mapBefore = structuredClone(map);
    const stepsBefore = structuredClone(steps);

    const row = selectTemperatureRow(map, 10);
    selectCell(row.cells, 0.5);
    limitAt(map[0], steps, 200, null);
    requiredModules(60, 30, 0.1);

    expect(map).toEqual(mapBefore);
    expect(steps).toEqual(stepsBefore);
  });
});

describe("contract", () => {
  const root = process.cwd();

  it("should declare currentMap once in schema/definitions.json", () => {
    const raw = readFileSync(join(root, "schema/definitions.json"), "utf8");
    const occurrences = raw.match(/^\s*"currentMap"\s*:/gm) ?? [];
    expect(occurrences).toHaveLength(1);
    const defs = JSON.parse(raw) as {
      $defs: { IEEE485LithiumSizing: { properties: Record<string, unknown> } };
    };
    expect(defs.$defs.IEEE485LithiumSizing.properties.currentMap).toMatchObject({
      type: ["object", "null"],
      additionalProperties: true,
    });
  });

  it("should import the cell type with `import type` only", () => {
    const source = readFileSync(
      join(root, "src/lib/calculations/shared/ieee485-lithium-result.ts"),
      "utf8",
    );
    expect(source).toContain(
      'import type { CurrentMapCell } from "@/lib/batteries/current-map-schemas"',
    );
    expect(source).not.toContain('import { CurrentMapCell } from "@/lib/batteries/current-map-schemas"');
  });
});
