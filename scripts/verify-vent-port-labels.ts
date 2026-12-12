/**
 * EBATT-818 §8.A runtime acceptance, browser-free: the issued GA plan carries each port's flow figure and the
 * inlet-to-outlet separation dimension when — and only when — the drawings request carries the stored flow.
 * The prepare route composes the sheets in memory and writes nothing, so this probe is read-only.
 *
 *   RA-818a  8 × 5 m room, V1 south inlet airflow "natural", V2 north outlet airflow "fan", ventilationFlowM3h
 *            1000 → 200; the FLOOR S-01 ga-plan's VENT labels include one containing "natural A>=28Q 28000cm2"
 *            and one containing "fan 1000m3/h".
 *   RA-818b  The same body WITHOUT ventilationFlowM3h → 200; the VENT label texts are exactly
 *            ["V1 (inlet, 2000mm)", "V2 (outlet, 2500mm)"], none contains "m3/h" or "cm2", and no VENT polyline
 *            joins (2000, 0) and (2500, 5000) — no dimension, no suffix, today's bytes.
 *   RA-818c  Flow 1000, V1 south inlet at 2.0 m and V2 south outlet at 3.9 m → 200; one VENT-layer dashed
 *            polyline has exactly the points (2000, 300) and (3900, 300) mm (±TOL_MM, the same-wall inset), and a
 *            VENT label reads exactly "1900mm".
 *   RA-818d  A port with airflow "solar" → 400, error.type "validation_error": the enum is enforced at the route.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing.
 * Expected strings are literals; the only src/ imports are types. FAIL details carry status, error type, counts
 * and the offending texts, never a response body.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- vent-port-labels
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import type { DrawingSheet, DrawingView, Label, Point2, Polyline } from "../src/lib/drawings/sheet-model";

/** offsetM × 1000 and hypot both carry float noise; spec §8.A allows ±0.01 mm. */
const TOL_MM = 0.01;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** SESSION_CONFIG.COOKIE_NAME is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const PREPARE_URL = `${BASE_URL}/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;

/** Cross-wall pair: V1 south at 2.0 m, V2 north at 2.5 m of an 8 × 5 m room. */
const ROOM = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [] as unknown[],
  ports: [
    { id: "V1", wall: "south", offsetM: 2.0, type: "inlet", airflow: "natural" },
    { id: "V2", wall: "north", offsetM: 2.5, type: "outlet", airflow: "fan" },
  ],
};
/** Same-wall pair 1.9 m apart, inset 300 mm into the room. */
const SAME_WALL_ROOM = {
  ...ROOM,
  ports: [
    { id: "V1", wall: "south", offsetM: 2.0, type: "inlet", airflow: "natural" },
    { id: "V2", wall: "south", offsetM: 3.9, type: "outlet", airflow: "fan" },
  ],
};

interface Reply {
  status: number;
  text: string;
}

/** One authenticated POST of the compile body; no retries. */
async function post(body: unknown): Promise<Reply> {
  const res = await probeFetch(
    PREPARE_URL,
    { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body) },
    { retries: 0, label: "EBATT-818 POST drawings/prepare" },
  );
  return { status: res.status, text: res.text };
}

/** The compile body: cabinetBody's systemData/electrical/issueDate with this sprint's room (and flow). */
function prepare(room: Record<string, unknown>, flow?: number): Promise<Reply> {
  const roomBody = flow === undefined ? room : { ...room, ventilationFlowM3h: flow };
  return post({ ...cabinetBody(), room: roomBody });
}

/** The envelope's error type, without echoing the body. */
function errorType(r: Reply): string {
  try {
    return String((JSON.parse(r.text) as { error?: { type?: unknown } }).error?.type ?? "none");
  } catch {
    return "non-JSON body";
  }
}

/** FLOOR S-01's ga-plan view from a prepare reply, or the reason there is none. */
function planOf(r: Reply): DrawingView | string {
  if (r.status !== 200) return `prepare status ${r.status} (error type ${errorType(r)})`;
  let env: { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  try {
    env = JSON.parse(r.text) as typeof env;
  } catch {
    return "prepare body is not JSON";
  }
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  const view = s01.views.find((v) => v.id === "ga-plan");
  return view ?? "S-01 has no ga-plan view";
}

const ventLabels = (v: DrawingView): Label[] => v.labels.filter((l) => l.layer === "VENT");
const ventPolys = (v: DrawingView): Polyline[] => v.polylines.filter((p) => p.layer === "VENT");
const fmtPt = (p: Point2): string => `(${p.x}, ${p.y})`;
const samePoint = (a: Point2, b: Point2): boolean => Math.abs(a.x - b.x) <= TOL_MM && Math.abs(a.y - b.y) <= TOL_MM;
/** A two-point polyline whose ends are `a` and `b`, in either order. */
const joins = (pts: Point2[], a: Point2, b: Point2): boolean =>
  pts.length === 2 && ((samePoint(pts[0], a) && samePoint(pts[1], b)) || (samePoint(pts[0], b) && samePoint(pts[1], a)));

const probe = createProbe("[§8.A] EBATT-818 GA-plan vent flow labels and inlet-to-outlet dimension");

async function main(): Promise<void> {
  await probe.leg("818a", async (): Promise<LegVerdict> => {
    const view = planOf(await prepare(ROOM, 1000));
    if (typeof view === "string") return view;
    const texts = ventLabels(view).map((l) => l.text);
    if (!texts.some((t) => t.includes("natural A>=28Q 28000cm2"))) return `no natural figure in [${texts.join(" | ")}]`;
    if (!texts.some((t) => t.includes("fan 1000m3/h"))) return `no fan figure in [${texts.join(" | ")}]`;
    return null;
  });

  await probe.leg("818b", async (): Promise<LegVerdict> => {
    const view = planOf(await prepare(ROOM));
    if (typeof view === "string") return view;
    const texts = ventLabels(view).map((l) => l.text);
    const want = ["V1 (inlet, 2000mm)", "V2 (outlet, 2500mm)"];
    if (texts.length !== want.length || texts.some((t, i) => t !== want[i])) {
      return `VENT labels [${texts.join(" | ")}] (want [${want.join(" | ")}])`;
    }
    if (texts.some((t) => t.includes("m3/h") || t.includes("cm2"))) return `flow text in [${texts.join(" | ")}]`;
    const A = { x: 2000, y: 0 };
    const B = { x: 2500, y: 5000 };
    const dimension = ventPolys(view).find((p) => joins(p.points, A, B));
    return dimension === undefined ? null : `VENT polyline ${dimension.points.map(fmtPt).join(" -> ")} joins A and B`;
  });

  await probe.leg("818c", async (): Promise<LegVerdict> => {
    const view = planOf(await prepare(SAME_WALL_ROOM, 1000));
    if (typeof view === "string") return view;
    const A = { x: 2000, y: 300 };
    const B = { x: 3900, y: 300 };
    const dashed = ventPolys(view).filter((p) => p.style?.dash === "dashed");
    if (dashed.length !== 1) return `${dashed.length} VENT dashed polylines (want 1)`;
    if (!joins(dashed[0].points, A, B)) {
      return `dashed line ${dashed[0].points.map(fmtPt).join(" -> ")} (want ${fmtPt(A)} -> ${fmtPt(B)})`;
    }
    const texts = ventLabels(view).map((l) => l.text);
    return texts.includes("1900mm") ? null : `no 1900mm label in [${texts.join(" | ")}]`;
  });

  await probe.leg("818d", async (): Promise<LegVerdict> => {
    const solar = { ...ROOM, ports: [{ ...ROOM.ports[0], airflow: "solar" }] };
    const r = await prepare(solar, 1000);
    if (r.status !== 400) return `status ${r.status} (want 400; error type ${errorType(r)})`;
    const type = errorType(r);
    return type === "validation_error" ? null : `error type ${type} (want validation_error)`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("818-main", errorText(err));
  probe.finish();
});
