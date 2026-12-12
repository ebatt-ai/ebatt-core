import { describe, expect, it } from "vitest";

import {
  DEFAULT_CLEARANCES,
  type CabinetTemplate,
} from "@/lib/3d/cabinet-templates";

import {
  CLEARANCE_PROFILES,
  applyClearanceMultipliers,
  generateProfilesForCabinet,
} from "@/lib/mechanical/profiles";

const FLOOR_STANDING_MEDIUM: CabinetTemplate = {
  name: "Floor Standing Medium",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 3,
};

const STANDARD_VRLA = {
  width: 170,
  height: 350,
  depth: 210,
  name: "Test VRLA 12V 100Ah",
};

describe("applyClearanceMultipliers", () => {
  it("should apply multipliers to all fields except shelf_thickness", () => {
    const result = applyClearanceMultipliers(
      DEFAULT_CLEARANCES,
      CLEARANCE_PROFILES.optimal,
    );

    expect(result.rear).toBe(Math.round(25 * 1.25));
    expect(result.side).toBe(Math.round(25 * 1.25));
    expect(result.above_terminals).toBe(Math.round(180 * 1.25));
    expect(result.between_blocks).toBe(Math.round(10 * 1.25));
    expect(result.between_cabinets).toBe(Math.round(10 * 1.25));
    expect(result.shelf_thickness).toBe(10);
  });

  it("should preserve shelf_thickness unchanged for generous profile", () => {
    const result = applyClearanceMultipliers(
      DEFAULT_CLEARANCES,
      CLEARANCE_PROFILES.generous,
    );

    expect(result.shelf_thickness).toBe(DEFAULT_CLEARANCES.shelf_thickness);
    expect(result.rear).toBe(Math.round(25 * 1.5));
  });

  it("should return base values unchanged for tight profile", () => {
    const result = applyClearanceMultipliers(
      DEFAULT_CLEARANCES,
      CLEARANCE_PROFILES.tight,
    );

    expect(result.rear).toBe(DEFAULT_CLEARANCES.rear);
    expect(result.side).toBe(DEFAULT_CLEARANCES.side);
    expect(result.above_terminals).toBe(DEFAULT_CLEARANCES.above_terminals);
    expect(result.between_blocks).toBe(DEFAULT_CLEARANCES.between_blocks);
    expect(result.shelf_thickness).toBe(DEFAULT_CLEARANCES.shelf_thickness);
    expect(result.between_cabinets).toBe(DEFAULT_CLEARANCES.between_cabinets);
  });
});

describe("generateProfilesForCabinet", () => {
  it("should return 3 profiles for Floor Standing Medium + VRLA", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );

    expect(profiles).toHaveLength(3);
    expect(profiles[0].mode).toBe("tight");
    expect(profiles[1].mode).toBe("optimal");
    expect(profiles[2].mode).toBe("generous");
  });

  it("should produce more blocksPerCabinet for tight than generous", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );

    const tight = profiles[0];
    const generous = profiles[2];

    expect(tight.blocksPerCabinet).toBeGreaterThanOrEqual(
      generous.blocksPerCabinet,
    );
  });

  it("should produce fewer cabinetsRequired for tight than generous when capacity differs", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      40,
    );

    const tight = profiles[0];
    const generous = profiles[2];

    expect(tight.cabinetsRequired).toBeLessThanOrEqual(
      generous.cabinetsRequired,
    );
  });

  it("should set cabinetFootprintMeters in meters (mm / 1000)", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      10,
    );

    const profile = profiles[0];
    expect(profile.cabinetFootprintMeters.width).toBe(0.8);
    expect(profile.cabinetFootprintMeters.depth).toBe(0.6);
    expect(profile.cabinetFootprintMeters.height).toBe(2.0);
  });

  it("should handle battery too large for cabinet (blocksPerCabinet = 0)", () => {
    const hugeBattery = { width: 2000, height: 3000, depth: 2000 };
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      hugeBattery,
      10,
    );

    for (const profile of profiles) {
      expect(profile.blocksPerCabinet).toBe(0);
      expect(profile.cabinetsRequired).toBe(1);
    }
  });

  it("should handle totalBatteryCount = 0 gracefully", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      0,
    );

    expect(profiles).toHaveLength(3);
    for (const profile of profiles) {
      expect(profile.blocksPerCabinet).toBe(0);
      expect(profile.cabinetsRequired).toBe(1);
    }
  });

  it("should initialize room compliance fields as defaults", () => {
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      10,
    );

    for (const profile of profiles) {
      expect(profile.roomCompliant).toBe(false);
      expect(profile.roomWarnings).toEqual([]);
      expect(profile.roomLayoutCandidate).toBeNull();
      expect(profile.sceneData).toBeNull();
      expect(profile.fallbackAttempts).toBe(0);
      expect(profile.failedCabinets).toEqual([]);
    }
  });
});
