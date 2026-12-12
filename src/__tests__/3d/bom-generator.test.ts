import { describe, it, expect } from "vitest";
import { generateBom, bomToCsv } from "@/lib/3d/bom-generator";
import type {
  RackConfigSceneSummary,
  RackUnitSceneData,
  SceneData,
} from "@/lib/3d/spatial-bridge";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";

/** Minimal BatterySystemData stub with dimensions in meters (post-processing). */
function makeBSD(overrides?: Partial<{
  cabinetType: string;
  cabinetW: number;
  cabinetD: number;
  cabinetH: number;
  batteryName: string;
  batteryW: number;
  batteryD: number;
  batteryH: number;
  shelves: number;
}>): BatterySystemData {
  const o = overrides ?? {};
  return {
    project: { name: "test", description: "", version: 1, created: "", edited: "" },
    cabinet: {
      cabinet_type: o.cabinetType ?? "Telecom-48V",
      width: o.cabinetW ?? 0.8,
      depth: o.cabinetD ?? 0.6,
      height: o.cabinetH ?? 2.1,
      wall_thickness: 0.002,
      lowest_shelf_height: 0.1,
      inner_width: 0.796,
      inner_depth: 0.596,
      inner_height: 2.0,
    },
    charger_cabinet: {
      charger_cabinet_has_blocks: true,
      charger_cabinet_max_battery_shelves: 4,
      charger_cabinet_actual_battery_shelves: o.shelves ?? 3,
      battery_cabinet_shelves: o.shelves ?? 3,
    },
    battery: {
      name: o.batteryName ?? "MR2-600-MAX",
      width: o.batteryW ?? 0.187,
      depth: o.batteryD ?? 0.158,
      height: o.batteryH ?? 0.345,
    },
    clearances: {
      rear: 0.025, side: 0.01, above_terminals: 0.18,
      between_blocks: 0, shelf_thickness: 0.003, between_cabinets: 0.025,
    },
    layout: {
      max_num_blocks_depth: 2, max_num_blocks_width: 4,
      max_shelves_per_compartment: 3, max_blocks_per_shelf: 8,
      max_blocks_per_compartment: 24, compartments_per_cabinet: 1,
      available_depth_per_shelf: 0.571, available_width_per_shelf: 0.776,
      selected_num_blocks_depth: 2, selected_num_blocks_width: 4,
      selected_shelves_per_compartment: 3, remaining_depth_per_shelf: 0.255,
      remaining_width_per_shelf: 0.028, blocks_per_cabinet: 24,
      shelves_required: 3, shelves_containing_blocks: 3, balance_of_shelves: 0,
      total_blocks_in_all_cabinets: 24, num_additional_cabinets: 0,
      total_cabinets: 1, all_cabinets_depth: 0.6, all_cabinets_width: 0.8,
      all_cabinets_height: 2.1, total_blocks_in_system: 24,
      total_blocks_in_system_if_equal_arrangement: 24, balance_of_blocks: 0,
      total_system_depth: 0.6, total_system_width: 0.8,
      total_system_height: 2.1, total_system_width_with_gaps: 0.825,
      shelf_spacing: 0.528, max_allowable_shelf_height: 0.528,
      first_battery_position_width: 0.01, first_battery_position_height: 0.1,
      battery_height_spacing: 0.528, first_battery_position_depth: 0.025,
      max_battery_position_width: 0.573, battery_width_spacing: 0.187,
    },
    rendering: {
      cabinet_x_offset: 0, cabinet_y_offset: 0, cabinet_z_offset: 0,
      start_x: 0, shelf_color: "#666666", shelf_error_color: "#ff0000",
      battery_color: "#00aa00", battery_error_color: "#ff0000",
    },
  } as BatterySystemData;
}

function makeScene(cabinetCount: number, batteriesPerCabinet: number): SceneData {
  const bsd = makeBSD();
  return {
    room: { length: 5, width: 4, height: 3 },
    cabinets: Array.from({ length: cabinetCount }, (_, i) => ({
      kind: "cabinet" as const,
      position: { x: i * 1.0, y: 0, z: 0 },
      rotation: 0,
      data: bsd,
      isCompliant: true,
      violations: [],
      rackId: `rack-${i}`,
      batteryCount: batteriesPerCabinet,
    })),
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "test-candidate",
  };
}

/** Rack scene (EBATT-302 Sprint 1): decorates makeScene(2, 10) with the
 *  EBATT-301 rack encoding — rackConfig summary + per-unit rack payload.
 *  Explicit undefined checks so null is a meaningful override (T3/T4). */
function makeRackScene(overrides?: {
  frameWeightKg?: number | null;
  seismicRating?: string | null;
}): SceneData {
  const scene = makeScene(2, 10);
  const rackUnit: RackUnitSceneData = {
    frameId: "frame-ub4", frameName: "EnerSys UBC-4 Rack", frameHeightM: 1.6,
    tierCount: 3, tierSpacingM: 0.47, tierDepthPositions: [2, 2, 2],
    unitsAlongLength: 5, tierDeckElevationsM: [0.1, 0.57, 1.04],
    perTierBatteryCounts: [10, 0, 0],
    batteryM: { width: 0.21, height: 0.22, depth: 0.175 },
    reviewStatus: "unreviewed",
  };
  const rackConfig: RackConfigSceneSummary = {
    configId: "cfg-1", frameId: "frame-ub4", frameName: "EnerSys UBC-4 Rack",
    tierCount: 3, racksNeeded: 2, rackCapacity: 30, floorLoadingKgM2: 442.2,
    seismicRating:
      overrides?.seismicRating === undefined
        ? "UBC Zone 4"
        : overrides.seismicRating,
    frameWeightKg:
      overrides?.frameWeightKg === undefined ? 85 : overrides.frameWeightKg,
    reviewStatus: "unreviewed",
  };
  return {
    ...scene,
    cabinets: scene.cabinets.map((c) => ({ ...c, kind: "openRack" as const, rack: rackUnit })),
    rackConfig,
  };
}

describe("generateBom", () => {
  it("should return correct counts for 2-cabinet scene with 12 batteries each", () => {
    const scene = makeScene(2, 12);
    const bom = generateBom(scene);

    expect(bom.totalCabinets).toBe(2);
    expect(bom.totalBatteries).toBe(24);
    expect(bom.totalShelves).toBe(6); // 3 shelves × 2 cabinets
    expect(bom.lineItems).toHaveLength(3);
    expect(bom.lineItems[0].category).toBe("cabinet");
    expect(bom.lineItems[0].quantity).toBe(2);
    expect(bom.lineItems[1].category).toBe("battery");
    expect(bom.lineItems[1].quantity).toBe(24);
    expect(bom.lineItems[2].category).toBe("shelf");
    expect(bom.lineItems[2].quantity).toBe(6);
  });

  it("should return empty lineItems for scene with 0 cabinets", () => {
    const scene = makeScene(0, 0);
    const bom = generateBom(scene);

    expect(bom.lineItems).toHaveLength(0);
    expect(bom.totalCabinets).toBe(0);
    expect(bom.totalBatteries).toBe(0);
    expect(bom.totalShelves).toBe(0);
    expect(bom.totalFootprintM2).toBe(0);
  });

  it("should compute correct footprint in m²", () => {
    const scene = makeScene(2, 12);
    const bom = generateBom(scene);
    // 0.8m × 0.6m = 0.48 m² per cabinet × 2 = 0.96 m²
    expect(bom.totalFootprintM2).toBeCloseTo(0.96, 2);
  });

  it("should handle single-cabinet scene", () => {
    const scene = makeScene(1, 8);
    const bom = generateBom(scene);

    expect(bom.totalCabinets).toBe(1);
    expect(bom.totalBatteries).toBe(8);
    expect(bom.totalShelves).toBe(3);
    expect(bom.lineItems[0].model).toBe("Telecom-48V");
    expect(bom.lineItems[1].model).toBe("MR2-600-MAX");
  });

  it("should display dimensions in mm (converted from meters)", () => {
    const scene = makeScene(1, 4);
    const bom = generateBom(scene);

    // Cabinet: 0.8m × 0.6m × 2.1m → "800 × 600 × 2100 mm"
    expect(bom.lineItems[0].dimensions).toBe("800 × 600 × 2100 mm");
    // Battery: 0.187m × 0.158m × 0.345m → "187 × 158 × 345 mm"
    expect(bom.lineItems[1].dimensions).toBe("187 × 158 × 345 mm");
  });

  it("should return null weight (not available in model)", () => {
    const scene = makeScene(1, 4);
    const bom = generateBom(scene);

    expect(bom.totalWeightKg).toBeNull();
    for (const item of bom.lineItems) {
      expect(item.weightKg).toBeNull();
    }
  });

  it("should use cabinet_type and battery name from BatterySystemData", () => {
    const bsd = makeBSD({ cabinetType: "Outdoor-NEMA-3R", batteryName: "Saft-SBM-220" });
    const scene: SceneData = {
      room: { length: 3, width: 3, height: 3 },
      cabinets: [{
        kind: "cabinet",
        position: { x: 0, y: 0, z: 0 }, rotation: 0, data: bsd,
        isCompliant: true, violations: [], rackId: "r0", batteryCount: 6,
      }],
      roomAnalysis: {} as SceneData["roomAnalysis"],
      bestCandidateId: "c1",
    };
    const bom = generateBom(scene);
    expect(bom.lineItems[0].model).toBe("Outdoor-NEMA-3R");
    expect(bom.lineItems[1].model).toBe("Saft-SBM-220");
  });

  it("should expose battery and cabinet model in the new model field", () => {
    const scene = makeScene(1, 8);
    const bom = generateBom(scene);

    expect(bom.lineItems[0].model).toBe("Telecom-48V");
    expect(bom.lineItems[1].model).toBe("MR2-600-MAX");
  });

  it("should set shelf model to em-dash placeholder", () => {
    const scene = makeScene(1, 8);
    const bom = generateBom(scene);

    expect(bom.lineItems[2].model).toBe("—");
  });

  it("should populate battery weight and total when per-unit weight is provided", () => {
    const scene = makeScene(2, 12);
    const bom = generateBom(scene, 25.5);

    // Battery line item carries the per-unit weight
    expect(bom.lineItems[1].weightKg).toBe(25.5);
    // Total = per-unit × total batteries (24)
    expect(bom.totalWeightKg).toBeCloseTo(25.5 * 24, 6);
    // Cabinet and shelf have no weight data source
    expect(bom.lineItems[0].weightKg).toBeNull();
    expect(bom.lineItems[2].weightKg).toBeNull();
  });

  it("should keep all weights null when weight is null or omitted (back-compat)", () => {
    const scene = makeScene(1, 4);

    for (const bom of [generateBom(scene, null), generateBom(scene)]) {
      expect(bom.totalWeightKg).toBeNull();
      expect(bom.lineItems[1].weightKg).toBeNull();
    }
  });

  it("should return null total weight for empty scene even when weight is provided", () => {
    const scene = makeScene(0, 0);
    const bom = generateBom(scene, 25.5);

    expect(bom.totalWeightKg).toBeNull();
    expect(bom.lineItems).toHaveLength(0);
  });
});

describe("generateBom — rack scenes (EBATT-302 Sprint 1)", () => {
  it("should emit 4 line items in order frame/battery/shelf/seismic-kit for a 3-tier 2-rack scene", () => {
    const bom = generateBom(makeRackScene());

    expect(bom.lineItems).toHaveLength(4);
    expect(bom.lineItems.map((i) => i.category)).toEqual([
      "frame",
      "battery",
      "shelf",
      "seismic-kit",
    ]);
    const [frame, battery, shelf, seismic] = bom.lineItems;
    expect(frame.model).toBe("EnerSys UBC-4 Rack");
    expect(frame.description).toBe("Open-frame rack, 3-tier");
    expect(frame.quantity).toBe(2);
    // Pseudo-template dims === frame outer dims (makeScene's cabinet dims).
    expect(frame.dimensions).toBe("800 × 600 × 2100 mm");
    expect(battery.quantity).toBe(20);
    expect(shelf.description).toBe("Rack tier deck (3 per rack)");
    expect(shelf.quantity).toBe(6); // 3 tiers × 2 racks
    expect(shelf.model).toBe("—");
    expect(seismic.model).toBe("UBC Zone 4");
    expect(seismic.description).toBe(
      "Seismic anchor kit — anchorage design by others",
    );
    expect(seismic.quantity).toBe(2);
    expect(bom.totalCabinets).toBe(2);
    expect(bom.totalBatteries).toBe(20);
    expect(bom.totalShelves).toBe(6);
  });

  it("should include frame steel in totalWeightKg when battery weight is known, frame-only when not", () => {
    const withBatteryWeight = generateBom(makeRackScene(), 25);
    expect(withBatteryWeight.lineItems[0].weightKg).toBe(85);
    expect(withBatteryWeight.totalWeightKg).toBe(25 * 20 + 85 * 2); // 670

    const frameOnly = generateBom(makeRackScene());
    expect(frameOnly.totalWeightKg).toBe(85 * 2); // 170
  });

  it("should keep the seismic-kit line with em-dash model when seismicRating is null", () => {
    const bom = generateBom(makeRackScene({ seismicRating: null }));

    const seismic = bom.lineItems[3];
    expect(seismic.category).toBe("seismic-kit");
    expect(seismic.model).toBe("—");
    expect(seismic.quantity).toBe(2);
  });

  it("should fall back to batteries-only total when frameWeightKg is null", () => {
    const scene = makeRackScene({ frameWeightKg: null });

    const bom = generateBom(scene, 25);
    expect(bom.lineItems[0].weightKg).toBeNull();
    expect(bom.totalWeightKg).toBe(25 * 20); // 500 — no frame steel

    // Neither weight known → null (same algebra as cabinet mode).
    expect(generateBom(scene).totalWeightKg).toBeNull();
  });

  it("should keep cabinet-mode output deep-equal to the pre-change capture (byte-identity regression pin)", () => {
    // Literals captured by executing the UNMODIFIED (pre-EBATT-302)
    // generateBom against makeScene(2, 12) — the cabinet path must never
    // change shape or values because of the rack branch.
    expect(generateBom(makeScene(2, 12), 25.5)).toEqual({
      lineItems: [
        { category: "cabinet", model: "Telecom-48V", description: "Battery cabinet/rack",
          quantity: 2, dimensions: "800 × 600 × 2100 mm", weightKg: null },
        { category: "battery", model: "MR2-600-MAX", description: "Battery module",
          quantity: 24, dimensions: "187 × 158 × 345 mm", weightKg: 25.5 },
        { category: "shelf", model: "—", description: "Mounting shelf (3 per cabinet)",
          quantity: 6, dimensions: null, weightKg: null },
      ],
      totalCabinets: 2, totalBatteries: 24, totalShelves: 6,
      totalFootprintM2: 0.96, totalWeightKg: 612,
    });
    expect(generateBom(makeScene(2, 12))).toEqual({
      lineItems: [
        { category: "cabinet", model: "Telecom-48V", description: "Battery cabinet/rack",
          quantity: 2, dimensions: "800 × 600 × 2100 mm", weightKg: null },
        { category: "battery", model: "MR2-600-MAX", description: "Battery module",
          quantity: 24, dimensions: "187 × 158 × 345 mm", weightKg: null },
        { category: "shelf", model: "—", description: "Mounting shelf (3 per cabinet)",
          quantity: 6, dimensions: null, weightKg: null },
      ],
      totalCabinets: 2, totalBatteries: 24, totalShelves: 6,
      totalFootprintM2: 0.96, totalWeightKg: null,
    });
  });

  it("should flow rack line items through bomToCsv with one RFC-4180 row per category", () => {
    const csv = bomToCsv(generateBom(makeRackScene(), 25));

    const lines = csv.split("\n");
    // 1 header + 4 rows + 1 blank + 4 footer = 10
    expect(lines).toHaveLength(10);
    expect(lines[1].split(",")[0]).toBe("frame");
    expect(lines[2].split(",")[0]).toBe("battery");
    expect(lines[3].split(",")[0]).toBe("shelf");
    expect(lines[4].split(",")[0]).toBe("seismic-kit");
    // The seismic description contains no comma — stays unquoted.
    expect(lines[4]).toContain(
      "Seismic anchor kit — anchorage design by others",
    );
    expect(lines[6]).toContain("Total Cabinets,2");
    expect(lines[7]).toContain("Total Batteries,20");
    expect(lines[8]).toContain("Total Shelves,6");
  });
});

describe("bomToCsv", () => {
  it("should produce valid CSV with headers, rows, and footer", () => {
    const scene = makeScene(1, 8);
    const bom = generateBom(scene);
    const csv = bomToCsv(bom);

    const lines = csv.split("\n");
    expect(lines[0]).toBe("Category,Model,Description,Quantity,Dimensions,Weight (kg)");
    expect(lines[0]).toContain(",Model,");
    expect(lines).toHaveLength(9); // 1 header + 3 rows + 1 blank + 4 footer
    expect(lines[1]).toContain("cabinet");
    expect(lines[2]).toContain("battery");
    expect(lines[3]).toContain("shelf");
    expect(lines[5]).toContain("Total Cabinets,1");
    expect(lines[6]).toContain("Total Batteries,8");
  });

  it("should handle descriptions containing commas (RFC 4180)", () => {
    const bsd = makeBSD({ cabinetType: "Cabinet, Model A" });
    const scene: SceneData = {
      room: { length: 3, width: 3, height: 3 },
      cabinets: [{
        kind: "cabinet",
        position: { x: 0, y: 0, z: 0 }, rotation: 0, data: bsd,
        isCompliant: true, violations: [], rackId: "r0", batteryCount: 4,
      }],
      roomAnalysis: {} as SceneData["roomAnalysis"],
      bestCandidateId: "c1",
    };
    const csv = bomToCsv(generateBom(scene));
    // Comma in description should be double-quoted
    expect(csv).toContain('"Cabinet, Model A"');
  });

  it("should render per-unit battery weight in the Weight column when provided", () => {
    const scene = makeScene(1, 8);
    const csv = bomToCsv(generateBom(scene, 25.5));

    const batteryRow = csv.split("\n").find((line) => line.startsWith("battery"));
    expect(batteryRow).toBeDefined();
    expect(batteryRow!.split(",").pop()).toBe("25.5");
  });

  it("should render N/A in the Weight column when weight is omitted", () => {
    const scene = makeScene(1, 8);
    const csv = bomToCsv(generateBom(scene));

    const batteryRow = csv.split("\n").find((line) => line.startsWith("battery"));
    expect(batteryRow).toBeDefined();
    expect(batteryRow!.split(",").pop()).toBe("N/A");
  });

  it("should produce empty CSV for empty BOM", () => {
    const scene = makeScene(0, 0);
    const csv = bomToCsv(generateBom(scene));
    const lines = csv.split("\n");
    // Header + blank + 4 footer lines = 6
    expect(lines[0]).toBe("Category,Model,Description,Quantity,Dimensions,Weight (kg)");
    expect(lines).toHaveLength(6);
  });

  // EBATT-719 Sprint 4 (spec §4.7): the optional second parameter appends the caveat only
  // while the status is not verified; absent keeps the CSV byte-identical.
  it("should be byte-identical without a status, with null and with verified", () => {
    const bom = generateBom(makeScene(1, 8));
    const plain = bomToCsv(bom);
    expect(bomToCsv(bom, null)).toBe(plain);
    expect(bomToCsv(bom, "verified")).toBe(plain);
    expect(plain.split("\n")).toHaveLength(9); // 1 header + 3 rows + 1 blank + 4 footer
  });

  it("should end with a blank line and the caveat for an unreviewed battery", () => {
    const bom = generateBom(makeScene(1, 8));
    const lines = bomToCsv(bom, "unreviewed").split("\n");
    expect(lines).toHaveLength(11);
    expect(lines[10]).toBe(
      "Battery data review status: unreviewed - verify against the manufacturer datasheet",
    );
    expect(lines[9]).toBe("");
  });

  it("should print 'not available' when the status could not be read", () => {
    const bom = generateBom(makeScene(1, 8));
    expect(bomToCsv(bom, "unavailable")).toContain("Battery data review status: not available -");
  });
});
