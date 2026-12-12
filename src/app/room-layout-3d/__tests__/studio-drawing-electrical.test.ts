/**
 * DISTSWUI (EBATT-631) Sprint 4: the extracted DrawingsPanel `electrical` input (spec §5 S4 cases 5-7). Key order is
 * pinned so the extraction is provably verbatim: a wrong key would move every project's drawing inputsHash.
 */
import { describe, expect, it } from "vitest";
import type { BomVoltageWindow } from "@/lib/drawings/bom-rows";
import type { ProjectContext } from "@/lib/project-context/types";
import { studioDrawingElectrical } from "../studio-drawing-electrical";

/** Only `systemVoltageV` and `selectedBattery` are read, so a minimal object is cast. */
const project = (over: Partial<ProjectContext>): ProjectContext => ({ ...over }) as unknown as ProjectContext;

const KEYS = [
  "systemVoltageV", "capacityAh", "weightKg", "model", "manufacturer", "chemistry", "quantity", "blockVoltageV",
  "cellCount", "seriesGroups", "parallelGroups", "cellsInSeries", "designMargin", "agingFactor", "temperatureCorrection",
];

describe("studioDrawingElectrical (EBATT-631)", () => {
  it("should give the 15 keys of the pre-extraction literal, in order, from a full snapshot and selection", () => {
    const out = studioDrawingElectrical(project({
      systemVoltageV: 48,
      selectedBattery: {
        batteryId: "b1", userBatteryId: null, quantity: 24, seriesGroups: 4, parallelGroups: 6,
        snapshot: {
          batteryId: "b1", model: "M-100", manufacturer: "Acme", chemistry: "VRLA", blockVoltageV: 12, cellCount: 6,
          capacityAh: 100, dimensionsMm: { lengthMm: 1, widthMm: 2, heightMm: 3 }, weightKg: 31.5,
          capturedAt: "2026-10-08T00:00:00Z",
        },
      },
    }), undefined);
    expect(Object.keys(out)).toEqual(KEYS);
    expect(out).toEqual({
      systemVoltageV: 48, capacityAh: 100, weightKg: 31.5, model: "M-100", manufacturer: "Acme", chemistry: "VRLA",
      quantity: 24, blockVoltageV: 12, cellCount: 6, seriesGroups: 4, parallelGroups: 6,
      cellsInSeries: null, designMargin: null, agingFactor: null, temperatureCorrection: null,
    });
  });

  it("should give 15 nulls and no voltageWindow key when no battery is selected", () => {
    const out = studioDrawingElectrical(project({
      systemVoltageV: null,
      selectedBattery: {
        batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null, snapshot: null,
      },
    }), undefined);
    expect(Object.keys(out)).toEqual(KEYS);
    expect(Object.values(out).every((v) => v === null)).toBe(true);
    expect("voltageWindow" in out).toBe(false);
  });

  it("should pass a voltage window through unchanged", () => {
    const vw: BomVoltageWindow = { eodvVpc: 1.75, equalizeVpc: 2.35, cells: 24 };
    const out = studioDrawingElectrical(project({ systemVoltageV: 48 }), vw);
    expect(out.voltageWindow).toBe(vw);
  });
});
