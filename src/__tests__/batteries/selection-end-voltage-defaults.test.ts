/**
 * EBATT-443 Sprint 1 — the battery selection end-voltage defaults are a DERIVED
 * view of ADR-019's adjudicated table, not a fourth independently-authored one.
 *
 * Before this spec `DEFAULT_END_VOLTAGE` was hand-written and two of its four
 * rows contradicted ADR-019: VRLA at 1.75 (ruling (a) says 1.85, and makes no
 * VRLA/VLA distinction) and LiFePO4 at 2.50 (ruling (a.2)'s absolute
 * permanent-damage floor, shipped as if it were the recommendation of 2.80).
 * No test pinned it. These are those pins.
 */
import { describe, it, expect } from "vitest";
import {
  DEFAULT_END_VOLTAGE,
  defaultEndVoltageFor,
} from "@/lib/batteries/selection-schemas";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";
import { DEFAULT_EODV_VPC } from "@/lib/calculations/shared/voltage-tables";

describe("EBATT-443: DEFAULT_END_VOLTAGE derives from DEFAULT_EODV_VPC", () => {
  it("mirrors DEFAULT_EODV_VPC row for row (anti-drift)", () => {
    // Whole-object toEqual against an explicitly-built expectation, NOT
    // toMatchObject/toContain/spot-checks — a dropped row must fail here.
    expect(DEFAULT_END_VOLTAGE).toEqual({
      VRLA: DEFAULT_EODV_VPC.vrla,
      VLA: DEFAULT_EODV_VPC.vla,
      LiFePO4: DEFAULT_EODV_VPC.lithium,
      NiCd: DEFAULT_EODV_VPC.nicad,
    });
  });

  it("defaults VRLA to 1.85 and does not distinguish it from VLA", () => {
    // ADR-019 (a): "Default: 1.85 V/cell", lead-acid, with no VRLA/VLA split.
    // The pre-EBATT-443 table disagreed with itself on exactly this row.
    expect(DEFAULT_END_VOLTAGE.VRLA).toBe(1.85);
    expect(DEFAULT_END_VOLTAGE.VRLA).toBe(DEFAULT_END_VOLTAGE.VLA);
  });

  it("defaults LiFePO4 to the 2.80 recommendation, not the 2.50 damage floor", () => {
    expect(DEFAULT_END_VOLTAGE.LiFePO4).toBe(2.8);
    // 2.50 is ADR-019 (a.2)'s ABSOLUTE FLOOR — "Below 2.50 causes cathode
    // degradation and permanent damage" — never a default. This negative leg is
    // the one that catches a revert to the pre-EBATT-443 value.
    expect(DEFAULT_END_VOLTAGE.LiFePO4).not.toBe(2.5);
  });

  it("is total over BATTERY_CHEMISTRIES", () => {
    // Totality is what makes the removed `?? 1.75` fallback unreachable.
    // Both sides sorted: BATTERY_CHEMISTRIES declares as
    // [VRLA, LiFePO4, NiCd, VLA], which is not the object-literal order.
    expect(Object.keys(DEFAULT_END_VOLTAGE).sort()).toEqual(
      [...BATTERY_CHEMISTRIES].sort(),
    );
  });
});

describe("EBATT-443: defaultEndVoltageFor", () => {
  it("throws on an unrecognised chemistry, naming it", () => {
    // The old `?? 1.75` silently applied the LEAD-ACID default to an unknown
    // chemistry. Never restore a numeric fallback here.
    expect(() => defaultEndVoltageFor("Unobtainium")).toThrow(/Unobtainium/);
  });

  it("returns the adjudicated default for a known chemistry", () => {
    // The falsifier: without this, a throw-on-everything implementation would
    // pass every case above.
    expect(defaultEndVoltageFor("VRLA")).toBe(1.85);
  });
});
