/**
 * EBATT-BUGFIX-2373 §8.A runtime acceptance, browser-free: the GA plan draws the room north-up, cabinets on the wall
 * the 3D model puts them against.
 *
 *   RA-2373a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/dxf with PLAN_ROOM (the owner's PRJ-27569B set 007
 *             room in the input frame: C1 and C2 0.1 m off the north wall, C1 keyed enclosedFront +y 1.067 m, EQ1 at
 *             0.914 m, a south outlet V3) → 200 application/dxf; every C1/C2 EQUIPMENT vertex has y in [5300, 5900],
 *             every EQ1 vertex y in [4386, 5086]; a closed VENT triangle has a vertex at (2061, −150), on the south
 *             side; C1's CLEARANCE boundary spans x 2500–3300 and y 4233–5300. Red on b2fac69c3: C1/C2 at y 100–700.
 *   RA-2373b  POST …/drawings/prepare with PLAN_ROOM → 200; S-01's ga-plan EQUIPMENT rect at x 2500 has y ≥ W/2 (the
 *             upper half: +y is north on the sheet) and the outlet symbol with inwardNormal (0, 1) is at y = 0.
 *   RA-2373c  (guard) POST …/drawings/dxf with one cabinet centred on y = W/2 → its EQUIPMENT vertices are exactly
 *             x 2500/3300 × y 2700/3300, the input footprint: the reflection's axis is W/2. Green before and after.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free and the DXF route only serialises.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-2373-plan-north
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import type { DrawingSheet, DrawingView, Point2 } from "../src/lib/drawings/sheet-model";

/** DXF numbers carry at most one decimal (dxf-serializer.ts formatNum). */
const TOL_MM = 0.1;
const ROOM_W_MM = 6000;

/** RA-2373a/b: the issue's reproduction room, input frame (y from the north wall, as sceneToRoomPlan gives it). */
const PLAN_ROOM = {
  roomLengthM: 6,
  roomWidthM: 6,
  cabinets: [
    { rackId: "C1", role: "battery", xM: 2.5, yM: 0.1, widthM: 0.8, depthM: 0.6, enclosedFront: { facing: "+y", depthM: 1.067 } },
    { rackId: "C2", role: "battery", xM: 3.3, yM: 0.1, widthM: 0.8, depthM: 0.6 },
    { rackId: "EQ1", role: "equipment", xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.7 },
  ],
  ports: [
    { id: "V1", wall: "west", offsetM: 1.938, type: "inlet" },
    { id: "V2", wall: "west", offsetM: 3.207, type: "outlet" },
    { id: "V3", wall: "south", offsetM: 2.061, type: "outlet" },
  ],
};
/** Drawn spans (mm) per footprint, keyed by its west edge x: C1 and C2 5300–5900, EQ1 4386–5086. */
const FOOTPRINT_Y: { name: string; x0: number; y0: number; y1: number }[] = [
  { name: "C1", x0: 2500, y0: 5300, y1: 5900 },
  { name: "C2", x0: 3300, y0: 5300, y1: 5900 },
  { name: "EQ1", x0: 914, y0: 4386, y1: 5086 },
];
/** C1's enclosed front working space, drawn north-up: towards the south, the 3D front. */
const C1_FRONT = { x0: 2500, x1: 3300, y0: 4233, y1: 5300 };
const V3_APEX: Point2 = { x: 2061, y: -150 };

/** RA-2373c: one cabinet whose footprint is symmetric about y = W/2. */
const CENTRED_ROOM = {
  roomLengthM: 6,
  roomWidthM: 6,
  cabinets: [{ rackId: "C1", role: "battery", xM: 2.5, yM: 2.7, widthM: 0.8, depthM: 0.6 }],
  ports: [],
};
const CENTRED_XS = [2500, 3300];
const CENTRED_YS = [2700, 3300];

interface RawEnt { type: string; tags: Map<number, string> }
interface DxfPoly { layer: string; closed: boolean; pts: Point2[] }

/** POLYLINEs with their VERTEX points, as a receiving CAD reads them (verify-ebatt-761-vent-label-clear.ts). */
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

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_MM;
const span = (vs: number[]): [number, number] => [Math.min(...vs), Math.max(...vs)];
const layer = (polys: DxfPoly[], name: string): DxfPoly[] => polys.filter((p) => p.layer === name);

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;

interface Reply { status: number; contentType: string; text: string }

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-bugfix-2373 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** The POLYLINEs of a DXF export of `room`, or the reason there are none. */
async function exportPolylines(room: unknown): Promise<DxfPoly[] | string> {
  const r = await post("dxf", { room });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
  }
  return readPolylines(r.text);
}

/** RA-2373a: the footprint, V3 and C1 front-hatch checks over one DXF; the first failure, or null. */
function planNorthUp(polys: DxfPoly[]): LegVerdict {
  const equipment = layer(polys, "EQUIPMENT");
  for (const f of FOOTPRINT_Y) {
    const p = equipment.find((e) => near(span(e.pts.map((v) => v.x))[0], f.x0));
    if (!p) return `no EQUIPMENT polyline with west edge x ${f.x0} (${f.name})`;
    const bad = p.pts.find((v) => v.y < f.y0 - TOL_MM || v.y > f.y1 + TOL_MM);
    if (bad) return `${f.name} EQUIPMENT vertex (${bad.x}, ${bad.y}) outside y ${f.y0}–${f.y1}`;
  }
  const v3 = layer(polys, "VENT").find((p) => p.closed && p.pts.some((v) => near(v.x, V3_APEX.x) && near(v.y, V3_APEX.y)));
  if (!v3) return `no closed VENT triangle with a vertex at (${V3_APEX.x}, ${V3_APEX.y})`;
  const front = layer(polys, "CLEARANCE").find((p) => {
    const [[x0, x1], [y0, y1]] = [span(p.pts.map((v) => v.x)), span(p.pts.map((v) => v.y))];
    return near(x0, C1_FRONT.x0) && near(x1, C1_FRONT.x1) && near(y0, C1_FRONT.y0) && near(y1, C1_FRONT.y1);
  });
  if (front) return null;
  const seen = layer(polys, "CLEARANCE").map((p) => `y ${span(p.pts.map((v) => v.y)).join("–")}`).join("; ");
  return `no CLEARANCE boundary x ${C1_FRONT.x0}–${C1_FRONT.x1} × y ${C1_FRONT.y0}–${C1_FRONT.y1} (have ${seen})`;
}

/** S-01's ga-plan view from a prepare reply, or the reason there is none. */
function planView(r: Reply): DrawingView | string {
  if (r.status !== 200) return `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  return s01.views.find((v) => v.id === "ga-plan") ?? "S-01 has no ga-plan view";
}

const probe = createProbe("[§8.A] EBATT-BUGFIX-2373 GA plan drawn north-up");

async function main(): Promise<void> {
  await probe.leg("2373a", async () => {
    const polys = await exportPolylines(PLAN_ROOM);
    return typeof polys === "string" ? polys : planNorthUp(polys);
  });

  await probe.leg("2373b", async () => {
    const v = planView(await post("prepare", { ...cabinetBody(), room: PLAN_ROOM }));
    if (typeof v === "string") return v;
    const c1 = v.rects.find((r) => r.layer === "EQUIPMENT" && r.x === FOOTPRINT_Y[0].x0);
    if (!c1) return `no EQUIPMENT rect at x ${FOOTPRINT_Y[0].x0} on S-01`;
    if (c1.y < ROOM_W_MM / 2) return `C1 rect at y ${c1.y}, in the lower (south) half of the ${ROOM_W_MM} mm plan`;
    const v3 = v.symbols.find((s) => s.kind === "outlet" && s.inwardNormal?.x === 0 && s.inwardNormal?.y === 1);
    if (!v3) return "no south outlet symbol (inwardNormal 0, 1) on S-01";
    return v3.at.y === 0 ? null : `south outlet symbol at y ${v3.at.y} (want 0, the bottom edge)`;
  });

  await probe.leg("2373c", async () => {
    const polys = await exportPolylines(CENTRED_ROOM);
    if (typeof polys === "string") return polys;
    const equipment = layer(polys, "EQUIPMENT");
    if (equipment.length !== 1) return `${equipment.length} EQUIPMENT polylines (want 1)`;
    const pts = equipment[0].pts;
    const exact = pts.length === 4 && pts.every((v) => CENTRED_XS.includes(v.x) && CENTRED_YS.includes(v.y))
      && CENTRED_XS.every((x) => pts.some((v) => v.x === x)) && CENTRED_YS.every((y) => pts.some((v) => v.y === y));
    return exact ? null : `EQUIPMENT vertices ${JSON.stringify(pts)} (want x ${CENTRED_XS.join("/")} × y ${CENTRED_YS.join("/")})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("2373-main", errorText(err));
  probe.finish();
});
