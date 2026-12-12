/**
 * EBATT-750 (DF-3) §8.A runtime acceptance, browser-free.
 *
 *   RA-750a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with an 8 × 5 m room carrying an
 *            inlet and an outlet on the south wall and on the east wall → 200; S-01's ga-plan view has 4
 *            vent symbols in port order, each with its port's kind, wall point and wall inward normal
 *            (south {0, 1}, east {-1, 0}); the datum symbol has no inwardNormal.
 *   RA-750b  POST …/drawings/dxf with the same room → 200 application/dxf; exactly 4 closed POLYLINEs on
 *            VENT, 3 vertices each, every vertex 150 ± 0.2 mm from its port's wall point.
 *   RA-750c  OD-A: each triangle's apex (the vertex furthest along the wall normal) lies 150 ± 0.2 mm
 *            INTO the room for an inlet and 150 ± 0.2 mm OUT of it for an outlet.
 *   RA-750d  per wall, the inlet and outlet apexes point to opposite sides of the wall, and each DXF apex
 *            side matches the side the prepare symbol implies (kind + inwardNormal, what the browser PDF
 *            draws from the same vent-symbol.ts function).
 *
 * Fails on 58c66f6a4: prepare symbols carry no inwardNormal (750a), and every DXF triangle has its apex
 * at +y, so the south outlet points into the room and the east pair point along the wall (750c, 750d).
 * Imports no runtime code from src/ (type-only): the oracle is the geometry restated here.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-750-vent-symbols
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import type { DrawingSheet, DrawingView, Point2 } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const MM_PER_M = 1000;
const ROOM_L_MM = 8000;
const ROOM_W_MM = 5000;
/** OD-A triangle circumradius (mm), restated from vent-symbol.ts, not imported. */
const RADIUS_MM = 150;
/** DXF numbers carry one decimal (formatNum), so a vertex can be off by up to 0.05 mm per axis. */
const TOL_MM = 0.2;
const BODY_SLICE = 300;
type Wall = "south" | "east";
type Kind = "inlet" | "outlet";
interface Port { id: string; wall: Wall; offsetM: number; type: Kind }
const INWARD: Record<Wall, Point2> = { south: { x: 0, y: 1 }, east: { x: -1, y: 0 } };
const PORTS: Port[] = [
  { id: "s-in", wall: "south", offsetM: 2, type: "inlet" },
  { id: "s-out", wall: "south", offsetM: 6, type: "outlet" },
  { id: "e-in", wall: "east", offsetM: 1.5, type: "inlet" },
  { id: "e-out", wall: "east", offsetM: 3.5, type: "outlet" },
];
const ROOM = {
  roomLengthM: ROOM_L_MM / MM_PER_M,
  roomWidthM: ROOM_W_MM / MM_PER_M,
  cabinets: [{ rackId: "R1", role: "battery", xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: PORTS,
};

interface Reply { status: number; contentType: string; text: string }
interface DxfPolyline { layer: string; closed: boolean; vertices: Point2[] }
interface Triangle { port: Port; apexSide: number; radii: number[]; vertices: Point2[] }

/** The port's wall point (portPoint in project-room-plan.ts, restated). */
const wallPoint = (p: Port): Point2 =>
  p.wall === "south" ? { x: p.offsetM * MM_PER_M, y: 0 } : { x: ROOM_L_MM, y: p.offsetM * MM_PER_M };
const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_MM;
const sameVec = (a: Point2 | undefined, b: Point2): boolean => a !== undefined && a.x === b.x && a.y === b.y;
/** +1 into the room for an inlet, −1 out of it for an outlet (OD-A). */
const wantSide = (k: string): number => (k === "inlet" ? 1 : -1);
const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-750 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** S-01's ga-plan view from a prepare reply, or the reason there is none. */
function planView(r: Reply): DrawingView | string {
  if (r.status !== 200) return `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  return s01.views.find((v) => v.id === "ga-plan") ?? "S-01 has no ga-plan view";
}

/** POLYLINE entities with their VERTEX points, read from the DXF's group-code pairs. */
function dxfPolylines(dxf: string): DxfPolyline[] {
  const lines = dxf.split("\n");
  const out: DxfPolyline[] = [];
  let cur: DxfPolyline | null = null;
  let entity = "";
  let vx: number | undefined;
  let vy: number | undefined;
  const flushVertex = (): void => {
    if (entity === "VERTEX" && cur && vx !== undefined && vy !== undefined) cur.vertices.push({ x: vx, y: vy });
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1].trim();
    if (code === "0") {
      flushVertex();
      entity = value;
      vx = undefined;
      vy = undefined;
      if (value === "POLYLINE") {
        cur = { layer: "", closed: false, vertices: [] };
        out.push(cur);
      } else if (value !== "VERTEX") cur = null; // SEQEND or any other entity ends the polyline
    } else if (entity === "POLYLINE" && cur) {
      if (code === "8") cur.layer = value;
      if (code === "70") cur.closed = value === "1";
    } else if (entity === "VERTEX") {
      if (code === "10") vx = Number(value);
      if (code === "20") vy = Number(value);
    }
  }
  flushVertex();
  return out;
}

/** Each VENT triangle with its port (emission order = port order), or why there are none. */
function triangles(dxf: string): Triangle[] | string {
  const vent = dxfPolylines(dxf).filter((p) => p.layer === "VENT");
  if (vent.length !== PORTS.length) return `${vent.length} VENT POLYLINEs (want ${PORTS.length})`;
  const bad = vent.findIndex((p) => !p.closed || p.vertices.length !== 3);
  if (bad >= 0) return `VENT POLYLINE ${bad}: closed=${vent[bad].closed}, ${vent[bad].vertices.length} vertices`;
  return vent.map((p, i) => {
    const port = PORTS[i];
    const at = wallPoint(port);
    const n = INWARD[port.wall];
    const along = p.vertices.map((v) => (v.x - at.x) * n.x + (v.y - at.y) * n.y);
    const apexSide = along.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
    return { port, apexSide, radii: p.vertices.map((v) => Math.hypot(v.x - at.x, v.y - at.y)), vertices: p.vertices };
  });
}

const probe = createProbe("[§8.A] EBATT-750 DF-3 vent symbols");
const st: { view: DrawingView | null; tris: Triangle[] | null; reason: string } = {
  view: null, tris: null, reason: "not called",
};

async function leg750a(): Promise<LegVerdict> {
  const v = planView(await post("prepare", { ...cabinetBody(), room: ROOM }));
  if (typeof v === "string") {
    st.reason = v;
    return v;
  }
  st.view = v;
  const vents = v.symbols.filter((s) => s.kind === "inlet" || s.kind === "outlet");
  const datum = v.symbols.find((s) => s.kind === "datum");
  if (vents.length !== PORTS.length) return `${vents.length} vent symbols (want ${PORTS.length})`;
  return firstFailure([
    ...vents.map((s, i): [boolean, string] => [
      s.kind === PORTS[i].type && sameVec(s.at, wallPoint(PORTS[i])) && sameVec(s.inwardNormal, INWARD[PORTS[i].wall]),
      `symbol ${i}: ${JSON.stringify(s)} (want ${PORTS[i].type} on ${PORTS[i].wall})`,
    ]),
    [datum !== undefined && !("inwardNormal" in datum), `datum ${JSON.stringify(datum)}`],
  ]);
}

async function leg750b(): Promise<LegVerdict> {
  const r = await post("dxf", { room: ROOM });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    st.reason = `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
    return st.reason;
  }
  const tris = triangles(r.text);
  if (typeof tris === "string") {
    st.reason = tris;
    return tris;
  }
  st.tris = tris;
  return firstFailure(tris.map((t): [boolean, string] => [
    t.radii.every((d) => near(d, RADIUS_MM)), `${t.port.id} vertices ${JSON.stringify(t.vertices)}`,
  ]));
}

async function leg750c(): Promise<LegVerdict> {
  if (!st.tris) return `no triangles (${st.reason})`;
  return firstFailure(st.tris.map((t): [boolean, string] => [
    near(t.apexSide, wantSide(t.port.type) * RADIUS_MM),
    `${t.port.id} (${t.port.type}, ${t.port.wall}) apex ${t.apexSide.toFixed(1)} mm along the inward normal`,
  ]));
}

async function leg750d(): Promise<LegVerdict> {
  if (!st.tris || !st.view) return `no triangles or no plan view (${st.reason})`;
  const vents = st.view.symbols.filter((s) => s.kind === "inlet" || s.kind === "outlet");
  const tris = st.tris;
  const walls: Wall[] = ["south", "east"];
  return firstFailure([
    ...walls.map((w): [boolean, string] => {
      const pair = tris.filter((t) => t.port.wall === w);
      return [pair.length === 2 && Math.sign(pair[0].apexSide) === -Math.sign(pair[1].apexSide) && pair[0].apexSide !== 0,
        `${w}: apex sides ${pair.map((t) => t.apexSide.toFixed(1)).join(", ")}`];
    }),
    ...tris.map((t, i): [boolean, string] => [
      vents[i] !== undefined && Math.sign(t.apexSide) === wantSide(vents[i].kind),
      `${t.port.id}: DXF apex side ${Math.sign(t.apexSide)} vs prepare ${JSON.stringify(vents[i])}`,
    ]),
  ]);
}

async function main(): Promise<void> {
  await probe.leg("750a", leg750a);
  await probe.leg("750b", leg750b);
  await probe.leg("750c", leg750c);
  await probe.leg("750d", leg750d);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("750-main", errorText(err));
  probe.finish();
});
