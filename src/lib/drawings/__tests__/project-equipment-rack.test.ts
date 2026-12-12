import { describe, it, expect } from "vitest";
import { RU_MM, type RackSlot } from "../../calculations/shared/ru-slotting-types";
import { RECTIFIER_DESIGN_AID_NOTE } from "../../calculations/shared/reference-only-parameters";
import { bridgeEquipmentElevationToScene } from "../../3d/equipment-scene-bridge";
import type { PositionedCabinet, SceneData } from "../../3d/scene-types";
import type { LayoutCandidate } from "../../spatial/types";
import { G1_SLOTS, P, ROWS, WALL_SLOTS, makeElevation } from "@/components/3d/__tests__/equipment-rack-fixtures";
import {
  EQUIPMENT_FRONT_VIEW_ID,
  equipmentDrawingInputsFromScene,
  equipmentSheetNotes,
  projectEquipmentRack,
  type EquipmentDrawingInputs,
} from "../project-equipment-rack";
import type { DrawingView, Label } from "../sheet-model";
import { revertDl2View } from "./fixtures/dl2-overall-revert";
import { revertP06View } from "./fixtures/e807-rack-runs-revert";

// EBATT-599 Sprint 1 — golden tests for the equipment-rack front elevation.
//
// Fixture facts: faceplate 483 wide → x = (600 − 483)/2 = 58.5; module field
// 440 → x0 = 80; slot labels at 600 + 40 = 640. WALL body 583.4 = 12 RU + 50
// roof (mount height 1300 excluded); FLOOR body 1216.8 = 100 plinth + 24 RU + 50.

const WALL: EquipmentDrawingInputs = {
  profileName: "wall-12u-600", widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: "unreviewed",
  slots: [
    { startRu: 12, ruHeight: 1, componentType: "dc_distribution", label: "1U MCB distribution",
      modelNumber: "D00001.022", reviewStatus: "unreviewed" },
    { startRu: 11, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf",
      modelNumber: "C10032.010", moduleSlots: 6, modulesFitted: 5, reviewStatus: "unreviewed" },
  ],
};

const FLOOR: EquipmentDrawingInputs = {
  profileName: "floor-24u-600", widthMm: 600, heightMm: 1216.8, plinthMm: 100, wallMounted: false,
  usableRu: 24, freeRu: 20, reviewStatus: "unreviewed",
  slots: [
    { startRu: 12, ruHeight: 1, componentType: "meter_panel", label: "Meter panel",
      modelNumber: "M00001.001", reviewStatus: "unreviewed" },
    { startRu: 10, ruHeight: 2, componentType: "mccb_panel", label: "MCCB panel",
      modelNumber: "P00002.002", reviewStatus: "unreviewed" },
    { startRu: 9, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf",
      modelNumber: "C10032.010", moduleSlots: 4, modulesFitted: 4, reviewStatus: "unreviewed" },
  ],
};

const FIXTURES: Array<[string, EquipmentDrawingInputs, number]> = [["WALL", WALL, 0], ["FLOOR", FLOOR, 100]];

const faceplates = (v: DrawingView): DrawingView["rects"] => v.rects.filter((r) => r.w === 483);
const slotLabels = (v: DrawingView): Label[] => v.labels.filter((l) => l.anchor === "start");
const verticalTicks = (v: DrawingView): number[] =>
  [...new Set(v.dimLines.filter((d) => d.axis === "vertical").flatMap((d) => [d.from.y, d.to.y]))]
    .sort((a, b) => a - b);

function numbersIn(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(numbersIn);
  return [];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Local copy of the composer's module-private canonicalize (recursive key-sort),
 *  the sheet-composer.test.ts precedent. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Golden for projectEquipmentRack(WALL), pinned on the EBATT-599 Sprint 1 implementation
// commit. Method: ran this test with a deliberately wrong expected value and copied the
// received digest of JSON.stringify(canonicalize(view)) from the failure. A re-pin must
// state its reason here (what changed in the geometry and why).
// EBATT-756 (DL-2) re-pin: the horizontal chain [0, 600] is one span, so its tier-2 overall 600, a repeat of
// the tier-1 600, is no longer emitted; re-inserting ONLY that line (revertDl2View) recovers 0b445c4e… exactly.
// EBATT-807 (OD-5) re-pin: the vertical chain ticks one span per run of contiguous occupied RU, so the wall slots'
// interior 11 * RU_MM tick is gone; revertP06View recovers b64e3a1f… (re-asserted in equipment-rack-runs.test.ts test 5).
const PRE_EBATT_756_WALL_FRONT_SHA256 = "0b445c4ed9a06028d2173e4e2b38726bf695ac451ab7dccdd9bfbdaa0894fd8f";
const WALL_FRONT_SHA256 = "6088dd675b587cdf1292723abf797afc2ab08866fa5cfd248fdd11859e15d6dd";

describe("projectEquipmentRack (EBATT-599 Sprint 1)", () => {
  it("case 1: emits the equipment-front view with no viewport or scale", () => {
    const v = projectEquipmentRack(WALL);
    expect(v.id).toBe(EQUIPMENT_FRONT_VIEW_ID);
    expect(v.id).toBe("equipment-front");
    expect(v.viewport).toBeUndefined();
    expect(v.scaleDenominator).toBeUndefined();
  });

  it("case 2: rects[0] is the body outline", () => {
    expect(projectEquipmentRack(WALL).rects[0]).toEqual({ x: 0, y: 0, w: 600, h: 583.4 });
  });

  it("case 3: draws one 483 mm faceplate per slot at its RU height", () => {
    const wall = faceplates(projectEquipmentRack(WALL));
    expect(wall).toHaveLength(2);
    wall.forEach((r) => expect(r.x).toBe(58.5));
    expect(wall[0].y).toBeCloseTo(11 * RU_MM, 9);
    expect(wall[1].y).toBeCloseTo(10 * RU_MM, 9);
    const floor = faceplates(projectEquipmentRack(FLOOR));
    expect(floor).toHaveLength(3);
    expect(floor[1].y).toBeCloseTo(100 + 9 * RU_MM, 9);
    expect(floor[1].h).toBeCloseTo(2 * RU_MM, 9);
  });

  it("case 4: draws sub-rack module cells, fitted ones cross-hatched left to right", () => {
    const v = projectEquipmentRack(WALL);
    const face = faceplates(v)[1];
    const cells = v.rects.filter((r) => r.w < 483 && r.y > face.y && r.y < face.y + face.h);
    expect(cells).toHaveLength(6);
    cells.forEach((c) => {
      expect(c.x).toBeGreaterThanOrEqual(face.x);
      expect(c.x + c.w).toBeLessThanOrEqual(face.x + face.w);
    });
    expect(v.hatches).toHaveLength(5);
    v.hatches.forEach((hatch, i) => {
      expect(hatch.pattern).toBe("cross");
      expect(hatch.region).toEqual(cells[i]);
    });
    const over = { ...WALL, slots: [{ ...WALL.slots[1], modulesFitted: 9 }] };
    expect(projectEquipmentRack(over).hatches).toHaveLength(6);
    const noSubrack = { ...WALL, slots: [WALL.slots[0]] };
    expect(projectEquipmentRack(noSubrack).rects).toHaveLength(2); // outline + faceplate
  });

  it("case 5: labels each slot at x = 640 with RU span, model, modules and review status", () => {
    const wall = slotLabels(projectEquipmentRack(WALL));
    expect(wall).toHaveLength(2);
    wall.forEach((l) => expect(l.at.x).toBe(640));
    expect(wall[1].text).toBe("U11 Flatpack S shelf (C10032.010) — 5/6 modules fitted [unreviewed]");
    const floor = slotLabels(projectEquipmentRack(FLOOR));
    expect(floor).toHaveLength(3);
    expect(floor[1].text.startsWith("U10–U11 ")).toBe(true);
  });

  it.each(FIXTURES)("case 6: %s RU scale ticks every RU boundary and numbers each RU", (_, e, base) => {
    const v = projectEquipmentRack(e);
    expect(v.polylines).toHaveLength(e.usableRu + 1);
    v.polylines.forEach((p, i) => expect(p.points[0].y).toBeCloseTo(base + i * RU_MM, 9));
    const numbers = v.labels.filter((l) => /^\d+$/.test(l.text));
    expect(numbers.map((l) => l.text)).toEqual(Array.from({ length: e.usableRu }, (__, i) => `${i + 1}`));
    expect(numbers[0].at.y).toBeCloseTo(base + RU_MM / 2, 9);
  });

  it("case 7: wall note present for WALL only; caption gives free RU", () => {
    const note = "Wall-mounted: underside 1300 mm above finished floor";
    const wall = projectEquipmentRack(WALL).labels.map((l) => l.text);
    expect(wall).toContain(note);
    expect(wall).toContain("wall-12u-600 — 10 of 12 RU free");
    expect(projectEquipmentRack(FLOOR).labels.map((l) => l.text)).not.toContain(note);
  });

  it("case 8: horizontal overall is 600; vertical ticks cover slots, plinth and body", () => {
    const wall = projectEquipmentRack(WALL);
    const horizontal = wall.dimLines.filter((d) => d.axis === "horizontal");
    expect(Math.max(...horizontal.map((d) => d.valueMm))).toBe(600);
    expect(horizontal).toHaveLength(1);
    expect(horizontal[0]).toMatchObject({ from: { x: 0 }, to: { x: 600 }, valueMm: 600, tier: 1 });
    const wallTicks = verticalTicks(wall);
    for (const y of [10 * RU_MM, 12 * RU_MM, 583.4]) expect(wallTicks).toContain(y);
    const floorTicks = verticalTicks(projectEquipmentRack(FLOOR));
    for (const y of [100, 100 + 8 * RU_MM, 100 + 12 * RU_MM, 1216.8]) expect(floorTicks).toContain(y);
  });

  it("case 8b: adjacent slot boundaries collapse to one tick; no zero-length dimension", () => {
    const expected: Array<[EquipmentDrawingInputs, number[]]> = [
      [WALL, [0, 10 * RU_MM, 12 * RU_MM, 583.4]],
      [FLOOR, [0, 100, 100 + 8 * RU_MM, 100 + 12 * RU_MM, 1216.8]],
    ];
    for (const [e, ticks] of expected) {
      const v = projectEquipmentRack(e);
      expect(verticalTicks(v)).toEqual(ticks);
      expect(v.dimLines.filter((d) => d.valueMm === 0)).toEqual([]);
      // ticks − 1 feature spans + 1 overall span
      expect(v.dimLines.filter((d) => d.axis === "vertical")).toHaveLength(ticks.length);
    }
  });

  it("case 9: extents cover the label column, caption and wall note; no NaN", () => {
    const wall = projectEquipmentRack(WALL).extentsMm;
    expect(wall.x).toBe(0);
    expect(wall.y).toBe(-200);
    expect(wall.w).toBe(1500);
    expect(wall.h).toBeCloseTo(933.4, 9);
    expect(projectEquipmentRack(FLOOR).extentsMm).toMatchObject({ x: 0, y: 0, w: 1500 });
    for (const e of [WALL, FLOOR]) {
      expect(numbersIn(projectEquipmentRack(e)).some(Number.isNaN)).toBe(false);
    }
  });

  it("case 10: deterministic, pure on frozen input, and golden-pinned", async () => {
    expect(projectEquipmentRack(WALL)).toEqual(projectEquipmentRack(WALL));
    const frozen = deepFreeze(structuredClone(WALL));
    expect(() => projectEquipmentRack(frozen)).not.toThrow();
    expect(projectEquipmentRack(frozen)).toEqual(projectEquipmentRack(WALL));
    const sha = await sha256Hex(JSON.stringify(canonicalize(projectEquipmentRack(WALL))));
    expect(sha).toBe(WALL_FRONT_SHA256);
  });

  it("case 10b: reverting the EBATT-807 run merge, then the EBATT-756 dropped overall, recovers the old bytes", async () => {
    const v = revertDl2View(revertP06View(projectEquipmentRack(WALL), WALL));
    expect(await sha256Hex(JSON.stringify(canonicalize(v)))).toBe(PRE_EBATT_756_WALL_FRONT_SHA256);
  });
});

// --- EBATT-599 Sprint 2: scene → wire converter and E-01 sheet notes ---------

/** A real bridge scene (the unit AND SceneData.equipmentRack), built the way the fixtures'
 *  equipmentUnit builds its unit; that helper returns the unit only, not the scene. */
function equipmentScene(profileId: string, slots: RackSlot[], freeRu: number): SceneData {
  const candidate: LayoutCandidate = {
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  };
  return bridgeEquipmentElevationToScene(
    candidate, { length: 8, width: 6, height: 3 }, makeElevation(profileId, slots, freeRu), P(profileId), ROWS,
    { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
  );
}

const wallScene = equipmentScene("wall-12u-600", WALL_SLOTS, 10);

describe("equipmentDrawingInputsFromScene (EBATT-599 Sprint 2)", () => {
  it("case 1: converts the wall bridge scene to mm at 0.1 mm, module keys on sub-racks only", () => {
    const e = equipmentDrawingInputsFromScene(wallScene);
    expect(e).toMatchObject({ widthMm: 600, plinthMm: 1300, wallMounted: true, usableRu: 12, freeRu: 10 });
    expect(e?.heightMm).toBe(583.4);
    const [dist, shelf] = e?.slots ?? [];
    expect(shelf).toMatchObject({ startRu: 11, moduleSlots: 6, modulesFitted: 5 });
    expect("moduleSlots" in dist).toBe(false);
    expect("modulesFitted" in dist).toBe(false);
    const floor = equipmentDrawingInputsFromScene(equipmentScene("floor-24u-600", G1_SLOTS, 20));
    expect(floor).toMatchObject({ heightMm: 1216.8, plinthMm: 100, wallMounted: false, usableRu: 24 });
  });

  it("case 2: null without the summary, for an empty scene and for a cabinet unit", () => {
    expect(equipmentDrawingInputsFromScene({ ...wallScene, equipmentRack: undefined })).toBeNull();
    expect(equipmentDrawingInputsFromScene({ ...wallScene, cabinets: [] })).toBeNull();
    const unit = wallScene.cabinets[0];
    if (unit.kind !== "equipmentRack") throw new Error(`expected equipmentRack, got ${unit.kind}`);
    const { elevation: _elevation, ...base } = unit;
    const cabinet: PositionedCabinet = { ...base, kind: "cabinet" };
    // The summary is kept, so only the unit-kind check can reject this scene.
    expect(equipmentDrawingInputsFromScene({ ...wallScene, cabinets: [cabinet] })).toBeNull();
  });

  it("case 3: round trip — the converted payload projects the Sprint 1 WALL geometry", () => {
    const converted = equipmentDrawingInputsFromScene(wallScene);
    if (!converted) throw new Error("expected a converted payload");
    const a = projectEquipmentRack(converted);
    const b = projectEquipmentRack(WALL);
    // Labels differ by design: the fixture names its slots "dist"/"shelf".
    expect(a.rects).toEqual(b.rects);
    expect(a.hatches).toEqual(b.hatches);
    expect(a.polylines).toEqual(b.polylines);
    expect(a.dimLines).toEqual(b.dimLines);
    expect(a.extentsMm).toEqual(b.extentsMm);
  });
});

describe("equipmentSheetNotes (EBATT-599 Sprint 2)", () => {
  it("case 4: WALL prints the design-aid note, envelope label, review status and wall line", () => {
    const notes = equipmentSheetNotes(WALL);
    expect(notes).toContain(RECTIFIER_DESIGN_AID_NOTE);
    expect(notes.some((n) => n.includes("Indicative (envelope)"))).toBe(true);
    expect(notes.some((n) => n.includes("unreviewed"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Wall-mounted: underside 1300 mm"))).toBe(true);
  });

  it("case 5: a verified FLOOR still prints the review line and has no wall line", () => {
    const notes = equipmentSheetNotes({ ...FLOOR, reviewStatus: "verified" });
    expect(notes.some((n) => /review status.*verified/.test(n))).toBe(true);
    expect(notes.some((n) => n.startsWith("Wall-mounted"))).toBe(false);
    expect(notes).toContain(RECTIFIER_DESIGN_AID_NOTE);
  });
});
