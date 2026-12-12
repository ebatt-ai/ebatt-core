/**
 * EBATT-312 §8.A runtime acceptance — browser-free DXF export gate (Sprint 5).
 *
 * The deterministic disproof of the live-Worker-500 class (drawings-500/#304)
 * for `POST /api/v1/projects/[id]/drawings/dxf`: exercises the real Workers
 * runtime + D1 + auth chain and asserts the §4.6 contract (no cookie → 401,
 * invalid body → 400, seeded cookie + fixture room → 200 `application/dxf`).
 * On the 200 it writes the raw bytes plus `expected.json` — per-layer entity
 * counts computed HERE from scene arithmetic (cabinet count, port count,
 * unique-tick dim count with its terminators, the §4.3 pinned stroke
 * formula) — the inputs to the executed ezdxf round-trip
 * (`scripts/verify_dxf_roundtrip.py`). The probe
 * imports NOTHING from `src/` — the only shared knowledge is the documented
 * stroke-formula mirror; the counting parser on the other side is ezdxf.
 *
 * Prereqs (local run): apply local D1 migrations, then
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   DXF_OUT_DIR=/tmp/ebatt-dxf BASE_URL=http://localhost:8788 npx tsx scripts/verify-dxf-export-runtime.ts
 *
 * LIVE_CONTRACT_ONLY=1 (live-edge substitute, verify-walkthrough-runtime.ts
 * precedent): case A only — the FIXTURE session exists only in local D1 and
 * the cookie is never transmitted in live mode. Exit 0 = all executed
 * assertions pass; exit 1 = any failure (per-case PASS/FAIL lines with the
 * offending status + body excerpt).
 *
 * EBATT-752 (DF-4, OD-B): DIM LINEs now include one extension line per
 * measured point and one 45° tick per (point, tier), so the expected count is
 * Σ(3n + 2) per axis (`DIM: { LINE: 28, TEXT: 8 }` for ROOM). Case C adds
 * RA-D (no two DIM LINEs coincident or collinear-overlapping, the AutoCAD
 * OVERKILL audit) and RA-E (two legs: vertical DIM figures carry group 50 = 90
 * and horizontal ones none; no axis-aligned DIM LINE crosses a figure box).
 * Fails on `9b0755a8a`: 8 DIM LINEs against an expected 28 (leg 0260), and the
 * TEXT '1000' at (-300, 500) has no group 50 and is crossed by its own
 * LINE (-300,0)->(-300,1000) (RA-E).
 *
 * EBATT-760 (DL-4, OD-3): RA-F checks that no DIM LINE, 45° ticks included,
 * crosses a DIM figure, on ROOM and on the live project's room, which RA-C2
 * posts (200 application/dxf). Its bytes are never written over export.dxf or
 * expected.json. Fails on `bbcee9c76`: RA-F (live room) reports the extension
 * LINE (-50,0)->(-825,0) crossing TEXT '100' at (-500,50).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";
import {
  coincident, crossesBox, dimEntities, dimNum, figureBox, firstFigureCrossing, fmtSeg, LIVE_ROOM, segOf,
} from "./lib/dxf-dim-entities";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings/dxf`;
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const DXF_OUT_DIR = process.env.DXF_OUT_DIR ?? "/tmp/ebatt-dxf";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/** Local shape of the posted room plan (roomSchema mirror — no src imports). */
interface ProbeCabinet {
  rackId: string;
  role: "battery" | "charger" | "equipment";
  xM: number;
  yM: number;
  widthM: number;
  depthM: number;
}
interface ProbeRoom {
  roomLengthM: number;
  roomWidthM: number;
  cabinets: ProbeCabinet[];
  ports: { id: string; wall: string; offsetM: number; type: string; heightM?: number }[];
}

/** §4.6 fixture payload — the dxf-serializer.test.ts / project-room-plan
 *  fixture shape, whose per-layer counts the Sprint-2 tests pin in-repo. */
const ROOM: ProbeRoom = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: "R2", role: "battery", xM: 3, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: "INV1", role: "charger", xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: "p-n", wall: "north", offsetM: 2, type: "inlet" },
    { id: "p-e", wall: "east", offsetM: 1.5, type: "outlet", heightM: 2.4 },
  ],
};

/** Diagonal hatch strokes for one cabinet's clearance zone: the §4.3 pinned formula per rectangle, mirrored (the ONE
 *  shared piece of arithmetic). EBATT-780 (OD-4): four arms, corners out: w × 914 in front, w × 610 at the rear and
 *  610 × d at each side, spacing 50. ROOM clips no arm and no footprint lies in one. */
function clearanceStrokes(widthM: number, depthM: number): number {
  const [w, d] = [widthM * 1000, depthM * 1000];
  const strokes = (a: number, b: number): number => Math.max(0, Math.ceil((a + b) / (50 * Math.SQRT2)) - 1);
  return strokes(w, 914) + strokes(w, 610) + 2 * strokes(610, d);
}
/** EBATT-780: CLEARANCE boundary POLYLINEs per cabinet (the four arms). */
const CLEARANCE_RECTS_PER_CABINET = 4;

/** Unique ticks on one axis: {0, room extent, cabinet near edges}. */
function tickCount(roomMm: number, positionsMm: number[]): number {
  return new Set([0, roomMm, ...positionsMm]).size;
}

/** DimLines (and DIM TEXTs) for n ticks: n − 1 feature spans, plus the overall span when there are ≥ 2 of
 *  them (buildDimensionChains, EBATT-756). So n for n ≥ 3, and 1 for a one-span axis (n = 2). */
function dimCount(n: number): number {
  return n >= 3 ? n : Math.max(0, n - 1);
}

/** DIM LINEs for one axis with n unique ticks and no promotion (EBATT-752, OD-B): n dimension lines + n
 *  extension lines + n tier-1 ticks + 2 overall-tier ticks = 3n + 2. A one-span axis (n = 2, EBATT-756) has
 *  1 line + 2 extension lines + 2 ticks = 5. ROOM promotes nothing: every span is ≥ 1000 mm against
 *  dimensioning.ts's 6 mm-per-digit collision width. */
function dimLineCount(n: number): number {
  return n >= 3 ? 3 * n + 2 : n === 2 ? 5 : 0;
}

/** EBATT-761 (DL-5) gave ROOM's east label V2 a leader past INV1. EBATT-BUGFIX-2373: the plan is drawn north-up, INV1
 *  at y 2400–3000, clear of V2's placeVentLabel point, so buildExpected(ROOM) has no leader: the two triangles only. */
const ROOM_VENT_LEADERS = 0;

/** `{ "<LAYER>": { "<DXFTYPE>": n } }`, zero-count cells omitted (§4.6).
 *  ROOM is fixed 1/2 for a doorless payload: the room rect, and the
 *  2-LINE datum cross; EBATT-800 draws no door polyline and no DOOR label. */
function buildExpected(room: ProbeRoom): Record<string, Record<string, number>> {
  const c = room.cabinets.length;
  const p = room.ports.length;
  const strokes = room.cabinets.reduce((n, cab) => n + clearanceStrokes(cab.widthM, cab.depthM), 0);
  const xs = tickCount(room.roomLengthM * 1000, room.cabinets.map((cab) => cab.xM * 1000));
  const ys = tickCount(room.roomWidthM * 1000, room.cabinets.map((cab) => cab.yM * 1000));
  return {
    ROOM: { POLYLINE: 1, LINE: 2 },
    ...(c > 0 ? { EQUIPMENT: { POLYLINE: c, TEXT: c }, CLEARANCE: { POLYLINE: c * CLEARANCE_RECTS_PER_CABINET, LINE: strokes } } : {}),
    DIM: { LINE: dimLineCount(xs) + dimLineCount(ys), TEXT: dimCount(xs) + dimCount(ys) },
    ...(p > 0 ? { VENT: { POLYLINE: p + ROOM_VENT_LEADERS, TEXT: p } } : {}),
  };
}

interface ProbeResponse {
  status: number;
  contentType: string;
  text: string;
}

/** POST the DXF route. Cookie optional (auth-gate probe). Network errors fold
 *  into a status-0 response so the exit-1 discipline (spec §5 test case 1 —
 *  wrong-port self-test) prints FAIL lines, never a bare stack. */
async function post(payload: unknown, cookie?: string): Promise<ProbeResponse> {
  try {
    // #557: bounded, non-retrying — this POST is the DXF export leg (SPEC §4.3).
    // A timeout throws; the existing catch below folds it into status 0, preserving
    // this script's pre-existing "network error is a FAIL line, not a stack" contract.
    const res = await probeFetch(
      `${BASE_URL}${URL_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(payload),
      },
      { label: "§8.A dxf export POST" },
    );
    return {
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      text: res.text,
    };
  } catch (err) {
    return { status: 0, contentType: "", text: `fetch failed: ${String(err)}` };
  }
}

/** apiError envelope: { error: { type } } — only the 200 body is raw DXF. */
function errorTypeOf(text: string): unknown {
  try {
    return (JSON.parse(text) as { error?: { type?: unknown } })?.error?.type;
  } catch {
    return undefined;
  }
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function skip(name: string): void {
  console.log(`SKIPPED (live-substitute mode): ${name} — requires the FIXTURE session (local D1 only)`);
}

const C2 = "C2: seeded cookie + live-project room → 200 application/dxf, DXF head + EOF tail";
const F_ROOM = "F: no DIM LINE, tick included, crosses a DIM figure (ROOM)";
const F_LIVE = "F: no DIM LINE, tick included, crosses a DIM figure (live room)";

/** The pinned comment/SECTION head and EOF tail of a raw R12 DXF body. */
function dxfShape(r: ProbeResponse): { headOk: boolean; tailOk: boolean } {
  const headOk = r.text.startsWith("999\neBatt.ai floor plan (EBATT-312)") && r.text.includes("0\nSECTION");
  return { headOk, tailOk: r.text.endsWith("0\nEOF") };
}

/** EBATT-752 RA-D and RA-E over the 200 body's DIM entities. */
function checkDimDrafting(dxf: string): void {
  const ents = dimEntities(dxf);
  const segs = ents.filter((e) => e.type === "LINE").map(segOf);
  const texts = ents.filter((e) => e.type === "TEXT");
  let pair = "";
  segs.forEach((s, i) => segs.slice(i + 1).forEach((t) => {
    if (!pair && coincident(s, t)) pair = `${fmtSeg(s)} and ${fmtSeg(t)}`;
  }));
  check(
    "D: no two DIM LINEs coincident or collinear-overlapping",
    segs.length > 0 && pair === "",
    pair ? `coincident: ${pair}` : "no DIM LINE parsed",
  );
  // ROOM's extents start at x = 0, so a figure left of it belongs to a vertical dimension.
  const badTurn = texts.find((t) => (dimNum(t, 10) < 0 ? t.tags.get(50) !== "90" : t.tags.has(50)));
  check(
    "E: vertical DIM figures carry group 50 = 90, horizontal ones none",
    texts.length > 0 && !badTurn,
    badTurn ? `TEXT '${badTurn.tags.get(1)}' at (${dimNum(badTurn, 10)},${dimNum(badTurn, 20)}) group 50=${badTurn.tags.get(50) ?? "absent"}` : "no DIM TEXT parsed",
  );
  let hit = "";
  for (const t of texts) {
    const s = segs.find((x) => crossesBox(x, figureBox(t)));
    if (s && !hit) hit = `LINE ${fmtSeg(s)} crosses TEXT '${t.tags.get(1)}' at (${dimNum(t, 10)},${dimNum(t, 20)})`;
  }
  check("E: no axis-aligned DIM LINE crosses a DIM figure", texts.length > 0 && hit === "", hit || "no DIM TEXT parsed");
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-312 DXF export runtime acceptance against ${BASE_URL}`);

  // Case A (both modes): no cookie → 401 authentication_error, never a 5xx —
  // the drawings-500/#304 disproof for the auth boundary.
  const unauth = await post({ room: ROOM });
  check(
    "A: unauthenticated POST → 401 authentication_error (not 500)",
    unauth.status === 401 && errorTypeOf(unauth.text) === "authentication_error",
    `got ${unauth.status} ${unauth.text.slice(0, 400)}`,
  );

  if (LIVE_CONTRACT_ONLY) {
    skip("B: invalid body → 400 validation_error");
    skip("C: seeded cookie + fixture room → 200 application/dxf + artifacts");
    skip(F_ROOM);
    skip(C2);
    skip(F_LIVE);
  } else {
    // Case B: seeded cookie + invalid body (missing fields) → strict Zod 400.
    const bad = await post({ room: { roomLengthM: 8 } }, COOKIE);
    check(
      "B: invalid body → 400 validation_error",
      bad.status === 400 && errorTypeOf(bad.text) === "validation_error",
      `got ${bad.status} ${bad.text.slice(0, 400)}`,
    );

    // Case C: the happy path — 200 raw R12 ASCII DXF with the pinned
    // comment/SECTION head and EOF tail; write the round-trip artifacts.
    const good = await post({ room: ROOM }, COOKIE);
    const { headOk, tailOk } = dxfShape(good);
    check(
      "C: seeded cookie + fixture room → 200 application/dxf, DXF head + EOF tail",
      good.status === 200 && good.contentType.startsWith("application/dxf") && headOk && tailOk,
      `got ${good.status} content-type=${good.contentType} headOk=${headOk} tailOk=${tailOk} body=${good.text.slice(0, 200)}`,
    );

    if (good.status === 200 && headOk && tailOk) {
      mkdirSync(DXF_OUT_DIR, { recursive: true });
      const dxfPath = join(DXF_OUT_DIR, "export.dxf");
      const expectedPath = join(DXF_OUT_DIR, "expected.json");
      writeFileSync(dxfPath, good.text);
      writeFileSync(expectedPath, `${JSON.stringify(buildExpected(ROOM), null, 2)}\n`);
      console.log(`[§8.A] wrote ${dxfPath}\n[§8.A] wrote ${expectedPath}`);
      checkDimDrafting(good.text);
      const f = firstFigureCrossing(good.text);
      check(F_ROOM, f === "", f);
    }

    // EBATT-760 RA-C2 + RA-F (live room): its bytes stay out of the 0260 artifacts, which are ROOM's.
    const live = await post({ room: LIVE_ROOM }, COOKIE);
    const shape = dxfShape(live);
    const liveOk = live.status === 200 && live.contentType.startsWith("application/dxf") && shape.headOk && shape.tailOk;
    check(C2, liveOk, `got ${live.status} content-type=${live.contentType} headOk=${shape.headOk} tailOk=${shape.tailOk} body=${live.text.slice(0, 200)}`);
    const lf = liveOk ? firstFigureCrossing(live.text) : "not run: RA-C2 failed";
    check(F_LIVE, lf === "", lf);
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed DXF export runtime acceptance assertions passed.");
}

void main().catch((err: unknown) => {
  console.error(`[§8.A] FAILED: uncaught ${String(err)}`);
  process.exit(1);
});
