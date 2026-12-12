import { describe, expect, it } from "vitest";

import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import {
  getCabinetId,
  regenerateProfileWithCabinet,
  validateLayoutsAgainstRoom,
  validateProfileAgainstRoom,
} from "@/lib/mechanical/room-handshake";
import { generateProfilesForCabinet } from "@/lib/mechanical/profiles";
import type { MechanicalOptimizationInput } from "@/lib/mechanical/types";
import { slotHitsObstacle } from "@/lib/spatial/obstacle-placement";

const FLOOR_STANDING_MEDIUM: CabinetTemplate = {
  name: "Floor Standing Medium",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 3,
};

const FLOOR_STANDING_LARGE: CabinetTemplate = {
  name: "Floor Standing Large",
  type: "floor_standing",
  width: 1000,
  height: 2200,
  depth: 800,
  wall_thickness: 3,
};

const WALL_MOUNT_SMALL: CabinetTemplate = {
  name: "Wall Mount Small",
  type: "wall_mount",
  width: 600,
  height: 600,
  depth: 400,
  wall_thickness: 3,
};

const STANDARD_VRLA = {
  width: 170,
  height: 350,
  depth: 210,
  name: "Test VRLA 12V 100Ah",
};

/** Large room where 2 cabinets easily fit. */
function makeLargeRoomInput(
  overrides?: Partial<MechanicalOptimizationInput>,
): MechanicalOptimizationInput {
  return {
    battery: STANDARD_VRLA,
    room: { width: 8, length: 10, height: 3 },
    totalBatteryCount: 20,
    systemVoltage: 48,
    validationMode: "strict",
    ...overrides,
  };
}

/** Small room where many cabinets won't fit. */
function makeSmallRoomInput(
  overrides?: Partial<MechanicalOptimizationInput>,
): MechanicalOptimizationInput {
  return {
    battery: STANDARD_VRLA,
    room: { width: 2, length: 2, height: 3 },
    totalBatteryCount: 100,
    systemVoltage: 48,
    validationMode: "strict",
    ...overrides,
  };
}

describe("getCabinetId", () => {
  it("should return name for CabinetTemplate", () => {
    expect(getCabinetId(FLOOR_STANDING_MEDIUM)).toBe("Floor Standing Medium");
    expect(getCabinetId(WALL_MOUNT_SMALL)).toBe("Wall Mount Small");
  });
});

describe("regenerateProfileWithCabinet", () => {
  it("should produce a valid profile with the specified mode and cabinet", () => {
    const profile = regenerateProfileWithCabinet(
      "optimal",
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );

    expect(profile.mode).toBe("optimal");
    expect(profile.cabinet).toBe(FLOOR_STANDING_MEDIUM);
    expect(profile.cabinetsRequired).toBeGreaterThan(0);
    expect(profile.roomCompliant).toBe(false);
    expect(profile.sceneData).toBeNull();
    expect(profile.fallbackAttempts).toBe(0);
    expect(profile.failedCabinets).toEqual([]);
  });
});

describe("validateProfileAgainstRoom", () => {
  it("should mark profile as compliant in a large room with few cabinets", () => {
    const input = makeLargeRoomInput();
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );
    const profile = profiles[1]; // optimal

    validateProfileAgainstRoom(profile, input);

    expect(profile.roomCompliant).toBe(true);
    expect(profile.roomWarnings).toEqual([]);
    expect(profile.roomLayoutCandidate).not.toBeNull();
    expect(profile.sceneData).not.toBeNull();
  });

  it("should mark profile as non-compliant in a small room with many cabinets", () => {
    const input = makeSmallRoomInput();
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_LARGE,
      STANDARD_VRLA,
      100,
    );
    const profile = profiles[2]; // generous — needs most cabinets

    validateProfileAgainstRoom(profile, input);

    // Either non-compliant or no candidate at all
    if (profile.roomLayoutCandidate) {
      expect(profile.roomCompliant).toBe(false);
      expect(profile.roomWarnings.length).toBeGreaterThan(0);
    } else {
      expect(profile.roomCompliant).toBe(false);
      expect(profile.roomWarnings.length).toBeGreaterThan(0);
    }
    expect(profile.sceneData).toBeNull();
  });

  it("should populate sceneData for compliant profiles", () => {
    const input = makeLargeRoomInput();
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );
    const profile = profiles[0]; // tight — fewest cabinets

    validateProfileAgainstRoom(profile, input);

    expect(profile.roomCompliant).toBe(true);
    if (profile.sceneData) {
      expect(profile.sceneData.room).toBeDefined();
      expect(profile.sceneData.cabinets).toBeDefined();
    }
  });

  it("should set sceneData to null for non-compliant profiles in strict mode", () => {
    const input = makeSmallRoomInput();
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_LARGE,
      STANDARD_VRLA,
      100,
    );

    validateProfileAgainstRoom(profiles[0], input);

    expect(profiles[0].sceneData).toBeNull();
  });
});

describe("validateLayoutsAgainstRoom", () => {
  it("should validate all profiles in strict mode without fallback", () => {
    const input = makeSmallRoomInput({ validationMode: "strict" });
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_LARGE,
      STANDARD_VRLA,
      100,
    );

    validateLayoutsAgainstRoom(profiles, input, [FLOOR_STANDING_MEDIUM, WALL_MOUNT_SMALL]);

    for (const p of profiles) {
      expect(p.fallbackAttempts).toBe(0);
      expect(p.failedCabinets).toEqual([]);
    }
  });

  it("should auto-resolve by trying alternative cabinets on failure", () => {
    // Use a room where large cabinets fail but medium ones succeed
    const input = makeLargeRoomInput({
      validationMode: "auto_resolve",
      totalBatteryCount: 20,
    });

    // Start with wall mount small — needs many cabinets, may struggle
    const profiles = generateProfilesForCabinet(
      WALL_MOUNT_SMALL,
      STANDARD_VRLA,
      20,
    );

    validateLayoutsAgainstRoom(profiles, input, [FLOOR_STANDING_MEDIUM, FLOOR_STANDING_LARGE]);

    // At least one profile should have been validated (may or may not need fallback)
    for (const p of profiles) {
      if (p.roomCompliant) {
        expect(p.roomLayoutCandidate).not.toBeNull();
      }
    }
  });

  it("should stop after maxFallbackAttempts", () => {
    const input = makeSmallRoomInput({
      validationMode: "auto_resolve",
      maxFallbackAttempts: 2,
    });
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_LARGE,
      STANDARD_VRLA,
      100,
    );

    validateLayoutsAgainstRoom(profiles, input, [
      FLOOR_STANDING_MEDIUM,
      WALL_MOUNT_SMALL,
      { ...FLOOR_STANDING_LARGE, name: "Extra Large" },
    ]);

    for (const p of profiles) {
      expect(p.fallbackAttempts).toBeLessThanOrEqual(2);
    }
  });

  it("should exit immediately with empty candidateCabinets", () => {
    const input = makeSmallRoomInput({ validationMode: "auto_resolve" });
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_LARGE,
      STANDARD_VRLA,
      100,
    );

    validateLayoutsAgainstRoom(profiles, input, []);

    for (const p of profiles) {
      expect(p.fallbackAttempts).toBe(0);
      expect(p.failedCabinets).toEqual([]);
    }
  });

  it("should pass obstacles through to the spatial engine", () => {
    const input = makeLargeRoomInput({
      room: {
        width: 8,
        length: 10,
        height: 3,
        obstacles: [{ x: 2, y: 2, width: 1, depth: 1 }],
      },
    });
    const profiles = generateProfilesForCabinet(
      FLOOR_STANDING_MEDIUM,
      STANDARD_VRLA,
      20,
    );

    // Should not throw — obstacles are forwarded to optimizeLayout
    validateLayoutsAgainstRoom(profiles, input, []);

    // Room is large enough; profiles should still be compliant with a small obstacle
    const compliant = profiles.filter((p) => p.roomCompliant);
    expect(compliant.length).toBeGreaterThan(0);
  });

  it("should place no unit on a declared obstacle (EBATT-623 DP4)", () => {
    // OBS sits on the rack-1 slot every floor arrangement starts from.
    const OBS = { x: 1.0, y: 1.0, width: 0.3, depth: 0.3 };
    const input = makeLargeRoomInput({ room: { width: 8, length: 10, height: 3, obstacles: [OBS] } });
    const profiles = generateProfilesForCabinet(FLOOR_STANDING_MEDIUM, STANDARD_VRLA, 20);

    validateLayoutsAgainstRoom(profiles, input, []);

    const placed = profiles.flatMap((p) => (p.roomLayoutCandidate ? [p.roomLayoutCandidate] : []));
    expect(placed.length).toBeGreaterThan(0);
    for (const c of placed) {
      for (const pos of c.positions) {
        expect(slotHitsObstacle(pos, c.effectiveRackWidth, c.effectiveRackDepth, OBS)).toBe(false);
      }
    }
  });
});
