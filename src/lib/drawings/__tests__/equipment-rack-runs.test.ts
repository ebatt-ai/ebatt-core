import { describe, it, expect } from "vitest";
import { RU_MM } from "../../calculations/shared/ru-slotting-types";
import { projectEquipmentRack, type EquipmentDrawingInputs } from "../project-equipment-rack";
import type { DimLine, DrawingView } from "../sheet-model";
import { revertDl2View } from "./fixtures/dl2-overall-revert";
import { revertP06View } from "./fixtures/e807-rack-runs-revert";
import { SET4_RACK, SET4_RUN } from "./fixtures/e807-set4-rack";

// EBATT-807 (PRD S4-5, OD-5): the vertical chain ticks one span per maximal run of contiguous occupied RU.
// Every tick is asserted against its RU_MM expression — 12 * RU_MM is 533.4000000000001, so 533.4 would not
// compare equal — while printed figures (Math.round differences) are decimals, as the reader sees them.
// Fixtures WALL and FLOOR are the project-equipment-rack.test.ts copies (floor/plinth/roof arithmetic).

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

const onAxis = (v: DrawingView, axis: DimLine["axis"]): DimLine[] => v.dimLines.filter((d) => d.axis === axis);
const figures = (ds: DimLine[]): Array<[number, number]> => ds.map((d) => [d.valueMm, d.tier]);
const ends = (d: DimLine): number[] => (d.axis === "horizontal" ? [d.from.x, d.to.x] : [d.from.y, d.to.y]);
const verticalTicks = (v: DrawingView): number[] =>
  [...new Set(onAxis(v, "vertical").flatMap(ends))].sort((a, b) => a - b);

/** Local copy of the composer's module-private canonicalize, the project-equipment-rack.test.ts precedent. */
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

/** project-equipment-rack.test.ts:96 on 66d88d695: projectEquipmentRack(WALL) before EBATT-807. */
const PRE_EBATT_807_WALL_FRONT_SHA256 = "b64e3a1ff6803b320b307cbd59ce1006e8a0073b4479f94ffa96ad9b56e43cab";
/** project-equipment-rack.test.ts:95: the same view with EBATT-756's dropped overall re-inserted. */
const PRE_EBATT_756_WALL_FRONT_SHA256 = "0b445c4ed9a06028d2173e4e2b38726bf695ac451ab7dccdd9bfbdaa0894fd8f";

describe("projectEquipmentRack run ticks (EBATT-807)", () => {
  it("test 1: merges two adjacent wall slots into one 2 RU span", () => {
    const v = projectEquipmentRack(WALL);
    expect(figures(onAxis(v, "vertical"))).toEqual([[445, 1], [88, 1], [50, 1], [583, 2]]);
    expect(verticalTicks(v)).toEqual([0, 10 * RU_MM, 12 * RU_MM, 583.4]);
  });

  it("test 2: merges the floor fixture's four slots into one run and keeps DL-6 sums", () => {
    const vertical = onAxis(projectEquipmentRack(FLOOR), "vertical");
    expect(figures(vertical)).toEqual([[100, 1], [356, 1], [177, 1], [584, 1], [1217, 2]]);
    const features = vertical.slice(0, -1);
    expect(features.reduce((a, d) => a + d.valueMm, 0)).toBe(vertical[vertical.length - 1].valueMm);
  });

  it("test 3: the PRD set-4 42U rack prints one 178 mm span and no 44/45 figure", () => {
    const v = projectEquipmentRack(SET4_RACK);
    const vertical = onAxis(v, "vertical");
    expect(figures(vertical)).toEqual([[100, 1], [1689, 1], [178, 1], [50, 1], [2017, 2]]);
    expect(vertical.map((d) => d.valueMm)).not.toContain(44);
    expect(vertical.map((d) => d.valueMm)).not.toContain(45);
    const run = vertical.filter((d) => d.valueMm === 178);
    expect(run).toHaveLength(1);
    expect(ends(run[0])).toEqual([100 + SET4_RUN.lo * RU_MM, 100 + SET4_RUN.hi * RU_MM]);
    const numbers = v.labels.filter((l) => /^\d+$/.test(l.text)).map((l) => l.text);
    expect(numbers).toEqual(Array.from({ length: SET4_RACK.usableRu }, (_, i) => `${i + 1}`));
    const slotTexts = v.labels.filter((l) => l.anchor === "start").map((l) => l.text.split(" ")[0]);
    expect(slotTexts).toEqual(["U42", "U41", "U40", "U39"]);
  });

  it("test 4: a gap between occupied RU keeps two runs (adjacency, not merge everything)", () => {
    const spaced = { ...FLOOR, slots: FLOOR.slots.filter((s) => s.startRu === 12 || s.startRu === 9) };
    const vertical = onAxis(projectEquipmentRack(spaced), "vertical");
    expect(figures(vertical)).toEqual([[100, 1], [356, 1], [44, 1], [89, 1], [44, 1], [584, 1], [1217, 2]]);
    expect(vertical.map((d) => d.valueMm)).not.toContain(177);
  });

  it("test 5: the revert fixture recovers the pre-EBATT-807 bytes, newest-first", async () => {
    const wall = revertP06View(projectEquipmentRack(WALL), WALL);
    expect(figures(onAxis(wall, "vertical"))).toEqual([[445, 1], [44, 1], [44, 1], [50, 1], [583, 2]]);
    expect(verticalTicks(wall)).toEqual([0, 10 * RU_MM, 11 * RU_MM, 12 * RU_MM, 583.4]);
    const floor = revertP06View(projectEquipmentRack(FLOOR), FLOOR);
    expect(figures(onAxis(floor, "vertical")))
      .toEqual([[100, 1], [356, 1], [44, 1], [89, 1], [44, 1], [584, 1], [1217, 2]]);
    expect(await sha256Hex(JSON.stringify(canonicalize(wall)))).toBe(PRE_EBATT_807_WALL_FRONT_SHA256);
    expect(await sha256Hex(JSON.stringify(canonicalize(revertDl2View(wall))))).toBe(PRE_EBATT_756_WALL_FRONT_SHA256);
  });
});
