// @vitest-environment jsdom
/**
 * EBATT-301 Sprint 1 — rack-mode pure client core golden tests (spec §5-Sprint-1).
 *
 * The 8 spec cases over the J1 fixture (battery 210×175×260 mm @ 25 kg,
 * count 110, room 8×6×3 m). Case 4 asserts against the REAL
 * rackOptimizeInputSchema (plan P2 — client-safe module, strictly stronger
 * than a hand-mirror of the bounds). Case 5 additionally pins the P3 label
 * template (same fixture). Case 6 asserts genuine key ABSENCE, not undefined.
 */
import { describe, expect, it } from "vitest";

import { rackOptimizeInputSchema } from "@/lib/calculations/shared/rack-config-schemas";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { CabinetRow } from "@/lib/cabinets/types";
import {
  buildRackOptimizeBody,
  deriveRackSpatialInputs,
  filterConfigs,
  formatPruneSummary,
  formatRackConfigLabel,
  validateRackDesignForm,
  type ValidatedRackInputs,
} from "../rack-mode";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";

// Exact user-facing strings (spec §4.2).
const NO_WEIGHT_ERROR =
  "Open-rack design needs a battery weight (kg) — pick a battery with a datasheet weight or enter one.";
const WEIGHT_BOUND_ERROR = "Battery weight must be 1000 kg or less.";

/** J1 journey fixture (spec §3 / §8.A): 110 × 25 kg batteries in an 8×6×3 m room. */
const J1_FORM: FormState = {
  ...INITIAL_FORM,
  roomLength: "8",
  roomWidth: "6",
  roomHeight: "3",
  batteryWidth: "210",
  batteryDepth: "175",
  batteryHeight: "260",
  batteryCount: "110",
  batteryWeightKg: "25",
};

const J1_INPUTS: ValidatedRackInputs = {
  roomLength: 8,
  roomWidth: 6,
  roomHeight: 3,
  batteryWidthMm: 210,
  batteryDepthMm: 175,
  batteryHeightMm: 260,
  batteryCount: 110,
  batteryWeightKg: 25,
};

function makeConfig(overrides: Partial<RackConfigCandidate> = {}): RackConfigCandidate {
  return {
    id: "rack-config-1",
    frameId: "frame-cd-3t",
    frameName: "C&D",
    tierCount: 3,
    tierSpacingMm: 450,
    tierDepthPositions: [1, 1, 1],
    unitsAlongLength: 10,
    perTierCapacity: [10, 10, 10],
    rackCapacity: 30,
    racksNeeded: 4,
    totalCapacity: 120,
    unusedPositions: 10,
    perTierLoadKg: 250,
    totalWeightKg: 3090,
    footprint: { rackWidthM: 0.62, rackDepthM: 0.55, totalAreaM2: 1.364 },
    floorLoadingKgM2: 2450,
    seismicRating: "UBC Zone 4",
    reviewStatus: "unreviewed",
    scores: { footprint: 0.9, accessibility: 0.8, compliance: 0.85, seismic: 1, composite: 0.87 },
    ...overrides,
  };
}

function makeFrame(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "frame-cd-3t",
    name: "C&D",
    category: "substation",
    width_mm: 620,
    height_mm: 1600,
    depth_mm: 550,
    wall_thickness_mm: 0,
    door_type: "front_access",
    nema_rating: null,
    description: null,
    sort_order: 0,
    created_at: "2026-07-01T00:00:00Z",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: null,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 100,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "front_access",
    mounting_type: "floor_standing",
    is_open_frame: 1,
    tier_count: 3,
    tier_spacing_mm: 450,
    tier_depth_positions: "[1,1,1]",
    seismic_rating: "UBC Zone 4",
    max_load_per_tier_kg: 300,
    frame_material: "steel",
    frame_weight_kg: 85,
    review_status: "unreviewed",
    ...overrides,
  };
}

describe("validateRackDesignForm (spec §5-S1 cases 1–3)", () => {
  it("case 1: accepts the J1 form and returns batteryWeightKg === 25", () => {
    const v = validateRackDesignForm(J1_FORM);
    expect(v).toEqual({ ok: true, inputs: J1_INPUTS });
    if (v.ok) expect(v.inputs.batteryWeightKg).toBe(25);
  });

  it('case 2: rejects ""/"0"/"-3" with the exact no-weight message and "1200" with the bound message', () => {
    for (const bad of ["", "0", "-3"]) {
      expect(validateRackDesignForm({ ...J1_FORM, batteryWeightKg: bad })).toEqual({
        ok: false,
        error: NO_WEIGHT_ERROR,
      });
    }
    expect(validateRackDesignForm({ ...J1_FORM, batteryWeightKg: "1200" })).toEqual({
      ok: false,
      error: WEIGHT_BOUND_ERROR,
    });
  });

  it('case 3: seismicRequirement "UBC Zone 4" passes through typed; "" maps to undefined', () => {
    const withSeismic = validateRackDesignForm({ ...J1_FORM, seismicRequirement: "UBC Zone 4" });
    expect(withSeismic.ok && withSeismic.inputs.seismicRequirement).toBe("UBC Zone 4");
    const withoutSeismic = validateRackDesignForm(J1_FORM);
    expect(withoutSeismic.ok && withoutSeismic.inputs.seismicRequirement).toBeUndefined();
  });
});

describe("buildRackOptimizeBody (spec §5-S1 case 4)", () => {
  it("case 4: output parses against the real rackOptimizeInputSchema and carries exactly the three SectorWeights keys", () => {
    const v = validateRackDesignForm({ ...J1_FORM, seismicRequirement: "UBC Zone 4" });
    if (!v.ok) throw new Error("J1 fixture must validate");
    const body = buildRackOptimizeBody(v.inputs, 110, "balanced");
    expect(rackOptimizeInputSchema.safeParse(body).success).toBe(true);
    expect(Object.keys(body.weights as Record<string, unknown>).sort()).toEqual([
      "accessibility",
      "compliance",
      "spaceUtilization",
    ]);
    // Omitted-when-undefined: no seismic selection ⇒ key genuinely absent.
    const noSeismic = validateRackDesignForm(J1_FORM);
    if (!noSeismic.ok) throw new Error("J1 fixture must validate");
    const bodyNoSeismic = buildRackOptimizeBody(noSeismic.inputs, 110, "balanced");
    expect("seismicRequirement" in bodyNoSeismic).toBe(false);
    expect(rackOptimizeInputSchema.safeParse(bodyNoSeismic).success).toBe(true);
  });
});

describe("deriveRackSpatialInputs (spec §5-S1 cases 5–6)", () => {
  it("case 5: J1 + a 4-rack config → racksNeeded count, footprint meters, agreed loaded-rack weight; label matches P3", () => {
    const config = makeConfig();
    const frame = makeFrame();
    const result = deriveRackSpatialInputs(config, frame, J1_INPUTS, 110, "balanced");
    expect(result).toEqual({
      room: { length: 8, width: 6, height: 3 },
      batteryWidth: 0.62,
      batteryDepth: 0.55,
      batteryHeight: 1.6,
      batteryCount: 4,
      systemVoltage: 110,
      sectorPreset: "balanced",
      // min(rackCapacity 30, count 110) * 25 kg + frame 85 kg
      unitWeightKg: 30 * 25 + 85,
    });
    expect(formatRackConfigLabel(config)).toBe("C&D 3-tier × 4 racks — cap 120, 87%");
  });

  it("case 6: unitWeightKg key genuinely absent when the computed weight exceeds 50 000 kg", () => {
    // 500 kg × capacity 120 (count 150 ≥ capacity) + frame 85 = 60 085 > 50 000.
    const config = makeConfig({ rackCapacity: 120, perTierCapacity: [40, 40, 40], totalCapacity: 240, racksNeeded: 2 });
    const inputs: ValidatedRackInputs = { ...J1_INPUTS, batteryCount: 150, batteryWeightKg: 500 };
    const result = deriveRackSpatialInputs(config, makeFrame(), inputs, 110, "balanced");
    expect("unitWeightKg" in result).toBe(false);
  });
});

describe("filterConfigs (spec §5-S1 case 7)", () => {
  it('case 7: "" is identity; a known frameId filters; an unknown frameId → []', () => {
    const candidates = [makeConfig(), makeConfig({ id: "rack-config-2", frameId: "frame-other" })];
    expect(filterConfigs(candidates, "")).toBe(candidates);
    expect(filterConfigs(candidates, "frame-other").map((c) => c.id)).toEqual(["rack-config-2"]);
    expect(filterConfigs(candidates, "frame-nope")).toEqual([]);
  });
});

describe("formatPruneSummary (spec §5-S1 case 8)", () => {
  it("case 8: renders counts sorted lexicographically by reason; empty pruned → no parenthetical", () => {
    expect(
      formatPruneSummary({
        framesConsidered: 14,
        framesFeasible: 0,
        pruned: { tier_ventilation: 8, seismic: 6 },
      }),
    ).toBe("0 feasible of 14 frames (seismic ×6, tier_ventilation ×8)");
    expect(formatPruneSummary({ framesConsidered: 14, framesFeasible: 3, pruned: {} })).toBe(
      "3 feasible of 14 frames",
    );
  });
});
