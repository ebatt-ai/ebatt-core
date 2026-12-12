import { describe, it, expect } from "vitest";

import {
  MIN_SAME_WALL_SEPARATION_M,
  NATURAL_APERTURE_FACTOR_CM2_PER_M3H,
  portFlow,
  sameVentPorts,
  sameWallSeparationM,
  ventDimensionPairs,
  ventilationFlowM3h,
  ventPortDrawingText,
  ventPortLabels,
  ventSeparationWarnings,
} from "../vent-port-labels";
import type { VentilationPort } from "@/lib/h2-visualization/types";

function port(overrides: Partial<VentilationPort> = {}): VentilationPort {
  return { id: "port-1", wall: "south", offset: 2, type: "inlet", ...overrides };
}

describe("ventilationFlowM3h", () => {
  it("reads the stored correctedVentilationFlow and rejects every non-finite/non-positive shape", () => {
    expect(ventilationFlowM3h({ correctedVentilationFlow: 1000 })).toBe(1000);
    for (const bad of [null, undefined, {}, { correctedVentilationFlow: "1000" }, 0, -5, NaN, Infinity, { correctedVentilationFlow: 0 }]) {
      expect(ventilationFlowM3h(bad)).toBeNull();
    }
  });
});

describe("ventPortLabels", () => {
  it("labels a natural inlet with 28·Q and a fan outlet with its share of Q", () => {
    const ports: VentilationPort[] = [
      port({ id: "in", type: "inlet", airflow: "natural" }),
      port({ id: "out", type: "outlet", airflow: "fan" }),
    ];
    expect(ventPortLabels(ports, 1000)).toEqual(["A ≥ 28·Q = 28000 cm²", "Forced 1000 m³/h"]);
    expect(NATURAL_APERTURE_FACTOR_CM2_PER_M3H).toBe(28);
  });

  it("emits null without Q or without an airflow declaration", () => {
    const ports: VentilationPort[] = [
      port({ id: "in", type: "inlet", airflow: "natural" }),
      port({ id: "out", type: "outlet" }),
    ];
    expect(ventPortLabels(ports, null)).toEqual([null, null]);
    expect(ventPortLabels(ports, 1000)).toEqual(["A ≥ 28·Q = 28000 cm²", null]);
  });

  it("does not split a natural port's figure across natural ports", () => {
    const ports: VentilationPort[] = [
      port({ id: "a", type: "inlet", airflow: "natural" }),
      port({ id: "b", type: "inlet", airflow: "natural" }),
    ];
    expect(ventPortLabels(ports, 1000)).toEqual(["A ≥ 28·Q = 28000 cm²", "A ≥ 28·Q = 28000 cm²"]);
  });

  it("splits Q between the fan ports of the same type only", () => {
    const twoFanOutlets: VentilationPort[] = [
      port({ id: "a", type: "outlet", airflow: "fan" }),
      port({ id: "b", type: "outlet", airflow: "fan" }),
    ];
    expect(ventPortLabels(twoFanOutlets, 1000)).toEqual(["Forced 500 m³/h", "Forced 500 m³/h"]);

    const oneOfEach: VentilationPort[] = [
      port({ id: "in", type: "inlet", airflow: "fan" }),
      port({ id: "out", type: "outlet", airflow: "fan" }),
    ];
    expect(ventPortLabels(oneOfEach, 1000)).toEqual(["Forced 1000 m³/h", "Forced 1000 m³/h"]);
  });

  it("portFlow returns null for an unspecified port and the full 28·Q for a natural one", () => {
    expect(portFlow(port({ airflow: undefined }), [port()], 1000)).toBeNull();
    expect(portFlow(port({ airflow: "natural" }), [port()], 1000)).toEqual({ kind: "natural", apertureCm2: 28000 });
  });
});

describe("sameWallSeparationM", () => {
  it("measures along the wall for same-wall ports and refuses a cross-wall pair", () => {
    expect(sameWallSeparationM(port({ offset: 2 }), port({ id: "b", offset: 3.9 }))).toBeCloseTo(1.9);
    expect(sameWallSeparationM(port({ wall: "south" }), port({ id: "b", wall: "north", offset: 2.1 }))).toBeNull();
  });
});

describe("ventSeparationWarnings", () => {
  it("warns once for a same-wall inlet/outlet pair closer than 2 m", () => {
    const ports: VentilationPort[] = [
      port({ id: "a", wall: "south", offset: 2.0, type: "inlet" }),
      port({ id: "b", wall: "south", offset: 3.9, type: "outlet" }),
    ];
    const warnings = ventSeparationWarnings(ports);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("V1");
    expect(warnings[0]).toContain("V2");
    expect(warnings[0]).toContain("1.90 m");
    expect(warnings[0]).toContain("2 m");
    expect(warnings[0]).toContain("Hoppecke");
  });

  it("does not warn at 2.1 m, at exactly 2.0 m, across walls, or for two inlets", () => {
    const at21: VentilationPort[] = [
      port({ id: "a", wall: "south", offset: 2.0, type: "inlet" }),
      port({ id: "b", wall: "south", offset: 4.1, type: "outlet" }),
    ];
    expect(ventSeparationWarnings(at21)).toEqual([]);

    const at20: VentilationPort[] = [
      port({ id: "a", wall: "south", offset: 2.0, type: "inlet" }),
      port({ id: "b", wall: "south", offset: 4.0, type: "outlet" }),
    ];
    expect(ventSeparationWarnings(at20)).toEqual([]);
    expect(MIN_SAME_WALL_SEPARATION_M).toBe(2);

    const oppositeWalls: VentilationPort[] = [
      port({ id: "a", wall: "south", offset: 2.0, type: "inlet" }),
      port({ id: "b", wall: "north", offset: 2.1, type: "outlet" }),
    ];
    expect(ventSeparationWarnings(oppositeWalls)).toEqual([]);

    const twoInlets: VentilationPort[] = [
      port({ id: "a", wall: "south", offset: 2.0, type: "inlet" }),
      port({ id: "b", wall: "south", offset: 3.0, type: "inlet" }),
    ];
    expect(ventSeparationWarnings(twoInlets)).toEqual([]);
  });
});

describe("ventDimensionPairs", () => {
  type PointedPort = { type: "inlet" | "outlet"; x: number; y: number };
  const pointOf = (p: PointedPort): { x: number; y: number } => ({ x: p.x, y: p.y });

  it("pairs each inlet with its nearest outlet and reports the point distance", () => {
    const ports: PointedPort[] = [
      { type: "inlet", x: 0, y: 0 },
      { type: "outlet", x: 0, y: 3 },
      { type: "outlet", x: 0, y: 10 },
    ];
    const pairs = ventDimensionPairs(ports, pointOf);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toEqual({ inletIndex: 0, outletIndex: 1, distance: 3 });
  });

  it("gives one pair per inlet, an empty list with no outlet, and breaks ties on the lower outlet index", () => {
    const twoInlets: PointedPort[] = [
      { type: "inlet", x: 0, y: 0 },
      { type: "inlet", x: 10, y: 0 },
      { type: "outlet", x: 0, y: 5 },
    ];
    const pairs = ventDimensionPairs(twoInlets, pointOf);
    expect(pairs).toHaveLength(2);
    expect(pairs.map((p) => p.inletIndex)).toEqual([0, 1]);

    const noOutlet: PointedPort[] = [{ type: "inlet", x: 0, y: 0 }];
    expect(ventDimensionPairs(noOutlet, pointOf)).toEqual([]);

    const tie: PointedPort[] = [
      { type: "inlet", x: 0, y: 0 },
      { type: "outlet", x: -2, y: 0 },
      { type: "outlet", x: 2, y: 0 },
    ];
    expect(ventDimensionPairs(tie, pointOf)[0].outletIndex).toBe(1);
  });
});

describe("ventPortDrawingText", () => {
  it("writes the ASCII form for each airflow class and null without airflow or Q", () => {
    const ports: VentilationPort[] = [
      port({ id: "in", type: "inlet", airflow: "natural" }),
      port({ id: "out", type: "outlet", airflow: "fan" }),
      port({ id: "none", type: "outlet" }),
    ];
    expect(ventPortDrawingText(ports[0], ports, 1000)).toBe("natural A>=28Q 28000cm2");
    expect(ventPortDrawingText(ports[1], ports, 1000)).toBe("fan 1000m3/h");
    expect(ventPortDrawingText(ports[2], ports, 1000)).toBeNull();
    expect(ventPortDrawingText(ports[0], ports, null)).toBeNull();
  });
});

describe("sameVentPorts (relocated from the studio client)", () => {
  it("is true for equal lists and false for an airflow-only or length difference", () => {
    const base: VentilationPort[] = [port({ id: "a" }), port({ id: "b", type: "outlet", offset: 3 })];
    expect(sameVentPorts(base, base.map((p) => ({ ...p })))).toBe(true);
    expect(sameVentPorts(base, [{ ...base[0], airflow: "fan" }, base[1]])).toBe(false);
    expect(sameVentPorts(base, [base[0]])).toBe(false);
  });
});
