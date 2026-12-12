/**
 * EBATT-813 Sprint 2 — the seed room and the commit clamp (spec §4.2, §5 Sprint-2 cases 1-6).
 *
 * Pure unit coverage for `resolveSeedRoom` (form first, saved project dims second, legacy 10 × 8 × 3
 * last) and `clampVentPorts` (one rule shared with the drawings request boundary). No DOM.
 */
import { describe, it, expect } from "vitest";
import {
  autoPlacePorts,
  clampVentPorts,
  resolveSeedRoom,
} from "../vent-port-geometry";
import type { VentilationPort } from "../../h2-visualization/types";

function port(overrides: Partial<VentilationPort> = {}): VentilationPort {
  return { id: "port-1", wall: "south", offset: 1, type: "inlet", heightM: 0.3, ...overrides };
}

describe("resolveSeedRoom (spec §4.2, §5 Sprint-2 cases 1-4)", () => {
  it("case 1: the form's 5 × 4 × 3 m room wins, and autoPlacePorts seeds both ports at 2.5", () => {
    const room = resolveSeedRoom({ roomLength: "5", roomWidth: "4", roomHeight: "3" }, null);
    expect(room).toEqual({ length: 5, width: 4, height: 3 });

    const [inlet, outlet] = autoPlacePorts(room, "port");
    expect(inlet.wall).toBe("south");
    expect(outlet.wall).toBe("north");
    expect(inlet.offset).toBeCloseTo(2.5, 10);
    expect(outlet.offset).toBeCloseTo(2.5, 10);
  });

  it("case 2: blank form fields fall through to the project's saved room", () => {
    expect(
      resolveSeedRoom({ roomLength: "", roomWidth: "", roomHeight: "" }, {
        lengthM: 6, widthM: 8, heightM: 3,
      }),
    ).toEqual({ length: 6, width: 8, height: 3 });
  });

  it("case 3: with no form pair and no saved pair the legacy 10 × 8 × 3 room is returned", () => {
    expect(resolveSeedRoom({ roomLength: "", roomWidth: "", roomHeight: "" }, null)).toEqual({
      length: 10, width: 8, height: 3,
    });
    expect(resolveSeedRoom({ roomLength: "", roomWidth: "", roomHeight: "" }, undefined)).toEqual({
      length: 10, width: 8, height: 3,
    });
  });

  it("case 4: a valid form pair beats the saved project dimensions", () => {
    const room = resolveSeedRoom(
      { roomLength: "5", roomWidth: "4", roomHeight: "3" },
      { lengthM: 6, widthM: 8, heightM: 3 },
    );
    expect(room.length).toBe(5);
    expect(room.width).toBe(4);
  });

  it("case 7: numeric form values are accepted", () => {
    expect(resolveSeedRoom({ roomLength: 5, roomWidth: 4, roomHeight: 3 }, null)).toEqual({
      length: 5, width: 4, height: 3,
    });
  });

  it("case 8: height falls back independently of the form pair", () => {
    const room = resolveSeedRoom(
      { roomLength: "5", roomWidth: "4", roomHeight: "" },
      { heightM: 4 },
    );
    expect(room.height).toBe(4);
    expect(room.length).toBe(5);
    expect(room.width).toBe(4);
  });

  it("case 9: a garbage string counts as absent and falls through to the saved pair", () => {
    const room = resolveSeedRoom(
      { roomLength: "abc", roomWidth: "4", roomHeight: "3" },
      { lengthM: 6, widthM: 4, heightM: 3 },
    );
    expect(room.length).toBe(6);
    expect(Number.isNaN(room.length)).toBe(false);
  });
});

describe("clampVentPorts (spec §4.2, §5 Sprint-2 cases 5-6)", () => {
  it("case 5: a persisted offset of 5 on a 5 m south wall is clamped to ≈ 4.85; in-range is the same object", () => {
    const room = { length: 5, width: 4, height: 3 };
    const outOfRange = port({ offset: 5 });
    const clamped = clampVentPorts([outOfRange], room);
    expect(clamped[0].offset).toBeCloseTo(4.85, 10);
    expect(clamped[0]).not.toBe(outOfRange);

    const inRange = port({ offset: 2.5 });
    const untouched = clampVentPorts([inRange], room);
    expect(untouched[0]).toBe(inRange);
  });

  it("case 6: an east wall uses the room width", () => {
    const clipped = clampVentPorts([port({ wall: "east", offset: 9 })], {
      length: 5, width: 4, height: 3,
    });
    expect(clipped[0].offset).toBeCloseTo(3.85, 10);
  });

  it("case 10: a wall shorter than the inset pair returns its midpoint", () => {
    const clipped = clampVentPorts([port({ wall: "south", offset: 5 })], {
      length: 0.2, width: 4, height: 3,
    });
    expect(clipped[0].offset).toBeCloseTo(0.1, 10);
  });

  it("case 11: no mutation, and re-clamping an already-clamped port returns the same object", () => {
    const room = { length: 5, width: 4, height: 3 };
    const input = [port({ id: "port-1", offset: 5 }), port({ id: "port-2", offset: 2.5 })];
    const snapshot = input.map((p) => ({ ...p }));

    const once = clampVentPorts(input, room);
    const twice = clampVentPorts(once, room);

    expect(input).toEqual(snapshot);
    expect(input[0].offset).toBe(5);
    expect(twice[0]).toBe(once[0]);
    expect(twice[1]).toBe(once[1]);
  });
});
