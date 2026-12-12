/**
 * EBATT-767 §8.A runtime acceptance, browser-free: a quarter-turned open-rule unit (PlanCabinet.front "+x") hatches
 * its IEEE 484 working space on its +x (east) side, and the route schema keeps and checks the key.
 *
 *   RA-767a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with TURNED_ROOM (one open-rule unit keyed
 *            front "+x") → 200; the bounding box of S-01's ga-plan CLEARANCE hatches is TURNED_BOX ±0.1 mm: 914 east
 *            of the footprint, 610 west, north and south. Red before EBATT-767: the key is stripped (UNKEYED_BOX).
 *   RA-767b  (guard) prepare with the same unit unkeyed → UNKEYED_BOX; prepare SET4_ROOM keyed "+y" on every unit and
 *            unkeyed → identical ga-plan hatches JSON (absent ≡ "+y"; nothing moves at rotation 0).
 *   RA-767c  POST …/drawings/dxf with TURNED_ROOM → 200 application/dxf; the CLEARANCE polyline vertices span
 *            TURNED_BOX ±0.1 mm. Red before EBATT-767 (x1 4210).
 *   RA-767d  prepare with front "+y" against enclosedFront.facing "+x", and with front "-x" → both 400,
 *            success false. Red before EBATT-767: both 200, the key stripped.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free and the DXF route only serialises. FAIL details carry status, error type and boxes,
 * never a response body.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-767-turned-front
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import type { DrawingSheet, DrawingView, Point2 } from "../src/lib/drawings/sheet-model";

/** DXF numbers carry at most one decimal (dxf-serializer.ts formatNum). */
const TOL_MM = 0.1;

/** One open-rule battery unit turned a quarter: drawn footprint x 3000–3600, y 3200–4000 (6 × 6 m room, north-up). */
const TURNED = { rackId: "C2", role: "battery", xM: 3.0, yM: 2.0, widthM: 0.6, depthM: 0.8 };
const TURNED_ROOM = { roomLengthM: 6, roomWidthM: 6, cabinets: [{ ...TURNED, front: "+x" }], ports: [] };
const UNKEYED_ROOM = { roomLengthM: 6, roomWidthM: 6, cabinets: [TURNED], ports: [] };
/** Bounding box (mm, drawing frame) of the unit's CLEARANCE hatching: 914 east of x 3600, 610 west/north/south.
 *  A box, not one rectangle, so P02's clipping (the zone less the footprint) leaves the leg green. */
const TURNED_BOX = { x0: 2390, x1: 4514, y0: 2590, y1: 4610 };
/** Today's (+y) envelope for the same unit with no front key: 914 to the south, 610 elsewhere. */
const UNKEYED_BOX = { x0: 2390, x1: 4210, y0: 2286, y1: 4610 };

interface Cab { rackId: string; role: string; xM: number; yM: number; widthM: number; depthM: number;
  enclosedFront?: { facing: string; depthM: number }; front?: string }

/** RA-767b: PRJ-27569B set 4 (PLAN_ROOM of the 2373 probe), input frame, no front keys. */
const SET4_CABINETS: Cab[] = [
  { rackId: "C1", role: "battery", xM: 2.5, yM: 0.1, widthM: 0.8, depthM: 0.6, enclosedFront: { facing: "+y", depthM: 1.067 } },
  { rackId: "C2", role: "battery", xM: 3.3, yM: 0.1, widthM: 0.8, depthM: 0.6 },
  { rackId: "EQ1", role: "equipment", xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.7 },
];
const SET4_PORTS = [
  { id: "V1", wall: "west", offsetM: 1.938, type: "inlet" },
  { id: "V2", wall: "west", offsetM: 3.207, type: "outlet" },
  { id: "V3", wall: "south", offsetM: 2.061, type: "outlet" },
];
const SET4_ROOM = { roomLengthM: 6, roomWidthM: 6, cabinets: SET4_CABINETS, ports: SET4_PORTS };
const SET4_KEYED_ROOM = { ...SET4_ROOM, cabinets: SET4_CABINETS.map((c) => ({ ...c, front: "+y" })) };

/** RA-767d: two keys the schema refuses. */
const MISMATCH_ROOM = {
  ...UNKEYED_ROOM, cabinets: [{ ...TURNED, front: "+y", enclosedFront: { facing: "+x", depthM: 0.914 } }],
};
const BAD_FRONT_ROOM = { ...UNKEYED_ROOM, cabinets: [{ ...TURNED, front: "-x" }] };

interface RawEnt { type: string; tags: Map<number, string> }
interface DxfPoly { layer: string; closed: boolean; pts: Point2[] }
interface Box { x0: number; x1: number; y0: number; y1: number }

/** POLYLINEs with their VERTEX points, as a receiving CAD reads them (verify-ebatt-bugfix-2373-plan-north.ts). */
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

/** The bounding box of a set of points, or null when there are none. */
function boxOf(pts: Point2[]): Box | null {
  if (pts.length === 0) return null;
  const [[x0, x1], [y0, y1]] = [span(pts.map((p) => p.x)), span(pts.map((p) => p.y))];
  return { x0, x1, y0, y1 };
}

const fmt = (b: Box): string => `x ${b.x0}–${b.x1} × y ${b.y0}–${b.y1}`;

/** null when `seen` equals `want` within TOL_MM, else the two boxes. */
function boxVerdict(what: string, seen: Box | null, want: Box): LegVerdict {
  if (!seen) return `no ${what}`;
  const ok = near(seen.x0, want.x0) && near(seen.x1, want.x1) && near(seen.y0, want.y0) && near(seen.y1, want.y1);
  return ok ? null : `${what} box ${fmt(seen)} (want ${fmt(want)})`;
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
  }, { retries: 0, label: `ebatt-767 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** The envelope's success flag and error type, without echoing the body. */
function envelope(r: Reply): { success: unknown; type: string } {
  try {
    const env = JSON.parse(r.text) as { success?: unknown; error?: { type?: unknown } };
    return { success: env.success, type: String(env.error?.type ?? "none") };
  } catch {
    return { success: undefined, type: "non-JSON body" };
  }
}

/** S-01's ga-plan view from a prepare reply, or the reason there is none. */
function planView(r: Reply): DrawingView | string {
  if (r.status !== 200) return `prepare status ${r.status} (error type ${envelope(r).type})`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  return s01.views.find((v) => v.id === "ga-plan") ?? "S-01 has no ga-plan view";
}

/** The bounding box of every CLEARANCE hatch region in a prepare reply's ga-plan, or the reason there is none. */
async function preparedClearanceBox(room: unknown): Promise<Box | null | string> {
  const v = planView(await post("prepare", { ...cabinetBody(), room }));
  if (typeof v === "string") return v;
  const corners = v.hatches.filter((h) => h.layer === "CLEARANCE").flatMap(({ region: r }) => [
    { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h },
  ]);
  return boxOf(corners);
}

const probe = createProbe("[§8.A] EBATT-767 turned unit hatches its +x front");

async function main(): Promise<void> {
  await probe.leg("767a", async () => {
    const box = await preparedClearanceBox(TURNED_ROOM);
    return typeof box === "string" ? box : boxVerdict("ga-plan CLEARANCE hatch", box, TURNED_BOX);
  });

  await probe.leg("767b", async () => {
    const box = await preparedClearanceBox(UNKEYED_ROOM);
    if (typeof box === "string") return box;
    const unkeyed = boxVerdict("unkeyed ga-plan CLEARANCE hatch", box, UNKEYED_BOX);
    if (unkeyed) return unkeyed;
    const keyed = planView(await post("prepare", { ...cabinetBody(), room: SET4_KEYED_ROOM }));
    if (typeof keyed === "string") return `set-4 keyed: ${keyed}`;
    const bare = planView(await post("prepare", { ...cabinetBody(), room: SET4_ROOM }));
    if (typeof bare === "string") return `set-4 unkeyed: ${bare}`;
    const [k, b] = [JSON.stringify(keyed.hatches), JSON.stringify(bare.hatches)];
    return k === b ? null : `set-4 ga-plan hatches differ keyed "+y" vs unkeyed (${keyed.hatches.length} vs ${bare.hatches.length} hatches)`;
  });

  await probe.leg("767c", async () => {
    const r = await post("dxf", { room: TURNED_ROOM });
    if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
      return `dxf status ${r.status} ${r.contentType} (error type ${envelope(r).type})`;
    }
    const pts = layer(readPolylines(r.text), "CLEARANCE").flatMap((p) => p.pts);
    return boxVerdict("DXF CLEARANCE polyline", boxOf(pts), TURNED_BOX);
  });

  await probe.leg("767d", async () => {
    const refused: [string, unknown][] = [["front +y vs enclosedFront +x", MISMATCH_ROOM], ['front "-x"', BAD_FRONT_ROOM]];
    for (const [name, room] of refused) {
      const r = await post("prepare", { ...cabinetBody(), room });
      const env = r.status === 400 ? envelope(r) : { success: undefined, type: "" };
      if (r.status !== 400 || env.success !== false) {
        return `${name}: prepare status ${r.status}, success ${String(env.success)} (want 400, success false)`;
      }
    }
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("767-main", errorText(err));
  probe.finish();
});
