import { describe, it, expect } from "vitest";
import {
  autoPlacePorts,
  nextPortId,
  portTag,
  outletHeightM,
  DEFAULT_INLET_HEIGHT_M,
  type Room3D,
} from "../vent-port-geometry";
import type { VentilationPort } from "../../h2-visualization/types";

function makePort(id: string): VentilationPort {
  return { id, wall: "south", offset: 1, type: "inlet" };
}

describe("autoPlacePorts (spec case 4)", () => {
  it("length-dominant room: inlet low on south, outlet high on north, midpoint offsets", () => {
    const room: Room3D = { length: 10, width: 6, height: 3 };
    const [inlet, outlet] = autoPlacePorts(room, "port");
    expect(inlet).toEqual({
      id: "port-1",
      wall: "south",
      offset: 5,
      type: "inlet",
      heightM: DEFAULT_INLET_HEIGHT_M,
    });
    expect(outlet).toEqual({
      id: "port-2",
      wall: "north",
      offset: 5,
      type: "outlet",
      heightM: outletHeightM(3),
    });
    expect(inlet.heightM).toBe(0.3);
    expect(outlet.heightM).toBe(2.7);
  });

  it("width-dominant room: inlet on west, outlet on east, offset = width/2", () => {
    const room: Room3D = { length: 6, width: 10, height: 3 };
    const [inlet, outlet] = autoPlacePorts(room, "port");
    expect(inlet.wall).toBe("west");
    expect(outlet.wall).toBe("east");
    expect(inlet.offset).toBe(5);
    expect(outlet.offset).toBe(5);
  });

  it("square room ties break length-dominant (south/north)", () => {
    const room: Room3D = { length: 8, width: 8, height: 3 };
    const [inlet, outlet] = autoPlacePorts(room, "port");
    expect(inlet.wall).toBe("south");
    expect(outlet.wall).toBe("north");
  });
});

describe("nextPortId / portTag (spec case 6)", () => {
  it("returns port-1 for an empty set", () => {
    expect(nextPortId([])).toBe("port-1");
  });

  it("skips taken ids sequentially", () => {
    expect(nextPortId([makePort("port-1"), makePort("port-2")])).toBe("port-3");
  });

  it("fills gaps with the lowest free id", () => {
    expect(nextPortId([makePort("port-1"), makePort("port-3")])).toBe("port-2");
  });

  it("portTag is 1-based: V1 and V10", () => {
    expect(portTag(0)).toBe("V1");
    expect(portTag(9)).toBe("V10");
  });
});
