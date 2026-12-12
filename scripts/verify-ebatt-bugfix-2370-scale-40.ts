/**
 * EBATT-BUGFIX-2370 §8.A runtime acceptance, browser-free: a room too big for 1:25 composes S-01 at 1:40, not 1:50.
 *
 *   RA-2370a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with the 6 × 6 m PRJ-27569B approximation
 *             (SIX_BY_SIX_ROOM) → 200; FLOOR[0] is S-01 with titleBlock.scaleNotation "1:40 @ A3" and a ga-plan
 *             scaleDenominator 40 (measured; 6 × 6 m does not move with EBATT-808 Sprint 4's full view height).
 *   RA-2370b  the same request with a 9 × 8 m room (NINE_BY_EIGHT_ROOM) → 200; S-01 "1:40 @ A3" live and the same
 *             sheet re-placed in the frozen pre-P05 drawable (revertE808Sheet) "1:50 @ A3" — EBATT-808 Sprint 4's
 *             full height gains the one step.
 *   RA-2370c  the same request with the live room (LIVE_ROOM) → 200; S-01 "1:20 @ A3" live and "1:25 @ A3" in the
 *             pre-P05 drawable (EBATT-808 Sprint 4). Guards that 1:40 never displaces 1:25.
 *   RA-2370d  EBATT-808 Sprint 4's live 1:50 guard: a 12 × 10 m room (TWELVE_BY_TEN_ROOM) → 200; S-01 "1:50 @ A3",
 *             proving the full height never over-reaches. Measured.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing. No writes:
 * prepare is side-effect free.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-2370-scale-40
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { revertE808Sheet } from "../src/lib/drawings/__tests__/fixtures/e808-title-block-revert";
import { LIVE_ROOM, type LiveRoom } from "./lib/dxf-dim-entities";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";

const SIX_BY_SIX_SCALE = "1:40 @ A3";
const SIX_BY_SIX_DENOMINATOR = 40;
const NINE_BY_EIGHT_SCALE = "1:40 @ A3";
const NINE_BY_EIGHT_PRE_P05_SCALE = "1:50 @ A3";
const LIVE_SCALE = "1:20 @ A3";
const LIVE_PRE_P05_SCALE = "1:25 @ A3";
const TWELVE_BY_TEN_SCALE = "1:50 @ A3";

/** RA-2370a: a copy of src/lib/drawings/__tests__/fixtures/prj-27569b-6x6-room.ts (the probe imports nothing from
 *  src/ except types). Read from the issued sheet FLOOR-004, not from D1. */
const SIX_BY_SIX_ROOM: LiveRoom = {
  roomLengthM: 6,
  roomWidthM: 6,
  cabinets: [
    { rackId: "C2", role: "battery", xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C3", role: "battery", xM: 3.1, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C4", role: "battery", xM: 3.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C5", role: "battery", xM: 4.3, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C6", role: "battery", xM: 4.9, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C7", role: "battery", xM: 2.5, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: "C8", role: "battery", xM: 3.1, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: "C9", role: "battery", xM: 3.7, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: "C1", role: "battery", xM: 4.3, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: "EQ1", role: "equipment", xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.5 },
  ],
  ports: LIVE_ROOM.ports,
};

/** RA-2370d (EBATT-808 Sprint 4): the live 1:50 over-reach guard, the unit twin of sheet-composer.test.ts's case. */
const TWELVE_BY_TEN_ROOM: LiveRoom = {
  roomLengthM: 12,
  roomWidthM: 10,
  cabinets: [{ rackId: "C1", role: "battery", xM: 6, yM: 5, widthM: 0.6, depthM: 0.5 }],
  ports: LIVE_ROOM.ports,
};

/** RA-2370b: the unit twin is sheet-composer.test.ts's 9 × 8 m over-reach guard. */
const NINE_BY_EIGHT_ROOM: LiveRoom = {
  roomLengthM: 9,
  roomWidthM: 8,
  cabinets: [{ rackId: "C1", role: "battery", xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 }],
  ports: LIVE_ROOM.ports,
};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PREPARE_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;

/** S-01 from a prepare of `room` (one authenticated POST, no retries), or the reason there is none. */
async function prepareS01(room: LiveRoom): Promise<DrawingSheet | string> {
  const res = await probeFetch(`${BASE_URL}${PREPARE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), room }),
  }, { retries: 0, label: "ebatt-bugfix-2370 POST drawings/prepare" });
  if (res.status !== 200) return `prepare status ${res.status}: ${res.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(res.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  return s01?.sheetNo === "S-01" ? s01 : `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
}

/** null when S-01 of `room` carries `want` live and, when given, `preWant` in the frozen pre-P05 drawable. */
async function s01ScaleIs(name: string, room: LiveRoom, want: string, preWant?: string): Promise<string | null> {
  const s01 = await prepareS01(room);
  if (typeof s01 === "string") return s01;
  const notation = s01.titleBlock?.scaleNotation;
  if (notation !== want) return `${name} S-01 scaleNotation ${JSON.stringify(notation)} (want "${want}")`;
  if (preWant === undefined) return null;
  const preNotation = revertE808Sheet(s01).titleBlock.scaleNotation;
  return preNotation === preWant
    ? null
    : `${name} S-01 pre-P05 scaleNotation ${JSON.stringify(preNotation)} (want "${preWant}")`;
}

const probe = createProbe("[§8.A] EBATT-BUGFIX-2370 S-01 takes the 1:40 step");

async function main(): Promise<void> {
  await probe.leg("2370a", async () => {
    const s01 = await prepareS01(SIX_BY_SIX_ROOM);
    if (typeof s01 === "string") return s01;
    const notation = s01.titleBlock?.scaleNotation;
    if (notation !== SIX_BY_SIX_SCALE) return `6 x 6 m S-01 scaleNotation ${JSON.stringify(notation)} (want "${SIX_BY_SIX_SCALE}")`;
    const plan = s01.views.find((v) => v.id === "ga-plan");
    if (!plan) return "6 x 6 m S-01 has no ga-plan view";
    return plan.scaleDenominator === SIX_BY_SIX_DENOMINATOR
      ? null
      : `ga-plan scaleDenominator ${String(plan.scaleDenominator)} (want ${SIX_BY_SIX_DENOMINATOR})`;
  });

  await probe.leg("2370b", () => s01ScaleIs("9 x 8 m", NINE_BY_EIGHT_ROOM, NINE_BY_EIGHT_SCALE, NINE_BY_EIGHT_PRE_P05_SCALE));

  await probe.leg("2370c", () => s01ScaleIs("live-room", LIVE_ROOM, LIVE_SCALE, LIVE_PRE_P05_SCALE));

  await probe.leg("2370d", () => s01ScaleIs("12 x 10 m", TWELVE_BY_TEN_ROOM, TWELVE_BY_TEN_SCALE));

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("2370-main", errorText(err));
  probe.finish();
});
