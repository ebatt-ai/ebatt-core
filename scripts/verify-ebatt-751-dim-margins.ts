/**
 * EBATT-751 (DF-1) §8.A runtime acceptance, browser-free.
 *
 *   RA-751a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with an 8 × 5 m room carrying a vent on
 *            each wall → 200; FLOOR[0] is S-01 with a ga-plan view; ELEVATION_2D holds E-01 (front, side) and
 *            E-02 (top); every view has a viewport and a scaleDenominator.
 *   RA-751b  S-01 extentsMm.x === −75 (west inlet base) and extentsMm.y === −150 (south outlet apex), and every
 *            ventTriangleMm vertex of every vent symbol lies inside extentsMm.
 *   RA-751c  every view clears its dimension margins: sheetX − leftPt ≥ the frame inset + the view pad, and
 *            sheetY + heightPt + bottomPt ≤ the frame's bottom pad (A3 − frame − pad, EBATT-808 Sprint 4); on
 *            E-01 the side view's left margin starts after the front view; on S-01 the plan ends left of the
 *            schedules column. EBATT-752: a view with a vertical dimension also keeps its top tick inside the
 *            frame: sheetY − pt(overhang top) − DIM_TICK_REACH_PT ≥ the frame inset + the view pad (EBATT-753).
 *   RA-751d  sheetViolations (df1-paper-acceptance.ts) returns [] for S-01, E-01 and E-02: every dimension line
 *            and figure clears every primitive, every other figure, the frame, the title block and the schedules
 *            column; EBATT-752 extension-line and 45° tick boxes (and other-tier figures) clear too; EBATT-753
 *            every box lies VIEW_PAD_PT (5 mm) inside the frame line, down to its bottom pad.
 *   RA-751e  POST …/drawings/dxf with { room } → 200 application/dxf; the header $EXTMIN encloses the vent-triangle
 *            corner and the prepare extents, and sits a full dimension tier (300 mm) outside the extents on both axes.
 *   RA-751f  EBATT-753: every view's sheetY − pt(overhang top) ≥ the frame inset + VIEW_PAD_PT (42.52 pt).
 *   RA-760a  EBATT-760 (DL-4, OD-3): prepare with the live project's room (dl4-live-room.ts) → 200, the same sheet
 *            checks as 751a; S-01's ga-plan dimLines valueMm sorted per axis are horizontal
 *            [600, 600, 914, 1300, 1586, 5000] and vertical [100, 814, 3086, 4000], the issued S-01's figures.
 *   RA-760b  on that view, layoutViewDimensions' vertical "100" figure box lies wholly outside its span widened by
 *            DIM_TICK_REACH_PT at each end, so no tick or extension line of the span can meet it.
 *   RA-760c  sheetViolations returns [] for the live-room S-01, E-01 and E-02 (since EBATT-760 it also checks
 *            every figure against its own tier's ticks and every extension line).
 *   RA-751g  EBATT-808 Sprint 4: the set-4 42U rack's E-01 `equipment-front` composes at 1:10 and reaches below the
 *            old 190 pt strip's top (623.5433 pt); every returned sheet is clean. RA-751h: a 6 × 4 m room with 45
 *            derived cabinets (the spec's 60 × 40 m room is undrawable at 1:100) composes S-01/S-02/S-03 with the 45
 *            tags C1…C45 partitioned across the equipment pages. RA-751i: the probe room stays two FLOOR / two
 *            ELEVATION_2D, no continuation, S-01/E-01/E-02 clean.
 *
 * Fails on d1ad540cf: the extents start at (0, 0) (751b, 751e); S-01 sits at sheetX = 28.35, inside its own
 * 34.5 pt dimension margin, under an 85 pt strip (751c, historical); the south outlet triangle hits the tier-1
 * figure and no view reserves a margin (751d).
 * Fails on 8898ebac0 (EBATT-752 Sprint 1 merge) with this file's acceptance helper: E-01 front's top tick
 * reaches FRAME_INSET_PT − 2.475 (751d "tick … outside the frame"; 751c's top check by the same amount).
 * Fails on f30114459 (EBATT-752 Sprint 2 merge): sheetY − pt(overhang top) is 30.82 (FRAME_INSET_PT + 2.475) for
 * a view with vertical dimensions and 28.35 for any other view, against 42.52 (751f); S-01's sheetX − leftPt is
 * 28.35 (751c); S-01's tier-2 vertical figure box starts at 28.35, an "inside the view pad" entry (751d).
 * Fails on 2a2f0f01f (pre-EBATT-760): the centred "100" box straddles its span (760b); with this file's acceptance
 * helper, its own ticks and extension lines cross it (760c "tick[…] overlaps dim vertical t1 "100" figure").
 * Imports the pure layout modules through relative paths (no @ alias, no @react-pdf); they are the oracle the
 * browser PDF will draw through from Sprint 4.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-751-dim-margins
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { leg751g, leg751h, leg751i } from "./lib/ebatt-808-title-block-legs";
import { dimensionMarginsPt, dimensionOverhangMm, layoutViewDimensions } from "../src/lib/drawings/dimension-layout";
import { DIM_TICK_REACH_PT } from "../src/lib/drawings/dimension-terminators";
import { DXF_DIM_TIER_OFFSET_MM } from "../src/lib/drawings/dxf-serializer";
import {
  A3_HEIGHT_PT, FRAME_INSET_PT, SCHEDULE_COLUMN_LEFT_PT, VIEW_PAD_PT,
} from "../src/lib/drawings/sheet-layout";
import { ventTriangleMm } from "../src/lib/drawings/vent-symbol";
import { sheetViolations } from "../src/lib/drawings/__tests__/fixtures/df1-paper-acceptance";
import { LIVE_ROOM } from "../src/lib/drawings/__tests__/fixtures/dl4-live-room";
import type { DrawingSheet, DrawingView } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
const EPS_PT = 1e-6;
/** EBATT-753: no view content within VIEW_PAD_PT of the frame line. */
const PAD_EDGE_PT = FRAME_INSET_PT + VIEW_PAD_PT;
/** West inlet base 75 mm outside x = 0; south outlet apex 150 mm outside y = 0 (VENT_TRIANGLE_RADIUS_MM). */
const WANT_MIN = { x: -75, y: -150 };
const ROOM = {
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

interface Reply { status: number; contentType: string; text: string }
type SheetsByType = { FLOOR?: DrawingSheet[]; ELEVATION_2D?: DrawingSheet[] };

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const viewNamed = (s: DrawingSheet | null, id: string): DrawingView | undefined => s?.views.find((v) => v.id === id);

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-751 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** $EXTMIN's group 10/20 values from the DXF header's code/value pairs. */
function extMin(dxf: string): { x: number; y: number } | null {
  const lines = dxf.split("\n").map((l) => l.trim());
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] !== "9" || lines[i + 1] !== "$EXTMIN") continue;
    const pairs: Record<string, string> = {};
    for (let j = i + 2; j + 1 < lines.length && lines[j] !== "9" && lines[j] !== "0"; j += 2) pairs[lines[j]] = lines[j + 1];
    return pairs["10"] !== undefined && pairs["20"] !== undefined ? { x: Number(pairs["10"]), y: Number(pairs["20"]) } : null;
  }
  return null;
}

/** RA-751c (EBATT-752): a view with a vertical dimension keeps its topmost 45° tick inside the frame and, since
 *  EBATT-753, the view pad. */
function topTickCheck(sheetNo: string, v: DrawingView, sheetY: number): [boolean, string][] {
  if (!v.dimLines.some((d) => d.axis === "vertical")) return [];
  const den = v.scaleDenominator;
  if (den === undefined) return [[false, `${sheetNo} ${v.id} has no scaleDenominator`]];
  const top = sheetY - (dimensionOverhangMm(v).topMm * 72) / (25.4 * den) - DIM_TICK_REACH_PT;
  return [[top >= PAD_EDGE_PT - EPS_PT, `${sheetNo} ${v.id}: top tick at ${top} < frame inset + pad ${PAD_EDGE_PT}`]];
}

/** RA-751c's per-view margin checks. */
function marginChecks(sheetNo: string, v: DrawingView): [boolean, string][] {
  const vp = v.viewport;
  if (!vp) return [[false, `${sheetNo} ${v.id} has no viewport`]];
  const m = dimensionMarginsPt(v.dimLines);
  // EBATT-808 Sprint 4: the view height is the full frame height, so the bottom bound is the frame's bottom pad.
  const bottomPad = A3_HEIGHT_PT - FRAME_INSET_PT - VIEW_PAD_PT;
  return [
    [vp.sheetX - m.leftPt >= PAD_EDGE_PT - EPS_PT,
      `${sheetNo} ${v.id}: sheetX ${vp.sheetX} − leftPt ${m.leftPt} < frame inset + pad ${PAD_EDGE_PT}`],
    [vp.sheetY + vp.heightPt + m.bottomPt <= bottomPad + EPS_PT,
      `${sheetNo} ${v.id}: bottom ${vp.sheetY + vp.heightPt} + ${m.bottomPt} > frame bottom pad ${bottomPad}`],
    ...topTickCheck(sheetNo, v, vp.sheetY),
  ];
}

const probe = createProbe("[§8.A] EBATT-751 DF-1 dimension margins");
interface Sheets { s01: DrawingSheet | null; e01: DrawingSheet | null; e02: DrawingSheet | null; reason: string }
const notCalled = (): Sheets => ({ s01: null, e01: null, e02: null, reason: "not called" });
/** The probe room's sheets (RA-751a-f) and the live project room's (RA-760a-c). */
const st = notCalled();
const live = notCalled();
const missing = (s: Sheets = st): string => `no S-01/E-01/E-02 (${s.reason})`;
/** The issued live S-01's figures per axis, sorted (spec EBATT-760 case 10). */
const LIVE_FIGURES = { horizontal: [600, 600, 914, 1300, 1586, 5000], vertical: [100, 814, 3086, 4000] };

/** RA-751a / RA-760a: prepare `room` → 200; FLOOR[0] is S-01 with a ga-plan view, E-01 holds front and side,
 *  E-02 top, and every view is placed. Fills `into` when every check holds; the FAIL text names the status only. */
async function prepareInto(into: Sheets, room: object): Promise<LegVerdict> {
  const r = await post("prepare", { ...cabinetBody(), room });
  if (r.status !== 200) {
    into.reason = `prepare status ${r.status}`;
    return into.reason;
  }
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: SheetsByType } };
  const floor = env.result?.sheetsByType?.FLOOR ?? [];
  const elevation = env.result?.sheetsByType?.ELEVATION_2D ?? [];
  const [s01] = floor;
  const e01 = elevation.find((s) => s.sheetNo === "E-01") ?? null;
  const e02 = elevation.find((s) => s.sheetNo === "E-02") ?? null;
  const verdict = firstFailure([
    [s01?.sheetNo === "S-01" && viewNamed(s01, "ga-plan") !== undefined, `FLOOR[0] ${String(s01?.sheetNo)} without a ga-plan view`],
    [e01 !== null && e01.views.map((v) => v.id).join(",") === "front,side", `E-01 views ${JSON.stringify(e01?.views.map((v) => v.id))}`],
    [e02 !== null && e02.views.map((v) => v.id).join(",") === "top", `E-02 views ${JSON.stringify(e02?.views.map((v) => v.id))}`],
    ...[...floor, ...elevation].flatMap((s) => s.views.map((v): [boolean, string] => [
      v.viewport !== undefined && typeof v.scaleDenominator === "number", `${s.sheetNo} ${v.id} is not placed`,
    ])),
  ]);
  if (verdict) {
    into.reason = verdict;
    return verdict;
  }
  [into.s01, into.e01, into.e02] = [s01, e01, e02];
  return null;
}

const leg751a = (): Promise<LegVerdict> => prepareInto(st, ROOM);

async function leg751b(): Promise<LegVerdict> {
  const plan = viewNamed(st.s01, "ga-plan");
  if (!plan) return missing();
  const e = plan.extentsMm;
  const vents = plan.symbols.filter((s) => s.kind === "inlet" || s.kind === "outlet");
  return firstFailure([
    [e.x === WANT_MIN.x && e.y === WANT_MIN.y, `S-01 extentsMm ${JSON.stringify(e)} (want x ${WANT_MIN.x}, y ${WANT_MIN.y})`],
    [vents.length === ROOM.ports.length, `${vents.length} vent symbols (want ${ROOM.ports.length})`],
    ...vents.flatMap((s) => ventTriangleMm(s).map((p): [boolean, string] => [
      p.x >= e.x && p.y >= e.y && p.x <= e.x + e.w && p.y <= e.y + e.h,
      `${s.kind} at (${s.at.x}, ${s.at.y}): vertex (${p.x}, ${p.y}) outside ${JSON.stringify(e)}`,
    ])),
  ]);
}

async function leg751c(): Promise<LegVerdict> {
  const plan = viewNamed(st.s01, "ga-plan");
  const front = viewNamed(st.e01, "front");
  const side = viewNamed(st.e01, "side");
  if (!st.s01 || !st.e01 || !st.e02 || !plan?.viewport || !front?.viewport || !side?.viewport) return missing();
  const sheets = [st.s01, st.e01, st.e02];
  return firstFailure([
    ...sheets.flatMap((s) => s.views.flatMap((v) => marginChecks(s.sheetNo, v))),
    [side.viewport.sheetX - dimensionMarginsPt(side.dimLines).leftPt >= front.viewport.sheetX + front.viewport.widthPt - EPS_PT,
      `E-01 side margin starts at ${side.viewport.sheetX - dimensionMarginsPt(side.dimLines).leftPt}, before the front view ends`],
    [plan.viewport.sheetX + plan.viewport.widthPt <= SCHEDULE_COLUMN_LEFT_PT + EPS_PT,
      `S-01 plan right edge ${plan.viewport.sheetX + plan.viewport.widthPt} > schedules column ${SCHEDULE_COLUMN_LEFT_PT}`],
  ]);
}

/** RA-751d / RA-760c: sheetViolations is [] for each of S-01, E-01 and E-02. */
function noViolations(of: Sheets, tag: string): LegVerdict {
  if (!of.s01 || !of.e01 || !of.e02) return missing(of);
  return firstFailure([of.s01, of.e01, of.e02].map((s): [boolean, string] => {
    const v = sheetViolations(s);
    return [v.length === 0, `${tag}${s.sheetNo}: ${v.length} violation(s), first: ${v[0]}`];
  }));
}

const leg751d = async (): Promise<LegVerdict> => noViolations(st, "");

async function leg751e(): Promise<LegVerdict> {
  const plan = viewNamed(st.s01, "ga-plan");
  if (!plan) return missing();
  const r = await post("dxf", { room: ROOM });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
  }
  const min = extMin(r.text);
  if (!min) return "no $EXTMIN 10/20 pair in the DXF header";
  return firstFailure([
    [min.x <= WANT_MIN.x && min.y <= WANT_MIN.y,
      `$EXTMIN (${min.x}, ${min.y}) does not enclose the prepare extents' corner (${WANT_MIN.x}, ${WANT_MIN.y})`],
    [min.x <= plan.extentsMm.x && min.y <= plan.extentsMm.y,
      `$EXTMIN (${min.x}, ${min.y}) does not enclose the prepare extents (${plan.extentsMm.x}, ${plan.extentsMm.y})`],
    [min.x <= plan.extentsMm.x - DXF_DIM_TIER_OFFSET_MM && min.y <= plan.extentsMm.y - DXF_DIM_TIER_OFFSET_MM,
      `$EXTMIN (${min.x}, ${min.y}) is not a full dimension tier (${DXF_DIM_TIER_OFFSET_MM} mm) outside the prepare extents (${plan.extentsMm.x}, ${plan.extentsMm.y}) on both axes (S4-4)`],
  ]);
}

/** RA-751f (EBATT-753): the top of every view's dimension overhang lies at least VIEW_PAD_PT below the frame line. */
function topPadCheck(sheetNo: string, v: DrawingView): [boolean, string] {
  const vp = v.viewport;
  const den = v.scaleDenominator;
  if (!vp || den === undefined) return [false, `${sheetNo} ${v.id} is not placed`];
  const top = vp.sheetY - (dimensionOverhangMm(v).topMm * 72) / (25.4 * den);
  return [top >= PAD_EDGE_PT - EPS_PT, `${sheetNo} ${v.id}: sheetY − overhang top ${top} < frame inset + pad ${PAD_EDGE_PT}`];
}

async function leg751f(): Promise<LegVerdict> {
  if (!st.s01 || !st.e01 || !st.e02) return missing();
  return firstFailure([st.s01, st.e01, st.e02].flatMap((s) => s.views.map((v) => topPadCheck(s.sheetNo, v))));
}

async function leg760a(): Promise<LegVerdict> {
  const prepared = await prepareInto(live, LIVE_ROOM);
  const plan = viewNamed(live.s01, "ga-plan");
  if (prepared || !plan) return prepared ?? missing(live);
  const figures = (axis: "horizontal" | "vertical"): string =>
    JSON.stringify(plan.dimLines.filter((d) => d.axis === axis).map((d) => d.valueMm).sort((p, q) => p - q));
  return firstFailure((["horizontal", "vertical"] as const).map((axis): [boolean, string] => [
    figures(axis) === JSON.stringify(LIVE_FIGURES[axis]),
    `live S-01 ga-plan ${axis} figures ${figures(axis)} (want ${JSON.stringify(LIVE_FIGURES[axis])})`,
  ]));
}

async function leg760b(): Promise<LegVerdict> {
  const plan = viewNamed(live.s01, "ga-plan");
  if (!plan) return missing(live);
  const hundred = layoutViewDimensions(plan).filter((d) => d.axis === "vertical" && d.text === "100");
  if (hundred.length !== 1) return `live S-01 ga-plan: ${hundred.length} vertical "100" figures (want 1)`;
  const [{ a, b, figureBox: box }] = hundred;
  const lo = Math.min(a.y, b.y) - DIM_TICK_REACH_PT;
  const hi = Math.max(a.y, b.y) + DIM_TICK_REACH_PT;
  return box.y + box.h <= lo || box.y >= hi ? null
    : `live S-01 ga-plan vertical "100" figure box ${JSON.stringify(box)} meets its span's tick band y ${lo}..${hi}`;
}

const leg760c = async (): Promise<LegVerdict> => noViolations(live, "live ");

async function main(): Promise<void> {
  await probe.leg("751a", leg751a);
  await probe.leg("751b", leg751b);
  await probe.leg("751c", leg751c);
  await probe.leg("751d", leg751d);
  await probe.leg("751e", leg751e);
  await probe.leg("751f", leg751f);
  await probe.leg("760a", leg760a);
  await probe.leg("760b", leg760b);
  await probe.leg("760c", leg760c);
  await probe.leg("751g", () => leg751g(post));
  await probe.leg("751h", () => leg751h(post));
  await probe.leg("751i", () => leg751i(post));
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("751-main", errorText(err));
  probe.finish();
});
