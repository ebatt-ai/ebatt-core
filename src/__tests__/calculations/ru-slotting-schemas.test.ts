/**
 * EBATT-582 Sprint 1: RU-slotting shared contracts, house rack profiles, route-body Zod.
 * Modules under test are pure (no server-only, no D1) — nothing is mocked.
 * Component ids are the PRD §4.1 worked-template fixture rows (G1 shape).
 */
import { describe, expect, it } from "vitest";

import { MAX_IDS_PER_LOOKUP } from "@/lib/components/queries";
import {
  EQUIPMENT_RACK_PROFILE_IDS,
  EQUIPMENT_RACK_PROFILES,
  rackSlotCentreM,
} from "@/lib/calculations/shared/equipment-rack-profiles";
import {
  ruSlottingBodySchema,
  ruSlottingComponentIds,
} from "@/lib/calculations/shared/ru-slotting-schemas";
import { RU_MM } from "@/lib/calculations/shared/ru-slotting-types";

const DERIVED = {
  rectificationKw: 6,
  voltageDc: 48,
  redundancy: "n+1",
  moduleComponentId: "eltek-flatpack2-48-2000-he",
  subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
};

/** G1-shaped body: wall cabinet, explicit mccb + meter, derived 6 kW / 48 V / n+1. */
function g1Body(): Record<string, unknown> {
  return {
    profileIds: ["wall-12u-600"],
    demand: {
      explicit: [
        { componentId: "generic-mccb-panel-2u-125a", quantity: 1 },
        { componentId: "generic-meter-panel-1u", quantity: 1 },
      ],
      derived: { ...DERIVED },
    },
  };
}

function withDemand(demand: Record<string, unknown>): Record<string, unknown> {
  return { ...g1Body(), demand };
}

function explicitEntries(n: number): { componentId: string; quantity: number }[] {
  return Array.from({ length: n }, (_, i) => ({ componentId: `panel-${String(i).padStart(2, "0")}`, quantity: 1 }));
}

function issuePaths(body: unknown): PropertyKey[][] {
  const r = ruSlottingBodySchema.safeParse(body);
  return r.success ? [] : r.error.issues.map((i) => i.path);
}

function unrecognizedKeyPaths(body: unknown): PropertyKey[][] {
  const r = ruSlottingBodySchema.safeParse(body);
  if (r.success) return [];
  return r.error.issues.filter((i) => i.code === "unrecognized_keys").map((i) => i.path);
}

const parses = (body: unknown): boolean => ruSlottingBodySchema.safeParse(body).success;

describe("EQUIPMENT_RACK_PROFILES (D2 house profiles)", () => {
  it("should list the profiles in house order matching EQUIPMENT_RACK_PROFILE_IDS", () => {
    expect(EQUIPMENT_RACK_PROFILES.map((p) => p.id)).toEqual([...EQUIPMENT_RACK_PROFILE_IDS]);
  });

  it("should carry the D2 table dimensions, load and heat budget per profile", () => {
    const rows = EQUIPMENT_RACK_PROFILES.map((p) => [p.usableRu, p.widthMm, p.depthMm, p.maxLoadKg, p.heatBudgetW]);
    expect(rows).toEqual([
      [12, 600, 450, 60, 600],
      [24, 600, 500, 300, 1500],
      [42, 600, 700, 600, 3000],
    ]);
  });

  it("should derive heightMm as usableRu × RU_MM + plinthMm + topMm to 0.1 mm", () => {
    for (const p of EQUIPMENT_RACK_PROFILES) {
      expect(p.heightMm).toBeCloseTo(p.usableRu * RU_MM + p.plinthMm + p.topMm, 1);
      expect(p.topMm).toBe(50);
    }
    expect(EQUIPMENT_RACK_PROFILES.map((p) => p.plinthMm)).toEqual([1300, 100, 100]);
    expect(EQUIPMENT_RACK_PROFILES.map((p) => p.heightMm)).toEqual([1883.4, 1216.8, 2016.9]);
  });

  it("should place a slot centre above the floor including the wall mounting height", () => {
    const wall = EQUIPMENT_RACK_PROFILES[0];
    expect(rackSlotCentreM(wall, 7, 1)).toBeCloseTo(1.5889, 4);
    expect(rackSlotCentreM(wall, 12, 1)).toBeCloseTo(1.8112, 4);
  });
});

describe("ruSlottingBodySchema", () => {
  it("should accept a G1-shaped body", () => {
    expect(parses(g1Body())).toBe(true);
  });

  it("should default explicit to [] when only derived is given", () => {
    const r = ruSlottingBodySchema.safeParse(withDemand({ derived: { ...DERIVED } }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.demand.explicit).toEqual([]);
  });

  it("should reject an unknown profile id and an empty profileIds array", () => {
    expect(parses({ ...g1Body(), profileIds: ["rack-99u"] })).toBe(false);
    expect(parses({ ...g1Body(), profileIds: [] })).toBe(false);
  });

  it("should reject more than 20 explicit entries and out-of-range quantities", () => {
    expect(parses(withDemand({ explicit: explicitEntries(20) }))).toBe(true);
    expect(parses(withDemand({ explicit: explicitEntries(21) }))).toBe(false);
    for (const quantity of [0, 11, 1.5]) {
      expect(parses(withDemand({ explicit: [{ componentId: "generic-meter-panel-1u", quantity }] }))).toBe(false);
    }
  });

  it("should reject a duplicate componentId at demand.explicit", () => {
    const dup = { componentId: "generic-meter-panel-1u", quantity: 1 };
    expect(issuePaths(withDemand({ explicit: [dup, { ...dup, quantity: 2 }] }))).toEqual([["demand", "explicit"]]);
  });

  it("should reject out-of-range derived kW, voltage and redundancy", () => {
    const bad = [
      { rectificationKw: 0 }, { rectificationKw: 200.5 },
      { voltageDc: 48.5 }, { voltageDc: 401 },
      { redundancy: "2n" },
    ];
    for (const patch of bad) {
      expect(parses(withDemand({ derived: { ...DERIVED, ...patch } }))).toBe(false);
    }
  });

  it("should reject a demand with no explicit entries and no derived block at demand.explicit", () => {
    expect(issuePaths(withDemand({ explicit: [] }))).toEqual([["demand", "explicit"]]);
  });

  it("should reject unknown keys at the top level, in demand, in derived and in rules", () => {
    expect(unrecognizedKeyPaths({ ...g1Body(), extra: 1 })).toEqual([[]]);
    expect(unrecognizedKeyPaths(withDemand({ derived: { ...DERIVED }, extra: 1 }))).toEqual([["demand"]]);
    expect(unrecognizedKeyPaths(withDemand({ derived: { ...DERIVED, extra: 1 } }))).toEqual([["demand", "derived"]]);
    expect(unrecognizedKeyPaths({ ...g1Body(), rules: { extra: 1 } })).toEqual([["rules"]]);
  });

  it("should bound maxCandidates to integers 1..20 and meterEyeLevelM to (0, 2.5]", () => {
    for (const maxCandidates of [0, 21, 2.5]) expect(parses({ ...g1Body(), maxCandidates })).toBe(false);
    expect(parses({ ...g1Body(), maxCandidates: 20 })).toBe(true);
    for (const meterEyeLevelM of [0, 2.6]) expect(parses({ ...g1Body(), rules: { meterEyeLevelM } })).toBe(false);
  });
});

describe("ruSlottingComponentIds", () => {
  it("should return distinct ids in code-unit order including both derived ids", () => {
    const body = ruSlottingBodySchema.parse(withDemand({
      explicit: [{ componentId: "a", quantity: 1 }, { componentId: "B", quantity: 2 }],
      derived: { ...DERIVED, moduleComponentId: "Z-mod", subrackComponentId: "B" },
    }));
    // Code-unit order puts uppercase first; localeCompare would give a, B, Z-mod.
    expect(ruSlottingComponentIds(body)).toEqual(["B", "Z-mod", "a"]);
  });

  it("should keep a maximal body within MAX_IDS_PER_LOOKUP", () => {
    const body = ruSlottingBodySchema.parse(withDemand({ explicit: explicitEntries(20), derived: { ...DERIVED } }));
    const ids = ruSlottingComponentIds(body);
    expect(ids).toHaveLength(22);
    expect(ids.length).toBeLessThanOrEqual(MAX_IDS_PER_LOOKUP);
  });
});
