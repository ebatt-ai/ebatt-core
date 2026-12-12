/**
 * EBATT-807 (PRD S4-5, OD-5) §8.A runtime acceptance, browser-free: the E-01 vertical chain ticks one span per run
 * of contiguous occupied RU, not per slot boundary.
 *
 *   RA-807a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() plus the set-4 42U rack
 *            (SET4_RACK: floor-42u-800, four contiguous 1U modules at RU 39–42) → 200; ELEVATION_2D is one E-01
 *            sheet whose only view is `equipment-front`.
 *   RA-807b  that view's vertical DimLines read, in ascending span order, 100, 1689, 178, 50 on tier 1 under one
 *            overall 2017 on tier ≥ 2 from 0 to 2016.9.
 *   RA-807c  no vertical DimLine has valueMm 44 or 45; exactly one has 178, from 100 + 38 * RU_MM to
 *            100 + 42 * RU_MM; the run's interior boundaries (39, 40, 41 RU) terminate no vertical line.
 *   RA-807d  sheetViolations is [] for every ELEVATION_2D sheet, i.e. at the composed scale (1:10 for this view since
 *            EBATT-808 Sprint 4's full view height; 1:20 before it).
 *   RA-807e  negative control: revertP06View(view, SET4_RACK) reads 100, 1689, 45, 44, 44, 45, 50 under 2017 and
 *            carries both 44 and 45 — the pre-change chain from the same fixture, so a red run is reproducible.
 *
 * Fails on 5e20ccc61 (per-slot ticks): RA-807b reads 100, 1689, 45, 44, 44, 45, 50 (8 lines, no 178); RA-807c's
 * three interior boundaries each terminate a span; RA-807d's four seated 44/45 figures collide.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-807-rack-runs.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { RU_MM } from "../src/lib/calculations/shared/ru-slotting-types";
import { SET4_RACK } from "../src/lib/drawings/__tests__/fixtures/e807-set4-rack";
import { revertP06View } from "../src/lib/drawings/__tests__/fixtures/e807-rack-runs-revert";
import { sheetViolations } from "../src/lib/drawings/__tests__/fixtures/df1-paper-acceptance";
import type { DimLine, DrawingSheet, DrawingView } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
/** EQUIPMENT_FRONT_VIEW_ID (src/lib/drawings/project-equipment-rack.ts). */
const EQUIPMENT_VIEW_ID = "equipment-front";
/** SET4_RACK height (floor-42u-800: 42 × 44.45 + 100 plinth + 50 roof). */
const EQUIPMENT_HEIGHT_MM = 2016.9;
/** The set-4 run's ends and the boundaries inside it, in mm. */
const RUN_LO_MM = 100 + 38 * RU_MM;
const RUN_HI_MM = 100 + 42 * RU_MM;
const RUN_INTERIOR_MM = [39, 40, 41].map((ru) => 100 + ru * RU_MM);
/** The merged chain: four tier-1 figures ascending, then the overall on tier ≥ 2. */
const EQUIPMENT_FEATURES = [100, 1689, 178, 50];
const EQUIPMENT_OVERALL = 2017;
/** The superseded per-slot chain (revertP06View), asserted forward so the red evidence is reproducible. */
const PRE_P06_FEATURES = [100, 1689, 45, 44, 44, 45, 50];
const PRE_P06_OVERALL = 2017;

interface Reply { status: number; contentType: string; text: string }
type SheetsByType = Partial<Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>>;

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const onAxis = (v: DrawingView, axis: DimLine["axis"]): DimLine[] => v.dimLines.filter((d) => d.axis === axis);
const ends = (d: DimLine): number[] => (d.axis === "horizontal" ? [d.from.x, d.to.x] : [d.from.y, d.to.y]);
const show = (ds: DimLine[]): string => ds.map((d) => `${d.valueMm}@t${d.tier}`).join(", ") || "none";

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-807 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** The vertical feature lines and the overall (the single line on the top tier), or a reason. */
function chainOf(v: DrawingView): { features: DimLine[]; overall: DimLine } | string {
  const lines = onAxis(v, "vertical");
  if (lines.length < 2) return `${v.id} vertical: ${show(lines)}`;
  const top = Math.max(...lines.map((d) => d.tier));
  const tops = lines.filter((d) => d.tier === top);
  const [o] = tops;
  const all = lines.flatMap(ends);
  const spansAll = o !== undefined && Math.min(...ends(o)) === Math.min(...all) && Math.max(...ends(o)) === Math.max(...all);
  if (tops.length !== 1 || !spansAll) return `${v.id} vertical: no single overall on tier ${top} (${show(lines)})`;
  return { features: lines.filter((d) => d !== o), overall: o };
}

const st: { equipment: SheetsByType | null; reason: string } = { equipment: null, reason: "not called" };
const equipmentView = (): DrawingView | undefined =>
  st.equipment?.ELEVATION_2D?.[0]?.views.find((v) => v.id === EQUIPMENT_VIEW_ID);

async function leg807a(): Promise<LegVerdict> {
  const r = await post("prepare", { ...cabinetBody(), equipment: SET4_RACK });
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

async function leg807b(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const c = chainOf(v);
  if (typeof c === "string") return c;
  const got = c.features.map((d) => d.valueMm);
  const tiers = c.features.map((d) => d.tier);
  return firstFailure([
    [got.join(",") === EQUIPMENT_FEATURES.join(","), `vertical figures ${got.join(", ")} (want ${EQUIPMENT_FEATURES.join(", ")})`],
    [tiers.every((t) => t === 1), `feature tiers ${tiers.join(", ")} (want all 1)`],
    [c.overall.valueMm === EQUIPMENT_OVERALL && c.overall.tier >= 2
      && Math.min(...ends(c.overall)) === 0 && Math.max(...ends(c.overall)) === EQUIPMENT_HEIGHT_MM,
      `vertical overall ${show([c.overall])} (want ${EQUIPMENT_OVERALL} on tier ≥ 2 from 0 to ${EQUIPMENT_HEIGHT_MM})`],
  ]);
}

async function leg807c(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const lines = onAxis(v, "vertical");
  const values = lines.map((d) => d.valueMm);
  const runs = lines.filter((d) => d.valueMm === 178);
  const [run] = runs;
  const runEnds = run === undefined ? [] : ends(run);
  const terminates = (y: number): boolean => lines.some((d) => ends(d).includes(y));
  const interior = RUN_INTERIOR_MM.filter(terminates);
  return firstFailure([
    [!values.includes(44) && !values.includes(45), `a per-slot 44/45 figure survives: ${show(lines)}`],
    [runs.length === 1, `${runs.length} 178 figures (want 1): ${show(lines)}`],
    [runEnds.includes(RUN_LO_MM) && runEnds.includes(RUN_HI_MM),
      `the 178 span runs ${runEnds.join(" → ")} (want ${RUN_LO_MM} → ${RUN_HI_MM})`],
    [interior.length === 0, `interior run boundaries terminate a vertical line: ${interior.join(", ")}`],
  ]);
}

async function leg807d(): Promise<LegVerdict> {
  if (!st.equipment) return `missing the prepare response (${st.reason})`;
  const elevation = st.equipment.ELEVATION_2D ?? [];
  const bad: string[] = [];
  for (const s of elevation) for (const violation of sheetViolations(s)) bad.push(`${s.sheetNo}: ${violation}`);
  return firstFailure([
    [elevation.length > 0, "no ELEVATION_2D sheet to accept"],
    [bad.length === 0, `sheet violations: ${bad.join("; ")}`],
  ]);
}

async function leg807e(): Promise<LegVerdict> {
  const v = equipmentView();
  if (!v) return `no ${EQUIPMENT_VIEW_ID} view (${st.reason})`;
  const reverted = revertP06View(v, SET4_RACK);
  const c = chainOf(reverted);
  if (typeof c === "string") return c;
  const got = c.features.map((d) => d.valueMm);
  return firstFailure([
    [got.join(",") === PRE_P06_FEATURES.join(","),
      `reverted per-slot figures ${got.join(", ")} (want ${PRE_P06_FEATURES.join(", ")})`],
    [got.includes(44) && got.includes(45), `reverted chain lost its 44/45 figures: ${got.join(", ")}`],
    [c.overall.valueMm === PRE_P06_OVERALL, `reverted overall ${show([c.overall])} (want ${PRE_P06_OVERALL})`],
  ]);
}

const probe = createProbe("[§8.A] EBATT-807 E-01 rack runs");

async function main(): Promise<void> {
  await probe.leg("807a", leg807a);
  await probe.leg("807b", leg807b);
  await probe.leg("807c", leg807c);
  await probe.leg("807d", leg807d);
  await probe.leg("807e", leg807e);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("807-main", errorText(err));
  probe.finish();
});
