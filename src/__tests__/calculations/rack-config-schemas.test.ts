/**
 * EBATT-298 Sprint 1: rack-config shared contracts.
 * Modules under test are pure (no server-only, no D1) — nothing is mocked.
 * Fixture values from migration 0062 seed row `cab-sub-cd-rack-2t1r`.
 */
import { describe, expect, it } from "vitest";

import type { CabinetRow } from "@/lib/cabinets/types";
import { rackFrameFromCabinetRow } from "@/lib/calculations/shared/rack-config-types";
import {
  SEISMIC_RANK,
  rackOptimizeInputSchema,
} from "@/lib/calculations/shared/rack-config-schemas";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

/** Migration 0062 row `cab-sub-cd-rack-2t1r`; nullable extras neutral-valid. */
function makeRackRow(overrides: Partial<CabinetRow> = {}): CabinetRow {
  return {
    id: "cab-sub-cd-rack-2t1r",
    name: "C&D 2-Tier 1-Row Battery Rack",
    category: "substation",
    width_mm: 1830,
    height_mm: 1070,
    depth_mm: 560,
    wall_thickness_mm: 0,
    door_type: "front_access",
    nema_rating: null,
    description: null,
    sort_order: 43,
    created_at: "2026-07-06T00:00:00Z",
    compartments: 1,
    divider_thickness_mm: 0,
    manufacturer_id: null,
    ip_rating: null,
    weight_capacity_per_shelf_kg: null,
    max_total_load_kg: 1800,
    internal_width_mm: null,
    internal_depth_mm: null,
    internal_height_mm: null,
    plinth_height_mm: 0,
    top_vent_height_mm: 0,
    electronics_height_mm: 0,
    door_config: "front_access",
    mounting_type: "floor_standing",
    is_open_frame: 1,
    tier_count: 2,
    tier_spacing_mm: 460,
    tier_depth_positions: "[1,1]",
    seismic_rating: "UBC Zone 2",
    max_load_per_tier_kg: 900,
    frame_material: "powder_coated_steel",
    frame_weight_kg: 68,
    review_status: "unreviewed",
    ...overrides,
  };
}

/** §8.A J1-shaped payload: 55 × 2 V cells × 2 strings. */
const J1_PAYLOAD = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
};

describe("rackFrameFromCabinetRow", () => {
  it("should decode a complete open-frame row into a RackFrameInput with all fields mapped", () => {
    expect(rackFrameFromCabinetRow(makeRackRow())).toEqual({
      id: "cab-sub-cd-rack-2t1r",
      name: "C&D 2-Tier 1-Row Battery Rack",
      widthMm: 1830,
      heightMm: 1070,
      depthMm: 560,
      tierCount: 2,
      tierSpacingMm: 460,
      tierDepthPositions: [1, 1],
      seismicRating: "UBC Zone 2",
      maxLoadPerTierKg: 900,
      frameWeightKg: 68,
      reviewStatus: "unreviewed",
    });
  });

  it("should return null when the row is not open-frame (is_open_frame: 0)", () => {
    expect(rackFrameFromCabinetRow(makeRackRow({ is_open_frame: 0 }))).toBeNull();
  });

  it("should return null when tier_count is null", () => {
    expect(rackFrameFromCabinetRow(makeRackRow({ tier_count: null }))).toBeNull();
  });

  it("should return null when tier_spacing_mm is null", () => {
    expect(rackFrameFromCabinetRow(makeRackRow({ tier_spacing_mm: null }))).toBeNull();
  });

  it("should return null when frame_weight_kg is null", () => {
    expect(rackFrameFromCabinetRow(makeRackRow({ frame_weight_kg: null }))).toBeNull();
  });

  it("should return null when tier_depth_positions length disagrees with tier_count (shared decoder delegation)", () => {
    expect(
      rackFrameFromCabinetRow(makeRackRow({ tier_depth_positions: "[1,1,1]" })),
    ).toBeNull();
  });

  it("should NOT null on review_status 'unreviewed' — decodes and carries it through", () => {
    const decoded = rackFrameFromCabinetRow(makeRackRow({ review_status: "unreviewed" }));
    expect(decoded).not.toBeNull();
    expect(decoded?.reviewStatus).toBe("unreviewed");
  });
});

describe("rackOptimizeInputSchema", () => {
  it("should accept the §8.A J1 payload", () => {
    const result = rackOptimizeInputSchema.safeParse(J1_PAYLOAD);
    expect(result.success).toBe(true);
  });

  it("should reject a payload missing battery.weightKg (null-weight rule)", () => {
    const { weightKg: _omitted, ...batteryNoWeight } = J1_PAYLOAD.battery;
    const result = rackOptimizeInputSchema.safeParse({
      ...J1_PAYLOAD,
      battery: batteryNoWeight,
    });
    expect(result.success).toBe(false);
  });

  it("should reject battery.count of 0", () => {
    const result = rackOptimizeInputSchema.safeParse({
      ...J1_PAYLOAD,
      battery: { ...J1_PAYLOAD.battery, count: 0 },
    });
    expect(result.success).toBe(false);
  });

  it("should reject battery.count above MAX_DESIGN_BATTERY_COUNT", () => {
    const result = rackOptimizeInputSchema.safeParse({
      ...J1_PAYLOAD,
      battery: { ...J1_PAYLOAD.battery, count: MAX_DESIGN_BATTERY_COUNT + 1 },
    });
    expect(result.success).toBe(false);
  });

  it("should reject an unknown seismicRequirement class ('Zone 9')", () => {
    const result = rackOptimizeInputSchema.safeParse({
      ...J1_PAYLOAD,
      seismicRequirement: "Zone 9",
    });
    expect(result.success).toBe(false);
  });

  it("should reject weights.compliance above 1", () => {
    const result = rackOptimizeInputSchema.safeParse({
      ...J1_PAYLOAD,
      weights: { compliance: 1.5 },
    });
    expect(result.success).toBe(false);
  });
});

describe("SEISMIC_RANK", () => {
  it("should rank 'UBC Zone 4' and 'IEEE 693 High' both as 4", () => {
    expect(SEISMIC_RANK["UBC Zone 4"]).toBe(4);
    expect(SEISMIC_RANK["IEEE 693 High"]).toBe(4);
  });

  it("should rank 'IEEE 693 Low' as 1", () => {
    expect(SEISMIC_RANK["IEEE 693 Low"]).toBe(1);
  });
});
