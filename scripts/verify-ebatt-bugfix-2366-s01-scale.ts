/**
 * EBATT-BUGFIX-2366 §8.A runtime acceptance, browser-free: the live room's S-01 composes at 1:20 (EBATT-808 Sprint 4).
 *
 *   RA-2366a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with the live project's room (LIVE_ROOM)
 *             → 200; FLOOR[0] is S-01 with titleBlock.scaleNotation "1:20 @ A3" and a ga-plan scaleDenominator 20.
 *             The same sheet re-placed in the frozen pre-P05 drawable (revertE808Sheet) reads "1:25 @ A3" / 25 — the
 *             forward pin proving the full view height is the one gained step. Red on 32ae94c23: placeViews kept
 *             fitToSheet's 10 % reserve and the route returned "1:50 @ A3".
 *   RA-2366b  the same request with the 8 × 4 m room (EIGHT_BY_FOUR_ROOM) → 200; S-01 "1:40 @ A3". Guards
 *             over-reach: its 924 pt plan width at 1:25 exceeds the 835 pt beside the schedules column.
 *             EBATT-BUGFIX-2370 added the 1:40 step, so it moved from 1:50 (577.6 × 288.8 pt at 1:40).
 *   RA-2366c  RA-2366a's ga-plan: V3 at V3_AT ± TOL_MM, anchor V3_ANCHOR, and exactly one VENT polyline at
 *             V3_LEADER ± TOL_MM with weight thin, the model coordinates RA-761d pins. Proves the model is unchanged
 *             and only placement moved. Green on 32ae94c23 and after.
 *             EBATT-BUGFIX-2373: drawn north-up, LIVE_ROOM's V3 label is no longer displaced, so RA-2366c prepares
 *             LIVE_ROOM_SOUTH_WALL (LIVE_ROOM's cabinets reflected, drawn beside V3 as the pre-#2373 sheet drew them)
 *             itself, with the same pins. RA-2366a stays on LIVE_ROOM.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-2366-s01-scale
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { LIVE_ROOM, LIVE_ROOM_SOUTH_WALL, type LiveRoom } from "./lib/dxf-dim-entities";
import { revertE808Sheet } from "../src/lib/drawings/__tests__/fixtures/e808-title-block-revert";
import type { DrawingSheet, DrawingView, Label, Point2 } from "../src/lib/drawings/sheet-model";

/** prepare numbers are exact. */
const TOL_MM = 0.1;
/** RA-2366c: copied from scripts/verify-ebatt-761-vent-label-clear.ts (RA-761d); the probes import nothing from
 *  each other. */
const V3_TEXT = "V3 (outlet, 2061mm)";
const V3_AT: Point2 = { x: 1614, y: 752 };
const V3_ANCHOR: NonNullable<Label["anchor"]> = "start";
const V3_LEADER: [Point2, Point2] = [{ x: 2061, y: 150 }, { x: 1742, y: 700 }];

const LIVE_SCALE = "1:20 @ A3";
const LIVE_DENOMINATOR = 20;
/** EBATT-808 Sprint 4: the pre-P05 drawable (566.85 pt) keeps the old step as a forward assertion. */
const PRE_P05_SCALE = "1:25 @ A3";
const PRE_P05_DENOMINATOR = 25;
/** EBATT-BUGFIX-2370: 1:40 joined STANDARD_SCALES, and the 8 × 4 m room fits there (it was 1:50 before). */
const EIGHT_BY_FOUR_SCALE_1_40 = "1:40 @ A3";

type Port = LiveRoom["ports"][number] & { heightM?: number };
/** RA-2366b: the 8 × 4 m room of src/lib/drawings/__tests__/sheet-composer.test.ts, copied inline. */
const EIGHT_BY_FOUR_ROOM: Omit<LiveRoom, "ports"> & { ports: Port[] } = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: "R2", role: "battery", xM: 3, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: "INV1", role: "charger", xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: "p-n", wall: "north", offsetM: 2, type: "inlet" },
    { id: "p-e", wall: "east", offsetM: 1.5, type: "outlet", heightM: 2.4 },
  ],
};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PREPARE_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;

/** S-01 from a prepare of `room` (one authenticated POST, no retries), or the reason there is none. */
async function prepareS01(room: unknown): Promise<DrawingSheet | string> {
  const res = await probeFetch(`${BASE_URL}${PREPARE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), room }),
  }, { retries: 0, label: "ebatt-bugfix-2366 POST drawings/prepare" });
  if (res.status !== 200) return `prepare status ${res.status}: ${res.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(res.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  return s01?.sheetNo === "S-01" ? s01 : `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
}

const near = (a: Point2, b: Point2): boolean => Math.abs(a.x - b.x) <= TOL_MM && Math.abs(a.y - b.y) <= TOL_MM;

const probe = createProbe("[§8.A] EBATT-BUGFIX-2366 live-room S-01 composes at 1:20");
/** S-01's ga-plan view, or the reason there is none. */
const gaPlan = (s01: DrawingSheet | string): DrawingView | string =>
  typeof s01 === "string" ? s01 : s01.views.find((v) => v.id === "ga-plan") ?? "S-01 has no ga-plan view";

async function main(): Promise<void> {
  await probe.leg("2366a", async () => {
    const s01 = await prepareS01(LIVE_ROOM);
    if (typeof s01 === "string") return s01;
    const plan = gaPlan(s01);
    if (typeof plan === "string") return plan;
    const notation = s01.titleBlock?.scaleNotation;
    if (notation !== LIVE_SCALE) return `S-01 scaleNotation ${JSON.stringify(notation)} (want "${LIVE_SCALE}")`;
    if (plan.scaleDenominator !== LIVE_DENOMINATOR) {
      return `ga-plan scaleDenominator ${String(plan.scaleDenominator)} (want ${LIVE_DENOMINATOR})`;
    }
    const pre = revertE808Sheet(s01);
    const preNotation = pre.titleBlock.scaleNotation;
    if (preNotation !== PRE_P05_SCALE) {
      return `S-01 pre-P05 scaleNotation ${JSON.stringify(preNotation)} (want "${PRE_P05_SCALE}")`;
    }
    const prePlan = pre.views.find((v) => v.id === "ga-plan");
    if (prePlan?.scaleDenominator !== PRE_P05_DENOMINATOR) {
      return `pre-P05 ga-plan scaleDenominator ${String(prePlan?.scaleDenominator)} (want ${PRE_P05_DENOMINATOR})`;
    }
    return null;
  });

  await probe.leg("2366b", async () => {
    const s01 = await prepareS01(EIGHT_BY_FOUR_ROOM);
    if (typeof s01 === "string") return s01;
    const notation = s01.titleBlock?.scaleNotation;
    return notation === EIGHT_BY_FOUR_SCALE_1_40
      ? null
      : `8 x 4 m S-01 scaleNotation ${JSON.stringify(notation)} (want "${EIGHT_BY_FOUR_SCALE_1_40}")`;
  });

  await probe.leg("2366c", async () => {
    const v = gaPlan(await prepareS01(LIVE_ROOM_SOUTH_WALL));
    if (typeof v === "string") return v;
    const label = v.labels.find((l) => l.text === V3_TEXT);
    if (!label) return `no '${V3_TEXT}' label on S-01`;
    if (!near(label.at, V3_AT) || label.anchor !== V3_ANCHOR) {
      return `${V3_TEXT} at ${JSON.stringify(label.at)} ${String(label.anchor)} (want ${JSON.stringify(V3_AT)} ${V3_ANCHOR})`;
    }
    const leaders = v.polylines.filter((p) => p.layer === "VENT");
    if (leaders.length !== 1) return `${leaders.length} VENT polylines on S-01 (want 1)`;
    const [l] = leaders;
    const pts = l.points;
    const ok = pts.length === 2 && near(pts[0], V3_LEADER[0]) && near(pts[1], V3_LEADER[1]) && l.style?.weight === "thin";
    return ok ? null : `VENT polyline ${JSON.stringify(l)} (want ${JSON.stringify(V3_LEADER)} thin)`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("2366-main", errorText(err));
  probe.finish();
});
