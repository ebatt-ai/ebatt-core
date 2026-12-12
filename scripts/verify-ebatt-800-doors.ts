/**
 * EBATT-800 §8.A runtime acceptance, browser-free: a GA plan draws a door only from project data (PRD S4-3, OD-2),
 * so a room with no doors draws none, a room with a door draws that door on its wall and hinged inside the room,
 * and a door whose opening does not fit its wall is skipped, never clamped.
 *
 *   RA-800a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with the PRJ-27569B set-4 room → 200. S-01's
 *            ga-plan has no label whose text is DOOR and no ROOM-layer polyline (the room outline is a rect).
 *            Red on aff6e70bf: one DOOR label at (450,225) and one dashed ROOM polyline.
 *   RA-800b  prepare with { ...PRJ_27569B_SET4_ROOM, doors: [EAST_DOOR] } → 200. Exactly one DOOR label at
 *            (5550,1200) anchor middle layer ROOM, its box inside the room; exactly two ROOM polylines — the leaf
 *            (medium, 2 points) and the swing (thin + dashed, 5 points) — every point on the A1 table (±TOL_MM) and
 *            inside [0,6000]². Red before this sprint: the route strips `doors` and only the invented corner door is
 *            drawn.
 *   RA-800c  POST …/drawings/dxf with both rooms → 200 application/dxf. Doorless: exactly 1 ROOM POLYLINE and 0 ROOM
 *            TEXT. East-door: exactly 3 ROOM POLYLINEs (outline + leaf + swing) and exactly 1 ROOM TEXT, DOOR, at
 *            (5550,1200) ± TOL_MM; every ROOM vertex inside [0,6000]². Red before: 2 POLYLINEs and a DOOR TEXT for the
 *            doorless room.
 *   RA-800d  prepare with an off-wall door { wall: 'east', offset: 5.6, width: 0.9 } on the 6 m east wall → 200, and
 *            the ga-plan has no DOOR label and no ROOM polyline: a door that does not fit is not drawn.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side effect free and the DXF route only serialises. FAIL details carry status, error type, counts and
 * boxes, never a response body.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-800-doors
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { PRJ_27569B_SET4_ROOM } from "../src/lib/drawings/__tests__/fixtures/prj-27569b-set4-room";
import { labelBoxMm } from "../src/lib/drawings/plan-labels";
import type { DrawingSheet, DrawingView, Label, Point2, Polyline, Rect } from "../src/lib/drawings/sheet-model";

/** DXF numbers carry at most one decimal (dxf-serializer.ts formatNum); JSON floats are compared at the same bound. */
const TOL_MM = 0.1;
/** The set-4 room is 6 × 6 m: the ROOM outline is [0, 6000]² in both frames. */
const ROOM_MM: Rect = { x: 0, y: 0, w: 6000, h: 6000 };

/** A1: `offset` is the door's centre along the wall, so the opening spans 750–1650 mm on the 6000 mm east wall. */
const EAST_DOOR = { wall: "east", offset: 1.2, width: 0.9 } as const;
/** A1 fit guard: its opening would span 5150–6050 mm on a 6000 mm wall, so the projection skips it. */
const OFF_WALL_DOOR = { wall: "east", offset: 5.6, width: 0.9 } as const;
const DOOR_LABEL_AT: Point2 = { x: 5550, y: 1200 };
/** The A1 east-door leaf (medium) and swing (thin, dashed). */
const EAST_LEAF: Point2[] = [{ x: 6000, y: 750 }, { x: 5100, y: 750 }];
const EAST_SWING: Point2[] = [
  { x: 5100, y: 750 }, { x: 5172, y: 1092 }, { x: 5361, y: 1389 }, { x: 5658, y: 1578 }, { x: 6000, y: 1650 },
];

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

interface Reply { status: number; contentType: string; text: string }
interface DxfText { x: number; y: number; text: string; justify: string }
interface DxfPoly { layer: string; closed: boolean; pts: Point2[] }
interface RawEnt { type: string; tags: Map<number, string> }

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-800 POST drawings/${path}` });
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

/** POLYLINEs with their VERTEX points, as a receiving CAD reads them (verify-ebatt-780-hatch-clip.ts, copied). */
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

/** TEXT entities on `layer`, read from the DXF's group-code pairs (group 72 absent means 0, left). */
function dxfTexts(dxf: string, layer: string): DxfText[] {
  const lines = dxf.split("\n");
  const out: DxfText[] = [];
  let cur = new Map<string, string>();
  const flush = (): void => {
    if (cur.get("0") !== "TEXT" || cur.get("8") !== layer) return;
    out.push({ x: Number(cur.get("10")), y: Number(cur.get("20")), text: cur.get("1") ?? "", justify: cur.get("72") ?? "0" });
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    if (code === "0") {
      flush();
      cur = new Map([["0", lines[i + 1]]]);
    } else if (!cur.has(code)) cur.set(code, lines[i + 1]);
  }
  flush();
  return out;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= TOL_MM;
const samePoint = (a: Point2, b: Point2): boolean => near(a.x, b.x) && near(a.y, b.y);
const samePoints = (seen: Point2[], want: Point2[]): boolean =>
  seen.length === want.length && want.every((p, i) => samePoint(seen[i], p));
const fmtPt = (p: Point2): string => `(${p.x}, ${p.y})`;
/** The label box (labelBoxMm) wholly inside [0,6000]². */
const insideRoom = (box: Rect): boolean =>
  box.x >= -TOL_MM && box.y >= -TOL_MM && box.x + box.w <= ROOM_MM.w + TOL_MM && box.y + box.h <= ROOM_MM.h + TOL_MM;

const roomPolys = (v: DrawingView): Polyline[] => v.polylines.filter((p) => p.layer === "ROOM");
const doorLabels = (v: DrawingView): Label[] => v.labels.filter((l) => l.text === "DOOR");

/** RA-800a and RA-800d: no door entity at all on the ga-plan. */
function noDoorVerdict(view: DrawingView): LegVerdict {
  const labels = doorLabels(view);
  if (labels.length > 0) return `${labels.length} DOOR label(s), first at ${fmtPt(labels[0].at)}`;
  const polys = roomPolys(view);
  return polys.length === 0 ? null : `${polys.length} ROOM polyline(s) (want 0)`;
}

const probe = createProbe("[§8.A] EBATT-800 doors drawn only from project data; none invented");

/** The two prepare replies, fetched once each. */
const set4Plan = (): Promise<ReturnType<typeof planOf>> =>
  post("prepare", { ...cabinetBody(), room: PRJ_27569B_SET4_ROOM }).then(planOf);
const eastDoorRoom = { ...PRJ_27569B_SET4_ROOM, doors: [EAST_DOOR] };
const eastPlan = (): Promise<ReturnType<typeof planOf>> =>
  post("prepare", { ...cabinetBody(), room: eastDoorRoom }).then(planOf);

async function main(): Promise<void> {
  await probe.leg("800a", async () => {
    const p = await set4Plan();
    return typeof p === "string" ? p : noDoorVerdict(p.view);
  });

  await probe.leg("800b", async () => {
    const p = await eastPlan();
    if (typeof p === "string") return p;
    const labels = doorLabels(p.view);
    if (labels.length !== 1) return `${labels.length} DOOR labels (want 1)`;
    const [label] = labels;
    if (!samePoint(label.at, DOOR_LABEL_AT)) return `DOOR label at ${fmtPt(label.at)} (want ${fmtPt(DOOR_LABEL_AT)})`;
    if (label.anchor !== "middle" || label.layer !== "ROOM") return `DOOR anchor ${label.anchor} layer ${label.layer}`;
    const box = labelBoxMm(label);
    if (!insideRoom(box)) return `DOOR label box x ${box.x}+${box.w} y ${box.y}+${box.h} is outside the room`;
    const polys = roomPolys(p.view);
    if (polys.length !== 2) return `${polys.length} ROOM polylines (want 2)`;
    const [leaf, swing] = polys;
    if (leaf.style?.weight !== "medium" || leaf.style?.dash) return `leaf style ${JSON.stringify(leaf.style)} (want medium)`;
    if (!samePoints(leaf.points, EAST_LEAF)) return `leaf ${leaf.points.map(fmtPt).join(" → ")} (want ${EAST_LEAF.map(fmtPt).join(" → ")})`;
    if (swing.style?.weight !== "thin" || swing.style?.dash !== "dashed") return `swing style ${JSON.stringify(swing.style)} (want thin dashed)`;
    if (!samePoints(swing.points, EAST_SWING)) return `swing ${swing.points.map(fmtPt).join(" → ")} (want ${EAST_SWING.map(fmtPt).join(" → ")})`;
    const outside = polys.flatMap((poly) => poly.points).filter((pt) =>
      pt.x < -TOL_MM || pt.y < -TOL_MM || pt.x > ROOM_MM.w + TOL_MM || pt.y > ROOM_MM.h + TOL_MM);
    return outside.length === 0 ? null : `${outside.length} door point(s) outside the room, first ${fmtPt(outside[0])}`;
  });

  await probe.leg("800c", async () => {
    const doorless = await post("dxf", { room: PRJ_27569B_SET4_ROOM });
    if (doorless.status !== 200 || !doorless.contentType.startsWith("application/dxf")) {
      return `dxf (doorless) status ${doorless.status} ${doorless.contentType} (error type ${errorType(doorless)})`;
    }
    const doorlessPolys = readPolylines(doorless.text).filter((p) => p.layer === "ROOM");
    const doorlessTexts = dxfTexts(doorless.text, "ROOM");
    if (doorlessPolys.length !== 1) return `doorless: ${doorlessPolys.length} ROOM POLYLINEs (want 1)`;
    if (doorlessTexts.length !== 0) return `doorless: ${doorlessTexts.length} ROOM TEXTs (want 0)`;

    const withDoor = await post("dxf", { room: eastDoorRoom });
    if (withDoor.status !== 200 || !withDoor.contentType.startsWith("application/dxf")) {
      return `dxf (east door) status ${withDoor.status} ${withDoor.contentType} (error type ${errorType(withDoor)})`;
    }
    const polys = readPolylines(withDoor.text).filter((p) => p.layer === "ROOM");
    const texts = dxfTexts(withDoor.text, "ROOM");
    if (polys.length !== 3) return `east door: ${polys.length} ROOM POLYLINEs (want 3)`;
    if (texts.length !== 1) return `east door: ${texts.length} ROOM TEXTs (want 1)`;
    const [text] = texts;
    if (text.text !== "DOOR") return `ROOM TEXT is ${JSON.stringify(text.text)} (want DOOR)`;
    if (!near(text.x, DOOR_LABEL_AT.x) || !near(text.y, DOOR_LABEL_AT.y)) {
      return `DOOR TEXT at (${text.x}, ${text.y}) (want ${fmtPt(DOOR_LABEL_AT)})`;
    }
    const outside = polys.flatMap((p) => p.pts).filter((pt) =>
      pt.x < ROOM_MM.x - TOL_MM || pt.y < ROOM_MM.y - TOL_MM || pt.x > ROOM_MM.w + TOL_MM || pt.y > ROOM_MM.h + TOL_MM);
    return outside.length === 0 ? null : `${outside.length} ROOM vertex/vertices outside the room, first ${fmtPt(outside[0])}`;
  });

  await probe.leg("800d", async () => {
    const p = planOf(await post("prepare", { ...cabinetBody(), room: { ...PRJ_27569B_SET4_ROOM, doors: [OFF_WALL_DOOR] } }));
    return typeof p === "string" ? p : noDoorVerdict(p.view);
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("800-main", errorText(err));
  probe.finish();
});
