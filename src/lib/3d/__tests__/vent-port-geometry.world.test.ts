import { describe, it, expect } from "vitest";
import {
  wallPortToWorld,
  worldHitToPort,
  DEFAULT_INLET_HEIGHT_M,
  outletHeightM,
  type Room3D,
} from "../vent-port-geometry";
import type { VentilationPort, WallPosition } from "../../h2-visualization/types";

// Non-square room so axis mixups fail loudly.
const room: Room3D = { length: 10, width: 6, height: 3 };

const WALLS: WallPosition[] = ["north", "south", "east", "west"];

function makePort(wall: WallPosition, offset: number, heightM?: number): VentilationPort {
  return { id: `port-${wall}`, wall, offset, type: "inlet", heightM };
}

describe("wallPortToWorld", () => {
  it("places each wall's port on the correct wall plane", () => {
    expect(wallPortToWorld(makePort("north", 2, 1), room)).toEqual({ x: -3, y: 1, z: -3 });
    expect(wallPortToWorld(makePort("south", 2, 1), room)).toEqual({ x: -3, y: 1, z: 3 });
    expect(wallPortToWorld(makePort("east", 2, 1), room)).toEqual({ x: 5, y: 1, z: 1 });
    expect(wallPortToWorld(makePort("west", 2, 1), room)).toEqual({ x: -5, y: 1, z: 1 });
  });
});

describe("worldHitToPort ∘ wallPortToWorld round-trip", () => {
  it("round-trips offset and heightM within 1e-9 for all four walls", () => {
    for (const wall of WALLS) {
      const original = makePort(wall, 1.7, 2.05);
      const world = wallPortToWorld(original, room);
      const back = worldHitToPort(world, wall, room, "inlet", original.id);
      expect(back.wall).toBe(wall);
      expect(back.offset).toBeCloseTo(original.offset, 9);
      expect(back.heightM).toBeCloseTo(original.heightM!, 9);
    }
  });
});

describe("worldHitToPort clamping", () => {
  it("clamps offset to [0, length] on north/south and [0, width] on east/west", () => {
    expect(worldHitToPort({ x: 99, y: 1, z: -3 }, "north", room, "inlet", "p").offset).toBe(room.length);
    expect(worldHitToPort({ x: -99, y: 1, z: 3 }, "south", room, "inlet", "p").offset).toBe(0);
    expect(worldHitToPort({ x: 5, y: 1, z: -99 }, "east", room, "inlet", "p").offset).toBe(room.width);
    expect(worldHitToPort({ x: -5, y: 1, z: 99 }, "west", room, "inlet", "p").offset).toBe(0);
  });

  it("clamps heightM to [0, height]", () => {
    expect(worldHitToPort({ x: 0, y: 99, z: -3 }, "north", room, "inlet", "p").heightM).toBe(room.height);
    expect(worldHitToPort({ x: 0, y: -1, z: -3 }, "north", room, "inlet", "p").heightM).toBe(0);
  });
});

describe("default heights", () => {
  it("uses 0.3 for inlets and height − 0.3 for outlets when heightM is absent", () => {
    const inlet: VentilationPort = { id: "i", wall: "south", offset: 5, type: "inlet" };
    const outlet: VentilationPort = { id: "o", wall: "north", offset: 5, type: "outlet" };
    expect(wallPortToWorld(inlet, room).y).toBe(DEFAULT_INLET_HEIGHT_M);
    expect(wallPortToWorld(outlet, room).y).toBe(outletHeightM(room.height));
    expect(wallPortToWorld(outlet, room).y).toBeCloseTo(2.7, 9);
  });

  it("prefers an explicit heightM over the defaults", () => {
    const inlet: VentilationPort = { id: "i", wall: "south", offset: 5, type: "inlet", heightM: 1.5 };
    expect(wallPortToWorld(inlet, room).y).toBe(1.5);
  });

  it("outletHeightM never goes below 0 in very low rooms", () => {
    expect(outletHeightM(0.2)).toBe(0);
  });
});
