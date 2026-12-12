/**
 * EBATT-808 (P05) Sprint 4 §8.A RA-751g/h/i, split out of verify-ebatt-751-dim-margins.ts so that probe stays under
 * its 300 lines (the ebatt-624/626/632 scripts/lib precedent). Part of leg 3060's one §8.A artefact.
 *
 *   RA-751g  prepare with cabinetBody() plus the set-4 42U rack (SET4_RACK) → 200; ELEVATION_2D holds one E-01 whose
 *            `equipment-front` view composed at scaleDenominator 10 (was 20 on the 566.85 pt view height) and whose
 *            sheetY + heightPt reaches below the old 190 pt strip's top (623.5433 pt); sheetViolations [] on every
 *            returned sheet.
 *   RA-751h  prepare with the pumped room (6 × 4 m, PUMP_ROWS cabinets at one centre placement) → 200; FLOOR is
 *            exactly S-01/S-02/S-03, S-02 titled `Battery Room Layout Plan (continued)` with no views, sheetCount 3
 *            and sheetIndex 1/2/3, the two equipment pages' data rows (each page's first bom row is the repeated
 *            header) are exactly the tags C1…C45, and sheetViolations is [] on all three.
 *   RA-751i  prepare with the probe's 8 × 5 m room (a vent on each wall) → 200; two FLOOR (S-01/S-02), two
 *            ELEVATION_2D (E-01/E-02), no continuation anywhere, sheetViolations [] on S-01/E-01/E-02.
 *
 * The spec's RA-751h room (60 × 40 m) cannot be drawn on A3: at the highest STANDARD_SCALES step 1:100 its 60 m side
 * is 1700.79 pt against the 869.51 pt drawable width (measured), so placeViews overflows and sheetViolations is
 * non-empty. Since the pump only needs enough schedule rows to overflow the measured column, the 6 × 4 m room below
 * is used instead and measured clean (plan drift R2). Relative imports only: the probe imports this module under tsx.
 */
import { cabinetBody } from "./ebatt-627-distswmodel-fixtures";
import { sheetViolations } from "../../src/lib/drawings/__tests__/fixtures/df1-paper-acceptance";
import { SET4_RACK } from "../../src/lib/drawings/__tests__/fixtures/e807-set4-rack";
import type { RoomPlanInputs } from "../../src/lib/drawings/sheet-composer";
import {
  rowHeightPt, SCHEDULE_CONTENT_WIDTH_PT, SCHEDULE_LINE_FACTOR, SCHEDULE_TABLE_GAP_PT, SCHEDULE_TITLE_FONT_PT,
  SCHEDULE_TITLE_GAP_PT,
} from "../../src/lib/drawings/schedule-pagination";
import { A3_HEIGHT_PT, FRAME_INSET_PT, SCHEDULE_COLUMN_HEIGHT_PT } from "../../src/lib/drawings/sheet-layout";
import type { DrawingSheet, DrawingView } from "../../src/lib/drawings/sheet-model";

/** One authenticated drawings POST's reply (the probe's helper is structurally the same). */
export interface Reply { status: number; contentType: string; text: string }
export type Post = (path: "prepare" | "dxf", body: unknown) => Promise<Reply>;
export type LegVerdict = string | null;

/** The old full-width title strip's top edge (pt), frozen: A3 − frame − the removed 190 pt strip. */
const OLD_STRIP_TOP_PT = A3_HEIGHT_PT - FRAME_INSET_PT - 190; // 623.5433
/** SET4_RACK's `equipment-front` view id (EQUIPMENT_FRONT_VIEW_ID, src/lib/drawings/project-equipment-rack.ts). */
const EQUIPMENT_FRONT_VIEW_ID = "equipment-front";
const BODY_SLICE = 300;

/** A4/A5: the pumped row count derived from the measured column, never a literal. */
const SAMPLE_ROW = { cells: ["C1", "Battery", "600 × 800 mm", "Battery"] };
const ROW_PT = rowHeightPt(SAMPLE_ROW, 4, SCHEDULE_CONTENT_WIDTH_PT); // 9.6
const OVERHEAD_PT = SCHEDULE_TITLE_FONT_PT * SCHEDULE_LINE_FACTOR
  + SCHEDULE_TITLE_GAP_PT + SCHEDULE_TABLE_GAP_PT; // 18.4
export const PUMP_ROWS = Math.ceil((SCHEDULE_COLUMN_HEIGHT_PT - OVERHEAD_PT) / ROW_PT) + 2; // 45

/** The pumped room (plan drift R2: the spec's 60 × 40 m room is undrawable at 1:100). */
const PUMP_ROOM: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 4,
  cabinets: Array.from({ length: PUMP_ROWS }, (_, i) => ({
    rackId: `C${String(i + 1).padStart(2, "0")}`, role: "battery" as const, xM: 3, yM: 2, widthM: 0.6, depthM: 0.8,
  })),
  ports: [],
};

/** RA-751i: the probe's 8 × 5 m room, copied from verify-ebatt-751-dim-margins.ts (probes import nothing from
 *  each other); R1 at (3, 2), a vent on each wall. */
const PROBE_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: "R1", role: "battery", xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: "p-s", wall: "south", offsetM: 4, type: "outlet" },
    { id: "p-w", wall: "west", offsetM: 2.5, type: "inlet" },
    { id: "p-n", wall: "north", offsetM: 2, type: "inlet" },
    { id: "p-e", wall: "east", offsetM: 2.5, type: "outlet" },
  ],
};

interface SheetsByType { FLOOR?: DrawingSheet[]; ELEVATION_2D?: DrawingSheet[]; FLOOR3D?: DrawingSheet[] }
interface Prepared {
  floor: DrawingSheet[];
  elevation: DrawingSheet[];
  floor3d: DrawingSheet[];
  all: DrawingSheet[];
}

/** 200 prepare of `body`, parsed; or the reason there is no sheet set. */
async function prepareFor(post: Post, body: unknown): Promise<Prepared | string> {
  const r = await post("prepare", body);
  if (r.status !== 200) return `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  let env: { result?: { sheetsByType?: SheetsByType } };
  try {
    env = JSON.parse(r.text) as typeof env;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return `prepare 200 with non-JSON body (${why}): ${r.text.slice(0, BODY_SLICE)}`;
  }
  const types = env.result?.sheetsByType;
  if (!types) return "prepare 200 without result.sheetsByType";
  const floor = types.FLOOR ?? [];
  const elevation = types.ELEVATION_2D ?? [];
  const floor3d = types.FLOOR3D ?? [];
  return { floor, elevation, floor3d, all: [...floor, ...elevation, ...floor3d] };
}

/** First sheetViolations entry on any of `sheets`, naming its sheet, or null. */
function violationsOn(sheets: readonly DrawingSheet[]): string | null {
  for (const sheet of sheets) {
    const v = sheetViolations(sheet);
    if (v.length > 0) return `${sheet.sheetNo}: ${v.length} violation(s), first: ${v[0]}`;
  }
  return null;
}

const sameList = (got: readonly string[], want: readonly string[]): boolean =>
  got.length === want.length && got.every((v, i) => v === want[i]);

const findView = (sheet: DrawingSheet | undefined, id: string): DrawingView | undefined =>
  sheet?.views.find((v) => v.id === id);

/** RA-751g: the set-4 E-01 at 1:10, reaching below the old strip, every sheet clean. */
export async function leg751g(post: Post): Promise<LegVerdict> {
  const st = await prepareFor(post, { ...cabinetBody(), equipment: SET4_RACK });
  if (typeof st === "string") return st;
  const e01s = st.elevation.filter((s) => s.sheetNo === "E-01");
  if (e01s.length !== 1) return `${e01s.length} E-01 sheet(s) in ELEVATION_2D (want 1)`;
  const front = findView(e01s[0], EQUIPMENT_FRONT_VIEW_ID);
  if (!front) return `E-01 has no ${EQUIPMENT_FRONT_VIEW_ID} view`;
  if (front.scaleDenominator !== 10) return `set-4 ${EQUIPMENT_FRONT_VIEW_ID} scaleDenominator ${String(front.scaleDenominator)} (want 10)`;
  if (!front.viewport) return `set-4 ${EQUIPMENT_FRONT_VIEW_ID} is not placed`;
  const bottom = front.viewport.sheetY + front.viewport.heightPt;
  if (!(bottom > OLD_STRIP_TOP_PT)) {
    return `set-4 ${EQUIPMENT_FRONT_VIEW_ID} bottom ${bottom} does not reach below the old strip top ${OLD_STRIP_TOP_PT}`;
  }
  return violationsOn(st.all);
}

/** RA-751h: the pumped schedule continues onto S-02 with the 45 tags partitioned and every sheet clean. */
export async function leg751h(post: Post): Promise<LegVerdict> {
  const st = await prepareFor(post, { ...cabinetBody(), room: PUMP_ROOM });
  if (typeof st === "string") return st;
  if (!sameList(st.floor.map((s) => s.sheetNo), ["S-01", "S-02", "S-03"])) {
    return `FLOOR sheetNos ${JSON.stringify(st.floor.map((s) => s.sheetNo))} (want ["S-01","S-02","S-03"])`;
  }
  const titles = ["Battery Room Layout Plan", "Battery Room Layout Plan (continued)", "Schedules & Notes"];
  if (!sameList(st.floor.map((s) => s.title), titles)) {
    return `FLOOR titles ${JSON.stringify(st.floor.map((s) => s.title))} (want ${JSON.stringify(titles)})`;
  }
  for (const sheet of st.floor) {
    if (sheet.titleBlock.sheetCount !== 3) return `${sheet.sheetNo} sheetCount ${sheet.titleBlock.sheetCount} (want 3)`;
  }
  if (!sameList(st.floor.map((s) => String(s.titleBlock.sheetIndex)), ["1", "2", "3"])) {
    return `sheetIndex ${JSON.stringify(st.floor.map((s) => s.titleBlock.sheetIndex))} (want [1,2,3])`;
  }
  if (st.floor[1].views.length !== 0) return `the continuation carries ${st.floor[1].views.length} view(s) (want 0)`;
  // The two equipment pages: each bom starts with the repeated header row, the rest are the cabinet tags in order.
  const tags = st.floor.slice(0, 2).flatMap((s) => (s.bom ?? []).slice(1).map((r) => r.cells[0]));
  const wantTags = Array.from({ length: PUMP_ROWS }, (_, i) => `C${i + 1}`);
  if (!sameList(tags, wantTags)) {
    return `equipment tags ${JSON.stringify(tags.slice(0, 5))}… (${tags.length}) (want C1…C${PUMP_ROWS})`;
  }
  return violationsOn(st.floor);
}

/** RA-751i: an ordinary room still composes two FLOOR / two ELEVATION_2D with no continuation, clean. */
export async function leg751i(post: Post): Promise<LegVerdict> {
  const st = await prepareFor(post, { ...cabinetBody(), room: PROBE_ROOM });
  if (typeof st === "string") return st;
  if (!sameList(st.floor.map((s) => s.sheetNo), ["S-01", "S-02"])) {
    return `FLOOR sheetNos ${JSON.stringify(st.floor.map((s) => s.sheetNo))} (want ["S-01","S-02"])`;
  }
  if (!sameList(st.elevation.map((s) => s.sheetNo), ["E-01", "E-02"])) {
    return `ELEVATION_2D sheetNos ${JSON.stringify(st.elevation.map((s) => s.sheetNo))} (want ["E-01","E-02"])`;
  }
  const continuation = st.all.find((s) => s.title.endsWith(" (continued)"));
  if (continuation) return `${continuation.sheetNo} is a continuation (want none)`;
  const named: DrawingSheet[] = [];
  for (const no of ["S-01", "E-01", "E-02"]) {
    const sheet = st.all.find((s) => s.sheetNo === no);
    if (!sheet) return `no ${no} sheet`;
    named.push(sheet);
  }
  return violationsOn(named);
}
