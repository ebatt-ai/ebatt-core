/** EBATT-313 Sprint 2 — detail-scene pins (spec §4.2 cases 1–5 as T1–T5,
 *  plan §4.2). Pure geometry — no React/R3F, no WebGL. */
import { describe, it, expect } from "vitest";
import {
  DETAIL_SCENE, doorPanels, grilleSlatYs, terminalLocalOffsets, intercellLinks,
} from "../detail-scene";

// Open-rack test fixture battery dims (open-rack.test.tsx:59), meters.
const batteryM = { width: 0.21, height: 0.26, depth: 0.175 };
const W = 0.8; // representative cabinet width (m)
const THETA = DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD;

describe("doorPanels (T1)", () => {
  it("should return one full-width open front panel for single_front", () => {
    const panels = doorPanels("single_front", W);
    expect(panels).toHaveLength(1);
    expect(panels[0].face).toBe("front");
    expect(Math.abs(panels[0].spanM)).toBe(W);
    expect(Math.abs(panels[0].openRad)).toBe(THETA);
  });

  it("should return two half-width panels on opposite hinges with opposite swing for double_front", () => {
    const panels = doorPanels("double_front", W);
    expect(panels).toHaveLength(2);
    expect(panels.every((p) => p.face === "front")).toBe(true);
    expect(panels.map((p) => p.hingeX).sort((a, b) => a - b)).toEqual([-W / 2, W / 2]);
    for (const p of panels) expect(Math.abs(p.spanM)).toBe(W / 2);
    expect(panels[0].openRad).not.toBe(0);
    expect(Math.sign(panels[0].openRad)).toBe(-Math.sign(panels[1].openRad));
  });

  it("should return an open front panel plus a closed rear panel for front_rear", () => {
    const panels = doorPanels("front_rear", W);
    expect(panels).toHaveLength(2);
    const front = panels.find((p) => p.face === "front");
    const rear = panels.find((p) => p.face === "rear");
    expect(front).toBeDefined();
    expect(rear).toBeDefined();
    expect(rear!.openRad).toBe(0);
    expect(Math.abs(rear!.spanM)).toBe(W);
    expect(front!.openRad).not.toBe(0);
  });

  it("should return no panels for front_access", () => {
    expect(doorPanels("front_access", W)).toEqual([]);
  });

  it("should treat undefined as single_front (deep equality)", () => {
    expect(doorPanels(undefined, W)).toEqual(doorPanels("single_front", W));
  });
});

describe("grilleSlatYs (T2)", () => {
  it("should center two slats in a 0.05 m band at the 0.02 m pitch", () => {
    const ys = grilleSlatYs(0.05);
    expect(ys).toHaveLength(2);
    // F-C: float repr — (0.05 − 0.02)/2 is 0.015000000000000001, not 0.015.
    expect(ys[0]).toBeCloseTo(0.015, 10); expect(ys[1]).toBeCloseTo(0.035, 10);
    expect(ys[0] + ys[1]).toBeCloseTo(0.05, 10); // centered: first + last = band
  });

  it("should return no slats for zero, sub-pitch, negative, or non-finite bands", () => {
    for (const band of [0, 0.019, -0.05, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(grilleSlatYs(band)).toEqual([]);
    }
  });
});

describe("terminalLocalOffsets (T3)", () => {
  it("should place both posts on the top face, symmetric in X, inset on the +Z side", () => {
    const [a, b] = terminalLocalOffsets(batteryM);
    const topY = batteryM.height / 2 + DETAIL_SCENE.TERMINAL_HEIGHT_M / 2;
    for (const post of [a, b]) expect(post.y).toBe(topY);
    expect(a.y).toBe(0.139);
    expect(a.x).toBe(-b.x);
    expect(b.x).toBeCloseTo(0.05775, 10);
    expect(a.z).toBe(b.z);
    expect(a.z).toBeCloseTo(0.030625, 10);
    expect(a.z).toBeGreaterThan(0);
  });

  it("should keep both posts inside the battery footprint", () => {
    for (const post of terminalLocalOffsets(batteryM)) {
      expect(Math.abs(post.x)).toBeLessThan(batteryM.width / 2);
      expect(post.z).toBeLessThan(batteryM.depth / 2);
    }
  });
});

describe("intercellLinks (T4)", () => {
  const postSpread = (DETAIL_SCENE.TERMINAL_SPREAD * batteryM.width) / 2;
  const postY = batteryM.height / 2 + DETAIL_SCENE.TERMINAL_HEIGHT_M / 2;
  const row1Y = 0.3;
  const xs = [0, 0.25, 0.5]; // 0.25 m pitch ≥ 0.21 m width — non-overlapping
  const grid = [...xs.map((x) => ({ x, y: 0, z: 0 })), ...xs.map((x) => ({ x, y: row1Y, z: 0 }))];

  it("should link adjacent same-row pairs only: a 2-row × 3-column grid yields 4 links", () => {
    const links = intercellLinks(grid, batteryM);
    expect(links).toHaveLength(4);
    const linkYs = links.map((l) => l.y);
    expect(linkYs.filter((y) => y === 0 + postY)).toHaveLength(2);
    expect(linkYs.filter((y) => y === row1Y + postY)).toHaveLength(2);
  });

  it("should size each link to the x-gap minus two post spreads", () => {
    for (const link of intercellLinks(grid, batteryM)) {
      expect(link.lengthM).toBeCloseTo(0.25 - 2 * postSpread, 10);
      expect(link.lengthM).toBeGreaterThan(0);
    }
  });

  it("should return no links for a single battery", () => {
    expect(intercellLinks([{ x: 0, y: 0, z: 0 }], batteryM)).toEqual([]);
  });

  it("should place links exactly at the terminal-post y/z offsets (plan D1 coincidence invariant)", () => {
    const [link] = intercellLinks([{ x: 0, y: 0, z: 0 }, { x: 0.25, y: 0, z: 0 }], batteryM);
    const [post] = terminalLocalOffsets(batteryM);
    expect(link.y).toBe(post.y);
    expect(link.z).toBe(post.z);
  });
});

describe("DETAIL_SCENE pins (T5)", () => {
  it("should keep the terminal LOD tighter than the trim LOD and the door angle inside (0, PI)", () => {
    expect(DETAIL_SCENE.TERMINAL_LOD_DISTANCE_M).toBeLessThan(DETAIL_SCENE.TRIM_LOD_DISTANCE_M);
    expect(DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD).toBeGreaterThan(0);
    expect(DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD).toBeLessThan(Math.PI);
  });

  it("should keep every *_M dimension positive", () => {
    const dims = Object.entries(DETAIL_SCENE).filter(([key]) => key.endsWith("_M"));
    expect(dims).toHaveLength(13);
    for (const [, v] of dims) { expect(typeof v).toBe("number"); expect(v).toBeGreaterThan(0); }
  });

  it("should keep terminal placement ratios inside (0, 1) so posts stay inside any footprint (D5)", () => {
    for (const r of [DETAIL_SCENE.TERMINAL_SPREAD, DETAIL_SCENE.TERMINAL_FACE_INSET]) {
      expect(r).toBeGreaterThan(0);
      expect(r).toBeLessThan(1);
    }
  });
});
