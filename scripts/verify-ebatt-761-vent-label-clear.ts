/**
 * EBATT-761 (DL-5) §8.A runtime acceptance, browser-free.
 *
 *   RA-761a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/dxf with the live project's room (LIVE_ROOM) → 200
 *            application/dxf with 3 VENT TEXTs; no VENT TEXT box meets an EQUIPMENT POLYLINE, an EQUIPMENT or ROOM
 *            TEXT box (tags, DOOR) or another VENT TEXT box. Red on 42f6fc4e8: V3's box crosses C1.
 *   RA-761b  the same DXF: V3 ends further than LEADER_MIN_GAP_MM from its vent and has exactly one open VENT leader
 *            joining a point VENT_SYMBOL_HALF_MM from its vent to its box; V1 and V2 have none.
 *   RA-761c  POST …/drawings/dxf with FOUR_WALL_ROOM (a cabinet under the vent on each wall) → 200; clear; four far
 *            labels, one leader each.
 *   RA-761d  POST …/drawings/prepare with LIVE_ROOM → 200; S-01 ga-plan has V3 at V3_AT ± TOL_MM, anchor V3_ANCHOR,
 *            exactly one VENT polyline at V3_LEADER ± TOL_MM with weight thin; the RA-761a DXF V3 TEXT sits at the
 *            same point (the PDF model and the DXF agree).
 *   EBATT-BUGFIX-2373: the plan is drawn north-up, so LIVE_ROOM's V3 label is no longer displaced. RA-761b and RA-761d
 *            run on LIVE_ROOM_SOUTH_WALL (LIVE_ROOM's cabinets reflected, drawn beside V3 as the pre-#2373 sheet drew
 *            them) with the same pins; RA-761a stays on LIVE_ROOM.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free and the DXF route only serialises.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-761-vent-label-clear
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { LIVE_ROOM, LIVE_ROOM_SOUTH_WALL, type LiveRoom } from "./lib/dxf-dim-entities";
import { labelBoxMm, VENT_SYMBOL_HALF_MM } from "../src/lib/drawings/plan-labels";
import { LEADER_MIN_GAP_MM } from "../src/lib/drawings/vent-label-clear";
import type { DrawingSheet, DrawingView, Label, Point2, Rect } from "../src/lib/drawings/sheet-model";

/** prepare numbers are exact; DXF numbers carry one decimal (dxf-serializer.ts formatNum). */
const TOL_MM = 0.1;
/** A triangle centroid and a leader end read from the DXF each carry up to 0.05 mm of print rounding. */
const JOIN_TOL_MM = 0.5;
const ANCHOR_OF: Record<string, NonNullable<Label["anchor"]>> = { "0": "start", "1": "middle", "2": "end" };
/** RA-761b/d: vent-label-clear.test.ts test 1 pins the same values from the module. */
const V3_TEXT = "V3 (outlet, 2061mm)";
/** Amendment A1: the displaced south label anchors on its vent's side and the leader lands in its first character. */
const V3_AT: Point2 = { x: 1614, y: 752 };
const V3_ANCHOR: NonNullable<Label["anchor"]> = "start";
const V3_LEADER: [Point2, Point2] = [{ x: 2061, y: 150 }, { x: 1742, y: 700 }];
/** RA-761c: vent-label-clear.test.ts FOUR_WALL_ROOM, a cabinet under the vent on each wall. */
const FOUR_WALL_ROOM: LiveRoom = {
  roomLengthM: 6,
  roomWidthM: 5,
  cabinets: [
    { rackId: "S1", role: "battery", xM: 2.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "N1", role: "battery", xM: 2.7, yM: 4.4, widthM: 0.6, depthM: 0.5 },
    { rackId: "W1", role: "battery", xM: 0.1, yM: 2.2, widthM: 0.6, depthM: 0.5 },
    { rackId: "E1", role: "charger", xM: 5.3, yM: 2.2, widthM: 0.6, depthM: 0.5 },
  ],
  ports: [
    { id: "V1", wall: "south", offsetM: 3, type: "outlet" },
    { id: "V2", wall: "north", offsetM: 3, type: "inlet" },
    { id: "V3", wall: "west", offsetM: 2.5, type: "inlet" },
    { id: "V4", wall: "east", offsetM: 2.5, type: "outlet" },
  ],
};

interface RawEnt { type: string; tags: Map<number, string> }
interface DxfText { layer: string; text: string; at: Point2; anchor: NonNullable<Label["anchor"]> }
interface DxfPoly { layer: string; closed: boolean; pts: Point2[] }
interface Dxf { texts: DxfText[]; polys: DxfPoly[] }

/** Every group-0 entity with its (code, value) pairs; the last value per code wins. */
function rawEntities(dxf: string): RawEnt[] {
  const lines = dxf.split("\n").map((l) => l.trim());
  const all: RawEnt[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (Number(lines[i]) === 0) all.push({ type: lines[i + 1], tags: new Map() });
    else all[all.length - 1]?.tags.set(Number(lines[i]), lines[i + 1]);
  }
  return all;
}

/** TEXT entities and POLYLINEs, each POLYLINE with its VERTEX points, as a receiving CAD reads them. */
function readDxf(dxf: string): Dxf {
  const num = (e: RawEnt, code: number): number => Number(e.tags.get(code));
  const out: Dxf = { texts: [], polys: [] };
  for (const e of rawEntities(dxf)) {
    if (e.type === "TEXT") {
      out.texts.push({
        layer: e.tags.get(8) ?? "", text: e.tags.get(1) ?? "",
        at: { x: num(e, 10), y: num(e, 20) }, anchor: ANCHOR_OF[e.tags.get(72) ?? "0"] ?? "start",
      });
    } else if (e.type === "POLYLINE") {
      out.polys.push({ layer: e.tags.get(8) ?? "", closed: e.tags.get(70) === "1", pts: [] });
    } else if (e.type === "VERTEX") {
      out.polys[out.polys.length - 1]?.pts.push({ x: num(e, 10), y: num(e, 20) });
    }
  }
  return out;
}

const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const textBox = (t: DxfText): Rect => labelBoxMm({ at: t.at, text: t.text, anchor: t.anchor });
const fmt = (r: Rect): string => `x ${r.x}..${r.x + r.w}, y ${r.y}..${r.y + r.h}`;
/** Distance (mm) from `p` to the nearest point of `r`; 0 inside it. */
const distTo = (p: Point2, r: Rect): number =>
  Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
function bboxOf(pts: Point2[]): Rect {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** RA-761a/c: the first VENT TEXT whose box meets an EQUIPMENT POLYLINE, an EQUIPMENT or ROOM TEXT box, or another
 *  VENT TEXT box; null when none does. DIM figures stand outside the room and are not checked. */
function firstClash(d: Dxf): string | null {
  const vents = d.texts.filter((t) => t.layer === "VENT");
  if (vents.length === 0) return "no VENT TEXT parsed";
  const rects: [string, Rect][] = d.polys.filter((p) => p.layer === "EQUIPMENT")
    .map((p) => [`EQUIPMENT POLYLINE ${fmt(bboxOf(p.pts))}`, bboxOf(p.pts)]);
  for (const t of vents) {
    const box = textBox(t);
    const others: [string, Rect][] = d.texts.filter((o) => o !== t && o.layer !== "DIM")
      .map((o) => [`${o.layer} TEXT '${o.text}'`, textBox(o)]);
    const hit = [...rects, ...others].find(([, r]) => meets(box, r));
    if (hit) return `VENT TEXT '${t.text}' box ${fmt(box)} meets ${hit[0]}`;
  }
  return null;
}

interface LeaderFact { text: string; far: boolean; leaders: number }

/** RA-761b/c: per VENT TEXT 'V<n>', its vent (the n-th closed 3-vertex VENT POLYLINE's centroid, the port), whether
 *  its box ends further than LEADER_MIN_GAP_MM from it, and how many open 2-vertex VENT POLYLINEs join a point
 *  VENT_SYMBOL_HALF_MM from that vent to the box. */
function leaderFacts(d: Dxf): LeaderFact[] | string {
  const tris = d.polys.filter((p) => p.layer === "VENT" && p.closed && p.pts.length === 3);
  const opens = d.polys.filter((p) => p.layer === "VENT" && !p.closed && p.pts.length === 2);
  const facts: LeaderFact[] = [];
  for (const t of d.texts.filter((x) => x.layer === "VENT")) {
    const n = /^V(\d+) /.exec(t.text);
    const tri = n ? tris[Number(n[1]) - 1] : undefined;
    if (!tri) return `no vent triangle for VENT TEXT '${t.text}' (${tris.length} triangles)`;
    const vent = { x: tri.pts.reduce((s, p) => s + p.x, 0) / 3, y: tri.pts.reduce((s, p) => s + p.y, 0) / 3 };
    const box = textBox(t);
    const joins = (a: Point2, b: Point2): boolean =>
      Math.abs(Math.hypot(a.x - vent.x, a.y - vent.y) - VENT_SYMBOL_HALF_MM) <= JOIN_TOL_MM && distTo(b, box) <= JOIN_TOL_MM;
    const leaders = opens.filter((p) => joins(p.pts[0], p.pts[1]) || joins(p.pts[1], p.pts[0])).length;
    facts.push({ text: t.text, far: distTo(vent, box) > LEADER_MIN_GAP_MM, leaders });
  }
  return facts;
}

/** The leader rule: a far label has exactly one leader, a near one none. */
function leaderRule(facts: LeaderFact[]): LegVerdict {
  const bad = facts.find((f) => (f.far ? f.leaders !== 1 : f.leaders !== 0));
  return bad ? `${bad.text}: ${bad.far ? "further" : "not further"} than ${LEADER_MIN_GAP_MM} mm, ${bad.leaders} leaders` : null;
}

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
const LIVE_VENTS = 3;
const FOUR_WALL_VENTS = 4;

interface Reply { status: number; contentType: string; text: string }

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-761 POST drawings/${path}` });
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

/** A parsed DXF export of `room`, or the reason there is none. */
async function exportDxf(room: LiveRoom): Promise<Dxf | string> {
  const r = await post("dxf", { room });
  if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
    return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
  }
  return readDxf(r.text);
}

const near = (a: Point2, b: Point2, tol: number): boolean => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
const ventTexts = (d: Dxf): DxfText[] => d.texts.filter((t) => t.layer === "VENT");

const probe = createProbe("[§8.A] EBATT-761 DL-5 vent label clearance and leaders");
/** RA-761b's DXF of LIVE_ROOM_SOUTH_WALL, read again by RA-761d; the reason when it is missing. */
const st: { south: Dxf | null; reason: string } = { south: null, reason: "RA-761b did not run" };

async function main(): Promise<void> {
  await probe.leg("761a", async () => {
    const d = await exportDxf(LIVE_ROOM);
    if (typeof d === "string") return d;
    const n = ventTexts(d).length;
    return n !== LIVE_VENTS ? `${n} VENT TEXTs (want ${LIVE_VENTS})` : firstClash(d);
  });

  await probe.leg("761b", async () => {
    const d = await exportDxf(LIVE_ROOM_SOUTH_WALL);
    if (typeof d === "string") {
      st.reason = d;
      return d;
    }
    st.south = d;
    const facts = leaderFacts(d);
    if (typeof facts === "string") return facts;
    const v3 = facts.find((f) => f.text === V3_TEXT);
    if (!v3) return `no VENT TEXT '${V3_TEXT}'`;
    return v3.far ? leaderRule(facts) : `${V3_TEXT} ends within ${LEADER_MIN_GAP_MM} mm of its vent`;
  });

  await probe.leg("761c", async () => {
    const d = await exportDxf(FOUR_WALL_ROOM);
    if (typeof d === "string") return d;
    const clash = firstClash(d);
    if (clash) return clash;
    const facts = leaderFacts(d);
    if (typeof facts === "string") return facts;
    if (facts.length !== FOUR_WALL_VENTS) return `${facts.length} VENT TEXTs (want ${FOUR_WALL_VENTS})`;
    const near1 = facts.find((f) => !f.far);
    return near1 ? `${near1.text} ends within ${LEADER_MIN_GAP_MM} mm of its vent` : leaderRule(facts);
  });

  await probe.leg("761d", async () => {
    const v = planView(await post("prepare", { ...cabinetBody(), room: LIVE_ROOM_SOUTH_WALL }));
    if (typeof v === "string") return v;
    const label = v.labels.find((l) => l.text === V3_TEXT);
    if (!label) return `no '${V3_TEXT}' label on S-01`;
    if (!near(label.at, V3_AT, TOL_MM) || label.anchor !== V3_ANCHOR) {
      return `${V3_TEXT} at ${JSON.stringify(label.at)} ${String(label.anchor)} (want ${JSON.stringify(V3_AT)} ${V3_ANCHOR})`;
    }
    const leaders = v.polylines.filter((p) => p.layer === "VENT");
    if (leaders.length !== 1) return `${leaders.length} VENT polylines on S-01 (want 1)`;
    const [l] = leaders;
    const pts = l.points;
    if (pts.length !== 2 || !near(pts[0], V3_LEADER[0], TOL_MM) || !near(pts[1], V3_LEADER[1], TOL_MM) || l.style?.weight !== "thin") {
      return `VENT polyline ${JSON.stringify(l)} (want ${JSON.stringify(V3_LEADER)} thin)`;
    }
    if (!st.south) return `no 761b DXF (${st.reason})`;
    const t = ventTexts(st.south).find((x) => x.text === V3_TEXT);
    return t && near(t.at, label.at, TOL_MM) ? null : `DXF ${V3_TEXT} at ${JSON.stringify(t?.at)} vs S-01 ${JSON.stringify(label.at)}`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("761-main", errorText(err));
  probe.finish();
});
