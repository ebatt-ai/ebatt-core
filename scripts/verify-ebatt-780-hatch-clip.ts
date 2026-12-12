/**
 * EBATT-780 §8.A runtime acceptance, browser-free: a CLEARANCE hatch is the unit's zone clipped to the room, less every
 * equipment footprint, one hatch per remaining rectangle (PRD S4-2, OD-4), and the plan's extents grow only by what is
 * emitted.
 *
 *   RA-780a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with the set-4 reproduction room → 200; on S-01's
 *            ga-plan the CLEARANCE hatch regions overlap the EQUIPMENT rects by ≤ AREA_TOL_MM2 in total and lie outside
 *            the ROOM outline by ≤ AREA_TOL_MM2. Red before EBATT-780: EQ1 overlaps itself by 420 000 mm², C2 reaches
 *            y 6510.
 *   RA-780b  The same reply: the CLEARANCE regions equal SET4_PIECES as a multiset (±TOL_MM), C1's region unchanged,
 *            extentsMm {−150, −150, 6150, 6150} (±TOL_MM), S-01 scaleNotation "1:40 @ A3". Red before: 3 regions,
 *            h 6660.
 *   RA-780c  POST …/drawings/dxf with the same room → 200 application/dxf; exactly 8 CLEARANCE POLYLINEs, every vertex
 *            inside the room ±TOL_MM, and no boundary's box overlaps an EQUIPMENT POLYLINE's box by > AREA_TOL_MM2.
 *            Red before: 3 boundaries, a vertex at y 6510.
 *   RA-780d  prepare with one open-rule unit flush against the north wall → 200; exactly NORTH_WALL_PIECES (the rear
 *            arm is clipped to nothing and emits no hatch), none with w or h ≤ 0. Red before: 1 region reaching y 6610.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free and the DXF route only serialises. FAIL details carry status, error type, counts and
 * boxes, never a response body.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-780-hatch-clip
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { PRJ_27569B_SET4_ROOM } from "../src/lib/drawings/__tests__/fixtures/prj-27569b-set4-room";
import type { DrawingSheet, DrawingView, Point2, Rect } from "../src/lib/drawings/sheet-model";

/** DXF numbers carry at most one decimal (dxf-serializer.ts formatNum); JSON floats are compared at the same bound. */
const TOL_MM = 0.1;
/** Areas from the reply's JSON floats (mm²). */
const AREA_TOL_MM2 = 1;

/** The set-4 room is 6 × 6 m: the ROOM outline is [0, 6000]² in both frames. */
const ROOM_MM: Rect = { x: 0, y: 0, w: 6000, h: 6000 };
/** Spec §5 Sprint 2 test 3: S-01's CLEARANCE regions for the set-4 room (drawing frame, north up). */
const C1_PIECE: Rect = { x: 2500, y: 4233, w: 800, h: 1067 };
const SET4_PIECES: Rect[] = [
  C1_PIECE,
  { x: 3300, y: 4386, w: 800, h: 914 }, { x: 3300, y: 5900, w: 800, h: 100 }, { x: 4100, y: 5300, w: 610, h: 600 },
  { x: 914, y: 3472, w: 600, h: 914 }, { x: 914, y: 5086, w: 600, h: 610 },
  { x: 304, y: 4386, w: 610, h: 700 }, { x: 1514, y: 4386, w: 610, h: 700 },
];
const SET4_EXTENTS: Rect = { x: -150, y: -150, w: 6150, h: 6150 };
const SET4_SCALE = "1:40 @ A3";

/** RA-780d: one open-rule unit flush against the north wall (input yM 0), no ports. */
const NORTH_WALL_ROOM = {
  roomLengthM: 6, roomWidthM: 6, ports: [],
  cabinets: [{ rackId: "W1", role: "battery", xM: 2, yM: 0, widthM: 0.8, depthM: 0.6, front: "+y" }],
};
/** Spec §5 Sprint 2 test 4: front, west and east arms; the rear arm lies behind the wall. */
const NORTH_WALL_PIECES: Rect[] = [
  { x: 2000, y: 4486, w: 800, h: 914 }, { x: 1390, y: 5400, w: 610, h: 600 }, { x: 2800, y: 5400, w: 610, h: 600 },
];

interface RawEnt { type: string; tags: Map<number, string> }
interface DxfPoly { layer: string; closed: boolean; pts: Point2[] }

/** POLYLINEs with their VERTEX points, as a receiving CAD reads them (verify-ebatt-767-turned-front.ts, copied). */
function readPolylines(dxf: string): DxfPoly[] {
  const lines = dxf.split("\n").map((l) => l.trim());
  const ents: RawEnt[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (Number(lines[i]) === 0) ents.push({ type: lines[i + 1], tags: new Map() });
    else ents[ents.length - 1]?.tags.set(Number(lines[i]), lines[i + 1]);
  }
  const out: DxfPoly[] = [];
  for (const e of ents) {
    if (e.type === "POLYLINE") out.push({ layer: e.tags.get(8) ?? "", closed: e.tags.get(70) === "1", pts: [] });
    else if (e.type === "VERTEX") out[out.length - 1]?.pts.push({ x: Number(e.tags.get(10)), y: Number(e.tags.get(20)) });
  }
  return out;
}

/** Overlap area of two rects (0 when apart or touching). */
function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return Math.max(0, w) * Math.max(0, h);
}

const sameRect = (a: Rect, b: Rect): boolean =>
  (["x", "y", "w", "h"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOL_MM);
const fmt = (r: Rect): string => `x ${r.x}+${r.w} × y ${r.y}+${r.h}`;

/** The bounding rect of a polyline's vertices. */
function polyRect(p: DxfPoly): Rect {
  const xs = p.pts.map((v) => v.x);
  const ys = p.pts.map((v) => v.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

/** null when `seen` equals `want` as a multiset (±TOL_MM), else what differs (counts and boxes only). */
function multisetVerdict(what: string, seen: Rect[], want: Rect[]): LegVerdict {
  if (seen.length !== want.length) return `${what}: ${seen.length} regions (want ${want.length})`;
  const left = [...seen];
  for (const w of want) {
    const i = left.findIndex((r) => sameRect(r, w));
    if (i < 0) return `${what}: no region ${fmt(w)} (seen ${seen.map(fmt).join("; ")})`;
    left.splice(i, 1);
  }
  return null;
}

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

interface Reply { status: number; contentType: string; text: string }

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-780 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** The envelope's error type, without echoing the body. */
function errorType(r: Reply): string {
  try {
    return String((JSON.parse(r.text) as { error?: { type?: unknown } }).error?.type ?? "none");
  } catch {
    return "non-JSON body";
  }
}

/** S-01 and its ga-plan view from a prepare reply, or the reason there are none. */
function planOf(r: Reply): { s01: DrawingSheet; view: DrawingView } | string {
  if (r.status !== 200) return `prepare status ${r.status} (error type ${errorType(r)})`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  const view = s01.views.find((v) => v.id === "ga-plan");
  return view ? { s01, view } : "S-01 has no ga-plan view";
}

const regionsOf = (v: DrawingView): Rect[] => v.hatches.filter((h) => h.layer === "CLEARANCE").map((h) => h.region);
const onLayer = (v: DrawingView, layer: string): Rect[] => v.rects.filter((r) => r.layer === layer);

/** The set-4 prepare reply, fetched once for RA-780a and RA-780b. */
let set4Plan: Promise<ReturnType<typeof planOf>> | null = null;
const set4 = (): Promise<ReturnType<typeof planOf>> =>
  (set4Plan ??= post("prepare", { ...cabinetBody(), room: PRJ_27569B_SET4_ROOM }).then(planOf));

const probe = createProbe("[§8.A] EBATT-780 clearance hatches clipped to the room, less every footprint");

async function main(): Promise<void> {
  await probe.leg("780a", async () => {
    const p = await set4();
    if (typeof p === "string") return p;
    const regions = regionsOf(p.view);
    if (regions.length === 0) return "no CLEARANCE hatch regions";
    const equipment = onLayer(p.view, "EQUIPMENT");
    const [room] = onLayer(p.view, "ROOM");
    if (!room || !sameRect(room, ROOM_MM)) return `ROOM outline ${room ? fmt(room) : "absent"} (want ${fmt(ROOM_MM)})`;
    const onEquipment = regions.reduce((s, r) => s + equipment.reduce((t, f) => t + overlapArea(r, f), 0), 0);
    const outside = regions.reduce((s, r) => s + r.w * r.h - overlapArea(r, room), 0);
    return onEquipment <= AREA_TOL_MM2 && outside <= AREA_TOL_MM2 ? null
      : `${regions.length} regions: ${onEquipment} mm² on ${equipment.length} EQUIPMENT rects, ${outside} mm² outside the room`;
  });

  await probe.leg("780b", async () => {
    const p = await set4();
    if (typeof p === "string") return p;
    const regions = multisetVerdict("ga-plan CLEARANCE", regionsOf(p.view), SET4_PIECES);
    if (regions) return regions;
    if (!sameRect(p.view.extentsMm, SET4_EXTENTS)) return `extentsMm ${fmt(p.view.extentsMm)} (want ${fmt(SET4_EXTENTS)})`;
    const scale = p.s01.titleBlock.scaleNotation;
    return scale === SET4_SCALE ? null : `S-01 scaleNotation ${scale} (want ${SET4_SCALE})`;
  });

  await probe.leg("780c", async () => {
    const r = await post("dxf", { room: PRJ_27569B_SET4_ROOM });
    if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
      return `dxf status ${r.status} ${r.contentType} (error type ${errorType(r)})`;
    }
    const polys = readPolylines(r.text);
    const clearance = polys.filter((p) => p.layer === "CLEARANCE");
    const equipment = polys.filter((p) => p.layer === "EQUIPMENT").map(polyRect);
    if (clearance.length !== SET4_PIECES.length) return `${clearance.length} CLEARANCE POLYLINEs (want ${SET4_PIECES.length})`;
    const out = clearance.flatMap((p) => p.pts).filter((v) =>
      v.x < ROOM_MM.x - TOL_MM || v.y < ROOM_MM.y - TOL_MM || v.x > ROOM_MM.w + TOL_MM || v.y > ROOM_MM.h + TOL_MM);
    if (out.length > 0) return `${out.length} CLEARANCE vertices outside the room, first (${out[0].x}, ${out[0].y})`;
    for (const box of clearance.map(polyRect)) {
      const hit = equipment.find((f) => overlapArea(box, f) > AREA_TOL_MM2);
      if (hit) return `CLEARANCE boundary ${fmt(box)} overlaps EQUIPMENT ${fmt(hit)}`;
    }
    return null;
  });

  await probe.leg("780d", async () => {
    const p = planOf(await post("prepare", { ...cabinetBody(), room: NORTH_WALL_ROOM }));
    if (typeof p === "string") return p;
    const regions = regionsOf(p.view);
    const empty = regions.filter((r) => r.w <= 0 || r.h <= 0);
    if (empty.length > 0) return `${empty.length} empty CLEARANCE regions, first ${fmt(empty[0])}`;
    return multisetVerdict("north-wall unit CLEARANCE", regions, NORTH_WALL_PIECES);
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("780-main", errorText(err));
  probe.finish();
});
