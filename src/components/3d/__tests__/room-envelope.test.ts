import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { Text } from "@react-three/drei/core/Text";
import { FrontSide, Vector3 } from "three";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getPresetByName } from "@/lib/3d/camera-presets";
import { floorTint, type FloorTint, type FloorTintBand } from "@/lib/3d/floor-tint";
import { footprintOf } from "@/lib/3d/placement-overrides";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import type { SceneData } from "@/lib/3d/scene-types";
import { projectRoomPlan, ROOM_PLAN_LAYERS } from "@/lib/drawings/project-room-plan";
import { revertE780View } from "@/lib/drawings/__tests__/fixtures/e780-hatch-clip-revert";
// RoomEnvelope is called as a plain function below, outside a React render, so its useQualityMode hook (a useContext) must be mocked.
vi.mock("../canvas/QualityModeContext", () => ({ useQualityMode: () => "engineering" }));
// EBATT-BUGFIX-1289 (#1289): these modules load here, while vitest collects the
// file, where no case budget applies. They used to load inside each case's 5 s
// budget. The file never reset its module registry, so each module was already one
// instance per file; only the moment of loading moves. If one of them throws on
// import, the whole file now fails at collection, which is louder, not weaker.
import * as roomEnvelopeMod from "../canvas/RoomEnvelope";
import * as spatialCabinetMod from "../canvas/SpatialCabinet";
import * as frameSpatialSceneMod from "../canvas/FrameSpatialScene";

describe("RoomEnvelope", () => {
  it("should export a valid component module", async () => {
    const mod = roomEnvelopeMod;
    expect(mod.default).toBeDefined();
    expect(typeof mod.default).toBe("function");
  });
});

describe("SpatialCabinet", () => {
  it("should export a valid component module", async () => {
    const mod = spatialCabinetMod;
    expect(mod.default).toBeDefined();
    expect(typeof mod.default).toBe("function");
  });
});

describe("FrameSpatialScene", () => {
  it("should export a valid component module", async () => {
    const mod = frameSpatialSceneMod;
    expect(mod.default).toBeDefined();
    // memo() wraps the component — typeof is 'object' not 'function'
    expect(mod.default).toBeTruthy();
  });
});

type El = ReactElement<Record<string, unknown>>;
const ROOM = { length: 8, width: 6, height: 3 };
const ROOM_CENTRE = new Vector3(0, ROOM.height / 2, 0);
const walk = (el: El): El[] => [
  el,
  ...(Children.toArray(el.props.children as ReactNode).filter(isValidElement) as El[]).flatMap(walk),
];
const tree = (): El[] => walk(roomEnvelopeMod.default(ROOM) as El);
// Text is imported from the component's own deep path, so the type identity matches.
const labels = (): El[] => tree().filter((e) => e.type === Text);
const textOf = (e: El): string => e.props.children as string;
const pos = (e: El): Vector3 => new Vector3(...(e.props.position as [number, number, number]));
/** Label normal in world space: troika text faces local +Z; only a y-rotation is applied. */
const normal = (e: El): Vector3 => {
  const ry = (e.props.rotation as [number, number, number] | undefined)?.[1] ?? 0;
  return new Vector3(Math.sin(ry), 0, Math.cos(ry));
};
const label = (text: string): El => {
  const found = labels().find((e) => textOf(e) === text);
  expect(found).toBeDefined();
  return found!;
};
/** Direction from the preset's camera towards its target, for the room bounds. */
const viewDir = (name: string): Vector3 => {
  const p = getPresetByName(name);
  expect(p).toBeDefined();
  return new Vector3(...p!.getTarget(ROOM)).sub(new Vector3(...p!.getPosition(ROOM))).normalize();
};

describe("RoomEnvelope wall labels (EBATT-600 #1436)", () => {
  it("should render exactly four N/S/E/W labels, each front-side only", () => {
    const all = labels();
    expect(all).toHaveLength(4);
    expect(all.map(textOf).sort()).toEqual(["E", "N", "S", "W"]);
    // toBe, not toBeTruthy: FrontSide === 0.
    for (const e of all) expect(e.props["material-side"]).toBe(FrontSide);
  });

  it("should orient every label to face into the room", () => {
    for (const e of labels()) {
      expect(normal(e).dot(ROOM_CENTRE.clone().sub(pos(e)))).toBeGreaterThan(0);
    }
  });

  it("should leave only N facing the Front camera, so S is the culled label", () => {
    const toCam = viewDir("front").negate();
    expect(normal(label("N")).dot(toCam)).toBeGreaterThan(0);
    expect(normal(label("S")).dot(toCam)).toBeLessThan(0);
  });

  it("should leave only W facing the Side camera, so E is the culled label", () => {
    const toCam = viewDir("side").negate();
    expect(normal(label("W")).dot(toCam)).toBeGreaterThan(0);
    expect(normal(label("E")).dot(toCam)).toBeLessThan(0);
  });

  it("should keep the four wall meshes double-sided", () => {
    const wallMaterials = tree()
      .filter((e) => e.type === "mesh")
      .flatMap((m) => walk(m).filter((c) => c.type === "meshStandardMaterial" && c.props.opacity === 0.15));
    expect(wallMaterials).toHaveLength(4);
    for (const m of wallMaterials) expect(m.props.side).toBe(2);
  });
});

// ── #1629: the floor tint follows the clearance rule ─────────────────────────
const G = JSON.parse(readFileSync(fileURLToPath(new URL("../../../lib/3d/__tests__/fixtures/scene-goldens.json", import.meta.url)), "utf8")) as Record<
  string, { scene: SceneData }
>;
const golden = (name: string): SceneData => structuredClone(G[name].scene);
const ENVELOPE = "cabinet-charger-envelope";
const TOL_M = 0.001;
/** A copy with `enclosed: true` on every unit `i` where `keep(i)`. */
const flag = (scene: SceneData, keep: (i: number) => boolean = () => true): SceneData => ({
  ...scene, cabinets: scene.cabinets.map((u, i) => (keep(i) ? { ...u, enclosed: true as const } : u)),
});
const quarterTurn = (scene: SceneData, i: number): SceneData => ({
  ...scene, cabinets: scene.cabinets.map((u, j) => (j === i ? { ...u, rotation: Math.PI / 2 } : u)),
});
/** The oracle: the issued drawing's CLEARANCE hatch regions (mm, corner origin) in the scene frame (m, centre origin).
 *  The issued hatches are drawn north-up (EBATT-BUGFIX-2373: south wall at y = 0), so a region maps back with
 *  z = W/2 − y; with that the hatches match the 3D floor tint as ADR-035 D1 requires. `legacy` reads the
 *  pre-EBATT-780 hatches (revertE780View: one unclipped region per unit). */
const hatchBands = (scene: SceneData, v: number, legacy = false): FloorTintBand[] => {
  const input = sceneToRoomPlan(scene, v);
  const view = projectRoomPlan(input).view;
  return (legacy ? revertE780View(view, input) : view).hatches
    .filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance)
    .map(({ region: r }) => ({ x: (r.x + r.w / 2) / 1000 - scene.room.length / 2, z: scene.room.width / 2 - (r.y + r.h / 2) / 1000,
      width: r.w / 1000, depth: r.h / 1000 }));
};
const same = (a: FloorTintBand, b: FloorTintBand): boolean =>
  (["x", "z", "width", "depth"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOL_M);
/** Indices of the regions each band matches; -1 when none does. */
const matchIndex = (bands: FloorTintBand[], regions: FloorTintBand[]): number[] =>
  bands.map((b) => regions.findIndex((r) => same(b, r)));

describe("floorTint (#1629)", () => {
  it("should keep today's inset and draw no band for every committed golden", () => {
    for (const name of Object.keys(G)) expect(floorTint(golden(name), 48)).toEqual({ inset: true, bands: [] });
  });

  it("should drop the inset and draw a 914 mm deep band per unit when every unit is enclosed at 48 V", () => {
    const t = floorTint(flag(golden(ENVELOPE)), 48);
    expect(t.inset).toBe(false);
    expect(t.bands).toHaveLength(4);
    for (const b of t.bands) {
      expect(b.depth).toBeCloseTo(0.914, 6);
      expect(b.width).toBeGreaterThanOrEqual(0.762);
    }
  });

  it("should keep every band at the NEC 480 914 mm Condition-3 band at 120 V", () => {
    for (const b of floorTint(flag(golden(ENVELOPE)), 120).bands) expect(b.depth).toBeCloseTo(0.914, 6);
  });

  it("should keep the inset and band only the enclosed units in a mixed scene", () => {
    const t = floorTint(flag(golden(ENVELOPE), (i) => i !== 1), 48);
    expect(t.inset).toBe(true);
    expect(t.bands).toHaveLength(3);
  });

  it("should band a quarter-turned enclosed unit along +x, starting at its east face", () => {
    const scene = flag(quarterTurn(golden(ENVELOPE), 3));
    const b = floorTint(scene, 48).bands[3];
    const u = scene.cabinets[3];
    expect(b.width).toBeCloseTo(0.914, 6);
    expect(b.depth).toBeGreaterThanOrEqual(0.762);
    expect(Math.abs(b.x - b.width / 2 - (u.position.x + footprintOf(u).width / 2))).toBeLessThanOrEqual(TOL_M);
  });
});

describe("floorTint ↔ room-plan CLEARANCE hatch parity (ADR-035 D1)", () => {
  // [name, scene, pre-EBATT-780 hatch count, live hatch count]. EBATT-780: the open unit 1 (x 3.0–4.0 m) hatches four
  // arms, its side arms trimmed where rack-0 ends at 2.4 m and rack-2 starts at 4.5 m; an enclosed band is one region.
  const cases: [string, SceneData, number, number][] = [
    ["all enclosed", flag(golden(ENVELOPE)), 4, 4],
    ["mixed (unit 1 open)", flag(golden(ENVELOPE), (i) => i !== 1), 4, 7],
    ["quarter-turned unit 3", flag(quarterTurn(golden(ENVELOPE), 3)), 4, 4],
  ];
  it.each(cases)("should match every band one-to-one to a CLEARANCE hatch region: %s", (_, scene, legacyCount, hatchCount) => {
    const bands = floorTint(scene, 48).bands;
    const legacy = hatchBands(scene, 48, true);
    expect(legacy).toHaveLength(legacyCount);
    expect(legacy.length - bands.length).toBe(scene.cabinets.filter((u) => !u.enclosed).length);
    const regions = hatchBands(scene, 48);
    expect(regions).toHaveLength(hatchCount);
    const idx = matchIndex(bands, regions);
    expect(idx).not.toContain(-1);
    expect(new Set(idx).size).toBe(bands.length);
  });
});

describe("RoomEnvelope floor tint (#1629)", () => {
  const treeWith = (tint?: FloorTint): El[] => walk(roomEnvelopeMod.default({ ...ROOM, tint }) as El);
  const clearance = (els: El[]): El[] =>
    els.filter((e) => e.type === "mesh" && walk(e).some((c) => c.type === "meshStandardMaterial" && c.props.color === "#22c55e"));
  const geomArgs = (m: El): unknown => walk(m).find((c) => c.type === "planeGeometry")?.props.args;
  const material = (m: El): El => walk(m).find((c) => c.type === "meshStandardMaterial")!;
  const B1: FloorTintBand = { x: -1, z: -0.943, width: 0.8, depth: 0.914 };
  const B2: FloorTintBand = { x: 1.2, z: 0.5, width: 0.914, depth: 1 };

  it("should draw exactly today's inset when no tint is passed", () => {
    const planes = clearance(tree());
    expect(planes).toHaveLength(1);
    const [l, w] = geomArgs(planes[0]) as [number, number];
    expect(l).toBeCloseTo(ROOM.length - 1.828, 9);
    expect(w).toBeCloseTo(ROOM.width - 1.828, 9);
    expect(planes[0].props.position).toEqual([0, 0.001, 0]);
    expect("depthWrite" in material(planes[0]).props).toBe(false);
  });

  it("should draw no clearance plane when the tint drops the inset and has no band", () => {
    expect(clearance(treeWith({ inset: false, bands: [] }))).toHaveLength(0);
  });

  it("should draw one anonymous, depth-write-off plane per band and add no text", () => {
    const els = treeWith({ inset: false, bands: [B1, B2] });
    const planes = clearance(els);
    expect(planes).toHaveLength(2);
    planes.forEach((m, i) => {
      const b = [B1, B2][i];
      expect(m.props.position).toEqual([b.x, 0.002, b.z]);
      expect(geomArgs(m)).toEqual([b.width, b.depth]);
      expect(material(m).props.depthWrite).toBe(false);
      expect(material(m).props.opacity).toBe(0.08);
      expect(m.props.name).toBeUndefined();
    });
    expect(els.filter((e) => e.type === Text)).toHaveLength(4);
  });
});
