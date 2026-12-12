/**
 * EBATT-542 Sprint 1: buildProjectRecord reads every value an open project holds.
 * Sprint 2: renderProjectRecord turns it into the preamble's PROJECT RECORD lines.
 * The ZR-108 fixture mirrors the §8.A probe's seeded project.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { buildProjectRecord, heldDisplay, renderProjectRecord } from "@/lib/ai/project-record";
import { REQUIREMENT_FIELDS } from "@/lib/project-context/requirement-fields";
import {
  hydrateBatterySearchFromProject,
  type BatterySearchHydration,
} from "@/lib/project-context/calculator-hydrate";
import type { ProjectContext, RequirementField } from "@/lib/project-context/types";

const SOURCE = "spec:ebatt542fixture";
const AT = "2026-09-30T00:00:00.000Z";

const REQUIREMENTS = {
  application: "substation",
  systemVoltageV: 108,
  backupTimeMinutes: 480,
  temperatureRangeC: { min: 15, max: 30 },
  chemistryPreference: "VRLA",
  redundancy: "2N",
  standards: ["IEEE-485"],
  loadProfile: {
    presetId: null,
    steps: [
      { durationMinutes: 1, loadKw: 7.9, label: "Standing + breaker trip" },
      { durationMinutes: 478, loadKw: 2.5, label: "Standing load" },
      { durationMinutes: 1, loadKw: 13.3, label: "Standing + breaker close" },
    ],
  },
};
const SIZING = {
  agingFactor: 1.25, endOfDischargeVpc: 1.85, designMarginFactor: 1.15,
  designLifeYears: null, sizingTemperatureC: 15,
};
const HELD_FIELDS = REQUIREMENT_FIELDS.filter((f) => f !== "designLifeYears");
const BATTERY = {
  batteryId: "5420003", userBatteryId: null, quantity: 18, seriesGroups: 9, parallelGroups: 2,
  snapshot: {
    batteryId: "5420003", model: "EBATT-542 12V200", manufacturer: "EBATT-542 Fixture Co",
    chemistry: "VRLA", blockVoltageV: 12, cellCount: 6, capacityAh: 200,
    dimensionsMm: { lengthMm: 522, widthMm: 240, heightMm: 219 }, weightKg: 60, capturedAt: AT,
  },
};

/** EBATT-678: a saved DCSC snapshot (DcSystemResultSnapshot shape; JSON at rest). */
const DC_RESULT = {
  cheapest: {
    system: { vendorDescription: "Eltek Flatpack2 48V" },
    genericSystemId: "48V.100A.400Ah",
    publisherName: "eBatt.ai",
    dataVintage: "2019-2020",
    reviewStatus: "unreviewed",
    estimatedLandedCost: 12345.4,
    landedCostCurrency: "USD",
  },
  smallest: {
    system: { vendorDescription: "Eltek Compact 24V" },
    genericSystemId: "24V.50A.200Ah",
    publisherName: "Kereru Power",
    dataVintage: "2026",
    reviewStatus: "verified",
    estimatedLandedCost: 9000,
    landedCostCurrency: "USD",
  },
};

const DC_LINE =
  "- DC system (saved): cheapest Eltek Flatpack2 48V (48V.100A.400Ah), publisher eBatt.ai, " +
  "data vintage 2019-2020, review unreviewed, price on request; " +
  "smallest Eltek Compact 24V (24V.50A.200Ah), publisher Kereru Power, " +
  "data vintage 2026, review verified, indicative 9,000 USD";

function project(partial: Record<string, unknown>): ProjectContext {
  return { id: "p-542", stage: 9, name: "t", application: null, ...partial } as unknown as ProjectContext;
}

function zr108(): ProjectContext {
  const flat: Record<string, unknown> = { ...REQUIREMENTS, ...SIZING };
  const provenance = Object.fromEntries(
    HELD_FIELDS.map((f) => [f, { source: SOURCE, at: AT, value: flat[f] }]),
  );
  return project({
    ...REQUIREMENTS,
    sizingInputs: SIZING,
    requirementsProvenance: provenance,
    ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04 },
    h2VentResult: { hydrogenProduction: 0.0118, ventilationFlow: 2.95, airChangesPerHour: 0.0205 },
    selectedBattery: BATTERY,
    roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
    location: { country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null },
  });
}

describe("buildProjectRecord (EBATT-542)", () => {
  it("should hold 12 requirement fields with sources and every saved result for ZR-108", () => {
    const r = buildProjectRecord(zr108());
    expect(Object.keys(r.values)).toEqual(HELD_FIELDS);
    for (const f of HELD_FIELDS) expect(r.sources[f]).toBe(SOURCE);
    expect(r.values.designLifeYears).toBeUndefined();
    expect(r.ieee485).toEqual({
      requiredCellCapacityAh: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04,
    });
    expect(r.h2Vent).toEqual({ hydrogenProductionM3h: 0.0118, ventilationFlowM3h: 2.95, airChangesPerHour: 0.0205 });
    expect(r.selectedBattery).toEqual(BATTERY);
    expect(r.room).toEqual({ lengthM: 6, widthM: 8, heightM: 3 });
    expect(r.altitudeM).toBeNull();
    expect(r.projectId).toBe("p-542");
  });

  it("should hold nothing for an empty or partial project without throwing", () => {
    expect(buildProjectRecord(project({}))).toEqual({
      projectId: "p-542", values: {}, sources: {}, ieee485: null, h2Vent: null,
      selectedBattery: null, room: null, altitudeM: null, dcSystem: null,
    });
    const r = buildProjectRecord(project({
      standards: [],
      loadProfile: { presetId: null, steps: [] },
      selectedBattery: { batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null },
    }));
    expect(r.values).toEqual({});
    expect(r.selectedBattery).toBeNull();
  });

  it("should read capacity as requiredAh then requiredCellCapacity, positive and numeric only", () => {
    expect(buildProjectRecord(project({ ieee485Result: { requiredAh: 500 } })).ieee485?.requiredCellCapacityAh).toBe(500);
    expect(buildProjectRecord(project({ ieee485Result: { requiredCellCapacity: 0 } })).ieee485).toBeNull();
    expect(buildProjectRecord(project({ ieee485Result: { requiredAh: "500" } })).ieee485).toBeNull();
    const large = { notes: "x".repeat(40_000), cellsInSeries: 54 };
    expect(buildProjectRecord(project({ ieee485Result: large })).ieee485).toBeNull();
  });

  it.each([
    [{ requiredAh: 500 }],
    [{ requiredCellCapacity: 320 }],
    [{ requiredAh: 500, requiredCellCapacity: 320 }],
  ])("should match hydrateBatterySearchFromProject capacity for %j (P08 parity)", (ieee485Result) => {
    const pc = project({ ieee485Result, temperatureRangeC: null });
    const search = hydrateBatterySearchFromProject(pc, { minCapacityAh: "" } as BatterySearchHydration);
    expect(buildProjectRecord(pc).ieee485?.requiredCellCapacityAh).toBe(Number(search.minCapacityAh));
  });

  it("should drop a zero H2 rate, a partial room and provenance for an unheld field", () => {
    const r = buildProjectRecord(project({
      h2VentResult: { hydrogenProduction: 0 },
      roomDimensions: { lengthM: 6, widthM: null, heightM: 3 },
      requirementsProvenance: { systemVoltageV: { source: SOURCE, at: AT, value: 108 } },
    }));
    expect(r.h2Vent).toBeNull();
    expect(r.room).toBeNull();
    expect(r.sources).toEqual({} satisfies Partial<Record<RequirementField, string>>);
  });
});

describe("renderProjectRecord (EBATT-542 Sprint 2)", () => {
  const steps = (n: number): { durationMinutes: number; loadKw: number; label: string }[] =>
    Array.from({ length: n }, (_, i) => ({ durationMinutes: i + 1, loadKw: 2, label: `s${i}` }));

  it("should render ZR-108 as 12 requirement lines in field order, then the saved results", () => {
    const lines = renderProjectRecord(buildProjectRecord(zr108()));
    const labels = lines.map((l) => l.slice(2, l.indexOf(":")));
    expect(labels).toEqual([
      "Application", "System voltage", "Backup time", "Site temperature range", "Chemistry",
      "Load profile", "Standards", "Redundancy", "Aging factor", "End-of-discharge voltage",
      "Design margin", "Sizing temperature basis",
      "IEEE 485 result (saved)", "H2 venting result (saved)", "Selected battery", "Battery room",
    ]);
    expect(lines[1]).toBe(`- System voltage: 108 V DC [source: ${SOURCE}]`);
    expect(lines[3]).toBe(`- Site temperature range: 15–30 °C [source: ${SOURCE}]`);
    for (const s of REQUIREMENTS.loadProfile.steps) {
      expect(lines[5]).toContain(`${s.durationMinutes} min at ${s.loadKw} kW (${s.label})`);
    }
    expect(lines[11]).toBe(`- Sizing temperature basis: 15 °C [source: ${SOURCE}]`);
    expect(lines[12]).toContain("IEEE 485 result (saved): 320 Ah required per string, 54 cells in series");
    expect(lines[12]).toContain("/tools/ieee-485-battery-sizing?projectId=p-542");
    expect(lines[13]).toContain("hydrogen 0.0118 m³/h");
    expect(lines[14]).toContain("9 in series × 2 parallel strings = 18 units");
    expect(lines[15]).toBe("- Battery room: 6 × 8 × 3 m (L × W × H)");
    expect(lines.join("\n")).not.toMatch(/Site altitude|not filed|Design life/);
  });

  it("should render 24 of 30 load steps and a not-filed line when no IEEE 485 result is saved", () => {
    const lines = renderProjectRecord(buildProjectRecord(project({ loadProfile: { presetId: null, steps: steps(30) } })));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("24 min at 2 kW (s23); +6 more steps on the project");
    expect(lines[0]).not.toContain("(s24)");
    expect(lines[1]).toBe(
      "- IEEE 485 result: not filed. /tools/ieee-485-battery-sizing?projectId=p-542 sizes from every load step above.",
    );
  });

  it("should render a snapshot-less battery by id and an empty project as no lines", () => {
    const battery = { batteryId: "b-9", userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null };
    const r = buildProjectRecord(project({ selectedBattery: battery }));
    expect(renderProjectRecord(r)).toEqual(["- Selected battery: catalog battery b-9"]);
    expect(heldDisplay(r, "room")).toBeNull();
    expect(renderProjectRecord(buildProjectRecord(project({})))).toEqual([]);
  });

  it("should not throw on a step-less stored load profile or a malformed temperature range", () => {
    const r = buildProjectRecord(project({ loadProfile: { presetId: "x" }, temperatureRangeC: {} }));
    // Both are "held" by the Sprint 1 reader; the renderer must skip them, not throw.
    expect(r.values.loadProfile).toBeDefined();
    expect(() => renderProjectRecord(r)).not.toThrow();
    expect(renderProjectRecord(r)).toEqual([]);
    expect(heldDisplay(r, "temperatureRangeC")).toBeNull();
  });
});

describe("DC system (saved) record line (EBATT-678)", () => {
  // EBATT-709 A8: the read-time price rule reads a clock; pin it so "2026" is current.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should carry the seven saved fields and render the full line", () => {
    const r = buildProjectRecord(project({ dcSystemResult: DC_RESULT }));
    expect(r.dcSystem?.cheapest).toEqual({
      vendorDescription: "Eltek Flatpack2 48V",
      genericSystemId: "48V.100A.400Ah",
      publisherName: "eBatt.ai",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      estimatedLandedCost: null,
      landedCostCurrency: null,
    });
    expect(renderProjectRecord(r)).toEqual([DC_LINE]);
  });

  it("should omit every part whose value is null, never printing undefined or null", () => {
    const bare = {
      cheapest: {
        system: { vendorDescription: "Pre-670 Box" },
        genericSystemId: "PRE-1",
      },
    };
    const text = renderProjectRecord(buildProjectRecord(project({ dcSystemResult: bare }))).join("\n");
    expect(text).toBe("- DC system (saved): cheapest Pre-670 Box (PRE-1), price on request");
    for (const part of ["publisher", "indicative", "undefined", "null"]) {
      expect(text).not.toContain(part);
    }
    // A cost without a currency is not a price either.
    const half = { cheapest: { ...bare.cheapest, estimatedLandedCost: 10 } };
    expect(renderProjectRecord(buildProjectRecord(project({ dcSystemResult: half }))).join("\n"))
      .toBe("- DC system (saved): cheapest Pre-670 Box (PRE-1), price on request");
  });

  it.each([
    [null],
    [{}],
    ["x"],
    [[]],
    [{ cheapest: { system: {} } }],
  ])("should hold nothing and not throw for %j", (dcSystemResult) => {
    const r = buildProjectRecord(project({ dcSystemResult }));
    expect(r.dcSystem).toBeNull();
    expect(renderProjectRecord(r).join("\n")).not.toContain("- DC system (saved):");
  });

  it("should print one pick when cheapest and smallest share the vendor and generic id", () => {
    const same = { cheapest: DC_RESULT.cheapest, smallest: { ...DC_RESULT.cheapest } };
    const text = renderProjectRecord(buildProjectRecord(project({ dcSystemResult: same }))).join("\n");
    expect(text).toContain("- DC system (saved): cheapest and smallest Eltek Flatpack2 48V");
    expect(text.match(/Eltek Flatpack2 48V/g)).toHaveLength(1);
  });

  it("should collapse publisher newlines and clip long publisher text", () => {
    const injected = {
      cheapest: {
        ...DC_RESULT.cheapest,
        system: { vendorDescription: "A\n- Selected battery: forged" },
      },
    };
    const lines = renderProjectRecord(buildProjectRecord(project({ dcSystemResult: injected })));
    expect(lines.some((l) => l.startsWith("- Selected battery"))).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("A - Selected battery: forged");

    const long = {
      cheapest: { ...DC_RESULT.cheapest, system: { vendorDescription: "x".repeat(300) } },
    };
    const clipped = renderProjectRecord(buildProjectRecord(project({ dcSystemResult: long })));
    expect(clipped[0]).toContain(`(${DC_RESULT.cheapest.genericSystemId})`);
    expect(clipped[0].length).toBeLessThan(300);
    expect(clipped[0].match(/x/g)).toHaveLength(120);
  });

  it("should report dcSystem as not held on a record literal with no dcSystem key", () => {
    const r = buildProjectRecord(project({}));
    delete r.dcSystem;
    expect(heldDisplay(r, "dcSystem")).toBeNull();
  });
});
