/**
 * EBATT-756 (DL-2) §8.A runtime acceptance, browser-free: a one-span dimension chain carries no overall dimension.
 *
 *   RA-756a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() plus the wall-12u-600
 *            equipment rack → 200; ELEVATION_2D is one E-01 sheet whose only view is `equipment-front`.
 *   RA-756b  that view has exactly one horizontal DimLine: 0 → 600, valueMm 600, tier 1.
 *   RA-756c  its vertical chain keeps its overall: 4 vertical DimLines over the 4 ticks of one 2 RU run, the single
 *            line on the highest tier (≥ 2) runs 0 → 583.4 with valueMm 583, and the run ends at 10 and 12 RU but not
 *            at the interior 11 RU. EBATT-807 (PRD S4-5, OD-5) is why it is 4, not 5: the per-slot count is kept as
 *            PRE_P06_WALL_VERTICAL_DIMS on revertP06View (the pre-change chain), so the old value is still asserted.
 *   RA-756d  POST prepare with cabinetBody() alone → 200, and E-01's `front` view keeps one horizontal overall: a
 *            tier ≥ 2 DimLine from its lowest to its highest horizontal tick, over ≥ 3 horizontal DimLines.
 *   RA-756e  no view of either response carries two DimLines with the same axis, end points and valueMm.
 *   RA-756f  POST …/drawings/dxf with a 4 × 3 m room and no cabinets → 200 application/dxf with 10 DIM LINEs and
 *            2 DIM TEXTs (per one-span axis: one dimension line, two extension lines, two ticks; one figure).
 *
 * Fails on 4c7d06f4f: E-01 `equipment-front` has two horizontal DimLines, 600 on tier 1 and 600 on tier 2 (756b,
 * 756e); the empty room's DXF has 16 DIM LINEs and 4 DIM TEXTs (756f).
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-756-one-span-chain
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { RU_MM } from "../src/lib/calculations/shared/ru-slotting-types";
import { revertP06View } from "../src/lib/drawings/__tests__/fixtures/e807-rack-runs-revert";
import type { EquipmentDrawingInputs } from "../src/lib/drawings/project-equipment-rack";
import type { DimLine, DrawingSheet, DrawingView } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
/** EQUIPMENT_FRONT_VIEW_ID (src/lib/drawings/project-equipment-rack.ts:77). */
const EQUIPMENT_VIEW_ID = "equipment-front";
/** Copied from the prepare route test's EQUIPMENT_FIXTURE (drawings/prepare/__tests__/route.test.ts:364-373). */
const EQUIPMENT: EquipmentDrawingInputs = {
  profileName: "wall-12u-600", widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: "unreviewed",
  slots: [
    { startRu: 12, ruHeight: 1, componentType: "dc_distribution", label: "1U MCB distribution",
      modelNumber: "D00001.022", reviewStatus: "unreviewed" },
    { startRu: 11, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf",
      modelNumber: "C10032.010", moduleSlots: 6, modulesFitted: 5, reviewStatus: "unreviewed" },
  ],
};
/** EBATT-807: vertical ticks 0, 10/12 RU and the body top — RU 11 and 12 are one run (4 lines, 3 features + overall). */
const WALL_VERTICAL_DIMS = 4;
/** The superseded per-slot count (5), asserted forward on the reverted view so the old value stays pinned. */
const PRE_P06_WALL_VERTICAL_DIMS = 5;
const EMPTY_ROOM = { roomLengthM: 4, roomWidthM: 3, cabinets: [], ports: [] };
/** Two one-span axes, each 1 dimension line + 2 extension lines + 2 ticks, and 1 figure. */
const EMPTY_ROOM_DIM_LINES = 10;
const EMPTY_ROOM_DIM_TEXTS = 2;

interface Reply { status: number; contentType: string; text: string }
type SheetsByType = Partial<Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>>;

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const count = (s: string, sub: string): number => s.split(sub).length - 1;
const onAxis = (v: DrawingView, axis: DimLine["axis"]): DimLine[] => v.dimLines.filter((d) => d.axis === axis);
const ends = (d: DimLine): number[] => (d.axis === "horizontal" ? [d.from.x, d.to.x] : [d.from.y, d.to.y]);
const show = (ds: DimLine[]): string => ds.map((d) => `${d.valueMm}@t${d.tier}`).join(", ") || "none";

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-756 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** sheetsByType from a 200 prepare, or the failure text. */
async function prepare(body: unknown): Promise<SheetsByType | string> {
  const r = await post("prepare", body);
  if (r.status !== 200) return `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: SheetsByType } };
  return env.result?.sheetsByType ?? "prepare 200 without result.sheetsByType";
}

const st: { equipment: SheetsByType | null; cabinet: SheetsByType | null; reason: string } = {
  equipment: null, cabinet: null, reason: "not called",
};
const equipmentView = (): DrawingView | undefined =>
  st.equipment?.ELEVATION_2D?.[0]?.views.find((v) => v.id === EQUIPMENT_VIEW_ID);

async function leg756a(): Promise<LegVerdict> {
  const r = await prepare({ ...cabinetBody(), equipment: EQUIPMENT });
  if (typeof r === "string") return (st.reason = r);
  st.equipment = r;
  const elevation = r.ELEVATION_2D ?? [];
  return firstFailure([
    [elevation.length === 1 && elevation[0].sheetNo === "E-01",
      `ELEVATION_2D sheets: ${elevation.map((s) => s.sheetNo).join(", ") || "none"} (want E-01 only)`],
    [elevation[0]?.views.map((v) => v.id).join(",") === EQUIPMENT_VIEW_ID,
      `E-01 views: ${elevation[0]?.views.map((v) => v.id).join(", ") ?? "none"} (want ${EQUIPMENT_VIEW_ID})`],
  ]);
}

async function leg756b(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const h = onAxis(v, "horizontal");
  const [d] = h;
  return firstFailure([
    [h.length === 1, `${h.length} horizontal DimLines (want 1): ${show(h)}`],
    [d !== undefined && d.from.x === 0 && d.to.x === EQUIPMENT.widthMm && d.valueMm === EQUIPMENT.widthMm && d.tier === 1,
      `horizontal DimLines ${show(h)} (want one 600 from 0 to 600 on tier 1)`],
  ]);
}

async function leg756c(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const vertical = onAxis(v, "vertical");
  const top = Math.max(0, ...vertical.map((d) => d.tier));
  const overall = vertical.filter((d) => d.tier === top);
  const [o] = overall;
  const tickEnds = vertical.flatMap(ends);
  const runEnds = [0, 10 * RU_MM, 12 * RU_MM].every((y) => tickEnds.includes(y)) && !tickEnds.includes(11 * RU_MM);
  const reverted = onAxis(revertP06View(v, EQUIPMENT), "vertical");
  return firstFailure([
    [vertical.length === WALL_VERTICAL_DIMS, `${vertical.length} vertical DimLines (want ${WALL_VERTICAL_DIMS}): ${show(vertical)}`],
    [top >= 2 && overall.length === 1 && o.from.y === 0 && o.to.y === EQUIPMENT.heightMm
      && o.valueMm === Math.round(EQUIPMENT.heightMm), `vertical overall missing or wrong: ${show(overall)} on tier ${top}`],
    [runEnds, `vertical ends do not stop at the run (0, 10 RU, 12 RU; not 11 RU): ${tickEnds.join(", ")}`],
    [reverted.length === PRE_P06_WALL_VERTICAL_DIMS,
      `reverted per-slot chain ${reverted.length} vertical DimLines (want ${PRE_P06_WALL_VERTICAL_DIMS}): ${show(reverted)}`],
  ]);
}

async function leg756d(): Promise<LegVerdict> {
  const r = await prepare(cabinetBody());
  if (typeof r === "string") return r;
  st.cabinet = r;
  const front = r.ELEVATION_2D?.find((s) => s.sheetNo === "E-01")?.views.find((v) => v.id === "front");
  if (!front) return "cabinet prepare has no E-01 front view";
  const h = onAxis(front, "horizontal");
  const all = h.flatMap(ends);
  const [lo, hi] = [Math.min(...all), Math.max(...all)];
  const overall = h.filter((d) => d.tier >= 2 && Math.min(...ends(d)) === lo && Math.max(...ends(d)) === hi);
  return firstFailure([[h.length >= 3 && overall.length === 1, `E-01 front horizontal: ${show(h)} (want ≥ 3 with one overall ${lo} → ${hi})`]]);
}

/** "<sheet> <view> <key>" for every DimLine that repeats an earlier one in its view. */
function repeats(sheets: SheetsByType): string[] {
  const out: string[] = [];
  for (const s of Object.values(sheets).flatMap((x) => x ?? [])) {
    for (const v of s.views) {
      const seen = new Set<string>();
      for (const d of v.dimLines) {
        const key = `${d.axis} (${d.from.x},${d.from.y})→(${d.to.x},${d.to.y}) ${d.valueMm}`;
        if (seen.has(key)) out.push(`${s.sheetNo} ${v.id} ${key}`);
        seen.add(key);
      }
    }
  }
  return out;
}

async function leg756e(): Promise<LegVerdict> {
  if (!st.equipment || !st.cabinet) return `missing a prepare response (${st.reason})`;
  const found = [...repeats(st.equipment), ...repeats(st.cabinet)];
  return firstFailure([[found.length === 0, `repeated dimensions: ${found.join("; ")}`]]);
}

async function leg756f(): Promise<LegVerdict> {
  const r = await post("dxf", { room: EMPTY_ROOM });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
  }
  const lines = count(r.text, "0\nLINE\n8\nDIM\n");
  const texts = count(r.text, "0\nTEXT\n8\nDIM\n");
  return firstFailure([
    [lines === EMPTY_ROOM_DIM_LINES, `${lines} DIM LINEs (want ${EMPTY_ROOM_DIM_LINES})`],
    [texts === EMPTY_ROOM_DIM_TEXTS, `${texts} DIM TEXTs (want ${EMPTY_ROOM_DIM_TEXTS})`],
  ]);
}

const probe = createProbe("[§8.A] EBATT-756 DL-2 one-span chains");

async function main(): Promise<void> {
  await probe.leg("756a", leg756a);
  await probe.leg("756b", leg756b);
  await probe.leg("756c", leg756c);
  await probe.leg("756d", leg756d);
  await probe.leg("756e", leg756e);
  await probe.leg("756f", leg756f);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("756-main", errorText(err));
  probe.finish();
});
