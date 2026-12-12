/**
 * EBATT-757 (DL-6) §8.A runtime acceptance, browser-free: a dimension chain's feature figures sum to its overall.
 *
 *   RA-757a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() plus the floor-24u-600
 *            equipment rack → 200; ELEVATION_2D is one E-01 sheet whose only view is `equipment-front`.
 *   RA-757b  that view's vertical chain reads 100, 356, 177, 584 under one overall 1217 from 0 to 1216.8: the four
 *            contiguous slots are one occupied run (EBATT-807, PRD S4-5, OD-5), and the superseded per-slot array
 *            100, 356, 44, 89, 44, 584 is asserted forward on revertP06View, so the old figures stay pinned.
 *   RA-757c  on every view of that response, each axis with two or more DimLines has one overall (the single line
 *            on its top tier, from its lowest to its highest end) and its other figures sum to the overall's.
 *            At least 3 chains are checked (the equipment vertical chain and both GA-plan axes).
 *   RA-757d  POST …/drawings/dxf for a 4 × 3 m room with battery cabinets at x = 1000.4 and 2000.8 mm → 200
 *            application/dxf whose DIM TEXT figures, sorted, are 1000, 1000, 1001, 1999, 2000, 3000, 4000.
 *
 * Fails on 56d51d084 (each figure Math.round(hi − lo)): the equipment chain ends 44, 583 and sums to 1216 under
 * 1217 (757b, 757c); the DXF horizontal chain reads 1000, 1000, 1999 under 4000 (757d).
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-757-chain-sums
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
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
/** Copied from project-equipment-rack.test.ts FLOOR: floor-24u-600, 100 plinth + 24 RU + 50 roof = 1216.8. */
const EQUIPMENT: EquipmentDrawingInputs = {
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
/** EBATT-807: ticks 0, 100, 455.6, 633.4, 1216.8 round to 0, 100, 456, 633, 1217 (RU 9-12 are one run). */
const EQUIPMENT_FEATURES = [100, 356, 177, 584];
/** The superseded per-slot figures (ticks 0, 100, 455.6, 500.05, 588.95, 633.4, 1216.8), kept as a forward
 *  assertion on the reverted view so the old chain stays pinned. */
const PRE_P06_EQUIPMENT_FEATURES = [100, 356, 44, 89, 44, 584];
const EQUIPMENT_OVERALL = 1217;
const EQUIPMENT_HEIGHT_MM = 1216.8;
/** Near edges at 1000.4 and 2000.8 mm: Math.round(hi − lo) would print 1000, 1000, 1999 (sum 3999) under 4000. */
const FRACTIONAL_ROOM = {
  roomLengthM: 4, roomWidthM: 3, ports: [],
  cabinets: [
    { rackId: "R1", role: "battery", xM: 1.0004, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: "R2", role: "battery", xM: 2.0008, yM: 1, widthM: 0.6, depthM: 0.8 },
  ],
};
/** Horizontal 1000, 1001, 1999 + overall 4000; vertical 1000, 2000 + overall 3000; sorted. */
const ROOM_DIM_FIGURES = [1000, 1000, 1001, 1999, 2000, 3000, 4000];
/** The equipment vertical chain and the cabinetBody() GA plan's two axes. */
const MIN_CHAINS = 3;
const DIM_TEXT = "0\nTEXT\n8\nDIM\n";

interface Reply { status: number; contentType: string; text: string }
type SheetsByType = Partial<Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>>;
interface Chain { features: DimLine[]; overall: DimLine }

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const onAxis = (v: DrawingView, axis: DimLine["axis"]): DimLine[] => v.dimLines.filter((d) => d.axis === axis);
const ends = (d: DimLine): number[] => (d.axis === "horizontal" ? [d.from.x, d.to.x] : [d.from.y, d.to.y]);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const show = (ds: DimLine[]): string => ds.map((d) => `${d.valueMm}@t${d.tier}`).join(", ") || "none";

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-757 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** The axis's overall and its feature lines, or a reason. An axis with ≥ 2 lines must carry exactly one line on
 *  its top tier spanning its lowest to its highest end (buildDimensionChains appends it after the features). */
function chainOf(v: DrawingView, axis: DimLine["axis"]): Chain | string {
  const lines = onAxis(v, axis);
  const all = lines.flatMap(ends);
  const top = Math.max(...lines.map((d) => d.tier));
  const tops = lines.filter((d) => d.tier === top);
  const [o] = tops;
  const spansAll = o !== undefined && Math.min(...ends(o)) === Math.min(...all) && Math.max(...ends(o)) === Math.max(...all);
  if (tops.length !== 1 || !spansAll) return `${v.id} ${axis}: no single overall on tier ${top} (${show(lines)})`;
  return { features: lines.filter((d) => d !== o), overall: o };
}

const st: { equipment: SheetsByType | null; reason: string } = { equipment: null, reason: "not called" };
const equipmentView = (): DrawingView | undefined =>
  st.equipment?.ELEVATION_2D?.[0]?.views.find((v) => v.id === EQUIPMENT_VIEW_ID);

async function leg757a(): Promise<LegVerdict> {
  const r = await post("prepare", { ...cabinetBody(), equipment: EQUIPMENT });
  if (r.status !== 200) return (st.reason = `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`);
  const sheets = (JSON.parse(r.text) as { result?: { sheetsByType?: SheetsByType } }).result?.sheetsByType;
  if (!sheets) return (st.reason = "prepare 200 without result.sheetsByType");
  st.equipment = sheets;
  const elevation = sheets.ELEVATION_2D ?? [];
  return firstFailure([
    [elevation.length === 1 && elevation[0].sheetNo === "E-01",
      `ELEVATION_2D sheets: ${elevation.map((s) => s.sheetNo).join(", ") || "none"} (want E-01 only)`],
    [elevation[0]?.views.map((v) => v.id).join(",") === EQUIPMENT_VIEW_ID,
      `E-01 views: ${elevation[0]?.views.map((v) => v.id).join(", ") ?? "none"} (want ${EQUIPMENT_VIEW_ID})`],
  ]);
}

async function leg757b(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const c = chainOf(v, "vertical");
  if (typeof c === "string") return c;
  const got = c.features.map((d) => d.valueMm);
  const reverted = chainOf(revertP06View(v, EQUIPMENT), "vertical");
  const preP06 = typeof reverted === "string" ? reverted : reverted.features.map((d) => d.valueMm);
  return firstFailure([
    [got.join(",") === EQUIPMENT_FEATURES.join(","), `vertical figures ${got.join(", ")} (want ${EQUIPMENT_FEATURES.join(", ")})`],
    [typeof preP06 !== "string" && preP06.join(",") === PRE_P06_EQUIPMENT_FEATURES.join(","),
      `reverted per-slot figures ${typeof preP06 === "string" ? preP06 : preP06.join(", ")} (want ${PRE_P06_EQUIPMENT_FEATURES.join(", ")})`],
    [c.overall.valueMm === EQUIPMENT_OVERALL && Math.min(...ends(c.overall)) === 0
      && Math.max(...ends(c.overall)) === EQUIPMENT_HEIGHT_MM, `vertical overall ${show([c.overall])} (want ${EQUIPMENT_OVERALL} from 0 to ${EQUIPMENT_HEIGHT_MM})`],
  ]);
}

async function leg757c(): Promise<LegVerdict> {
  if (!st.equipment) return `missing the prepare response (${st.reason})`;
  const bad: string[] = [];
  let checked = 0;
  for (const s of Object.values(st.equipment).flatMap((x) => x ?? [])) {
    for (const v of s.views) {
      for (const axis of ["horizontal", "vertical"] as const) {
        if (onAxis(v, axis).length < 2) continue;
        const c = chainOf(v, axis);
        checked += 1;
        if (typeof c === "string") bad.push(`${s.sheetNo} ${c}`);
        else if (sum(c.features.map((d) => d.valueMm)) !== c.overall.valueMm) {
          bad.push(`${s.sheetNo} ${v.id} ${axis}: ${show(c.features)} sum ${sum(c.features.map((d) => d.valueMm))} ≠ ${c.overall.valueMm}`);
        }
      }
    }
  }
  return firstFailure([
    [checked >= MIN_CHAINS, `${checked} chains checked (want ≥ ${MIN_CHAINS})`],
    [bad.length === 0, `chains that do not add up: ${bad.join("; ")}`],
  ]);
}

/** The figure (group 1) of every TEXT entity on layer DIM, in file order. */
function dimFigures(dxf: string): number[] {
  return dxf.split(DIM_TEXT).slice(1).map((chunk) => {
    const lines = chunk.split("\n");
    for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i] === "1") return Number(lines[i + 1]);
    return Number.NaN;
  });
}

async function leg757d(): Promise<LegVerdict> {
  const r = await post("dxf", { room: FRACTIONAL_ROOM });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
  }
  const got = dimFigures(r.text).sort((a, b) => a - b);
  return firstFailure([[got.join(",") === ROOM_DIM_FIGURES.join(","), `DIM figures ${got.join(", ")} (want ${ROOM_DIM_FIGURES.join(", ")})`]]);
}

const probe = createProbe("[§8.A] EBATT-757 DL-6 chains add up");

async function main(): Promise<void> {
  await probe.leg("757a", leg757a);
  await probe.leg("757b", leg757b);
  await probe.leg("757c", leg757c);
  await probe.leg("757d", leg757d);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("757-main", errorText(err));
  probe.finish();
});
