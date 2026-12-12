/**
 * EBATT-813 §8.A runtime acceptance, browser-free: the drawings request boundary keeps every ventilation
 * port half a vent symbol (150 mm) inside its wall, so a GA-plan triangle never overhangs the room, while
 * an in-range port keeps its bytes.
 *
 *   RA-4110a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with a 5 × 4 m room and a south
 *             port at offsetM 5 → 200. S-01's ga-plan has exactly one VENT symbol at at.x 4850 mm
 *             (±TOL_MM) and at least one VENT label whose text contains `4850mm`. Red before this change:
 *             the symbol sat at at.x 5000 mm, on the 5000 mm wall.
 *   RA-4110b  prepare with the same room and offsetM 2.5 → 200, one VENT symbol at at.x 2500 mm (±TOL_MM)
 *             and a VENT label containing `2500mm` — the in-range invariance claim observed at the API.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No
 * writes: prepare is side-effect-free and composes the sheets in memory. FAIL details carry status, error
 * type and counts, never a response body.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-studio-vent-seed
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import type { DrawingSheet, DrawingView, Label, DrawingSymbol } from "../src/lib/drawings/sheet-model";

/** `offsetM × 1000` carries binary floating-point noise, so compare at 0.01 mm (spec §4.5). */
const TOL_MM = 0.01;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const PREPARE_URL = `${BASE_URL}/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;

/** A fresh 5 × 4 m room with one south inlet at `offsetM`, so no leg shares a mutable body. */
const roomWith = (offsetM: number): Record<string, unknown> => ({
  roomLengthM: 5,
  roomWidthM: 4,
  cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
  ports: [{ id: "V1", wall: "south", offsetM, type: "inlet" }],
});

interface Reply {
  status: number;
  text: string;
}

/** One authenticated POST to prepare; no retries. */
async function prepare(offsetM: number): Promise<Reply> {
  const res = await probeFetch(PREPARE_URL, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), room: roomWith(offsetM) }),
  }, { retries: 0, label: "ebatt-813 POST drawings/prepare" });
  return { status: res.status, text: res.text };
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

const ventSymbols = (v: DrawingView): DrawingSymbol[] => v.symbols.filter((s) => s.layer === "VENT");
const ventLabels = (v: DrawingView): Label[] => v.labels.filter((l) => l.layer === "VENT");

/**
 * One leg's assertions: 200, exactly one VENT symbol at `expectMm` and a VENT label naming it. `postedM` is
 * what the request sends; `expectMm` is the position the boundary should yield (4110a: 5 m posted, 4850 mm
 * expected — the clamp pushes it half a vent symbol inside the wall; 4110b: in-range, unchanged).
 */
async function ventVerdict(postedM: number, expectMm: number): Promise<string | null> {
  const p = planOf(await prepare(postedM));
  if (typeof p === "string") return p;
  const symbols = ventSymbols(p.view);
  if (symbols.length !== 1) return `${symbols.length} VENT symbol(s) (want 1)`;
  const { at } = symbols[0];
  if (Math.abs(at.x - expectMm) > TOL_MM) return `VENT symbol at.x ${at.x} mm (want ${expectMm} mm)`;
  const labels = ventLabels(p.view);
  if (labels.length === 0) return "no VENT label";
  const wantText = `${Math.round(expectMm)}mm`;
  const match = labels.find((l) => l.text.includes(wantText));
  return match ? null : `${labels.length} VENT label(s), none contains ${wantText}`;
}

const probe = createProbe("[§8.A] EBATT-813 vents clamp inside their wall at the drawings boundary");

async function main(): Promise<void> {
  /** RA-4110a: a port at the 5 m wall end is pulled to 4.85 m (4850 mm). */
  await probe.leg("4110a", () => ventVerdict(5, 4850));
  /** RA-4110b: a port at 2.5 m is untouched (2500 mm). */
  await probe.leg("4110b", () => ventVerdict(2.5, 2500));
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("4110-main", errorText(err));
  probe.finish();
});
