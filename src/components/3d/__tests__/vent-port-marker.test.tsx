import { describe, it, expect } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

import VentPortMarker from "../VentPortMarker";
import {
  wallPortToWorld,
  portTag,
  type Room3D,
} from "@/lib/3d/vent-port-geometry";
import type { VentilationPort } from "@/lib/h2-visualization/types";

// Non-square room so axis mixups fail loudly (matches the world test fixture).
const room: Room3D = { length: 10, width: 6, height: 3 };

const inlet: VentilationPort = {
  id: "port-1",
  wall: "south",
  offset: 2,
  type: "inlet",
  heightM: 0.3,
};
const outlet: VentilationPort = {
  id: "port-2",
  wall: "north",
  offset: 7,
  type: "outlet",
  heightM: 2.7,
};

function render(port: VentilationPort, tag = "V1", label?: string | null): ReactElement {
  return VentPortMarker({ port, room, tag, label }) as ReactElement;
}

function getChildren(element: ReactElement): ReactElement[] {
  return Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  ).filter((child): child is ReactElement => isValidElement(child));
}

/** Color of the frame mesh's meshStandardMaterial (first mesh child). */
function getFrameColor(element: ReactElement): string {
  const meshes = getChildren(element).filter((c) => c.type === "mesh");
  const material = getChildren(meshes[0]).find(
    (c) => c.type === "meshStandardMaterial",
  );
  if (!material) throw new Error("Frame meshStandardMaterial not found");
  return (material.props as { color: string }).color;
}

describe("VentPortMarker (EBATT-247 Sprint 2)", () => {
  it("positions the marker group at wallPortToWorld(port, room)", () => {
    for (const port of [inlet, outlet]) {
      const element = render(port);
      const expected = wallPortToWorld(port, room);
      expect((element.props as { position: number[] }).position).toEqual([
        expected.x,
        expected.y,
        expected.z,
      ]);
      expect((element.props as { name: string }).name).toBe(
        `VentPort-${port.id}`,
      );
    }
  });

  it("uses blue for inlets and amber for outlets", () => {
    expect(getFrameColor(render(inlet))).toBe("#3b82f6");
    expect(getFrameColor(render(outlet))).toBe("#f59e0b");
  });

  it("renders the tag in the Text child; portTag yields V1…Vn in array order", () => {
    const ports = [inlet, outlet];
    ports.forEach((port, i) => {
      const tag = portTag(i);
      const element = render(port, tag);
      const text = getChildren(element).find(
        (c) => (c.props as { fontSize?: number }).fontSize === 0.22,
      );
      if (!text) throw new Error("Text child not found");
      expect((text.props as { children: string }).children).toBe(tag);
    });
    expect(ports.map((_, i) => portTag(i))).toEqual(["V1", "V2"]);
  });
});

describe("VentPortMarker (EBATT-818 airflow)", () => {
  const fan: VentilationPort = { ...outlet, airflow: "fan" };
  const natural: VentilationPort = { ...inlet, airflow: "natural" };

  function childNames(element: ReactElement): Array<string | undefined> {
    return getChildren(element).map(
      (c) => (c.props as { name?: string }).name,
    );
  }

  it("draws the named rotor ring for a fan port only", () => {
    expect(childNames(render(fan))).toContain("VentFanRing-port-2");
    expect(childNames(render(natural))).not.toContain("VentFanRing-port-1");
    expect(childNames(render(inlet))).not.toContain("VentFanRing-port-1");
  });

  it("renders the label as a second Text, never in place of the tag", () => {
    const labelled = render(fan, "V2", "Forced 1000 m³/h");
    const texts = getChildren(labelled).filter(
      (c) => (c.props as { fontSize?: number }).fontSize !== undefined,
    );
    expect(texts).toHaveLength(2);
    expect((texts[0].props as { children: string }).children).toBe("V2");
    expect((texts[1].props as { children: string }).children).toBe("Forced 1000 m³/h");
    expect((texts[1].props as { fontSize: number }).fontSize).toBe(0.16);

    const unlabelled = render(fan, "V2", null);
    expect(
      getChildren(unlabelled).filter(
        (c) => (c.props as { fontSize?: number }).fontSize !== undefined,
      ),
    ).toHaveLength(1);
  });
});
