/**
 * EBATT-632 (ENCLCLEARUI) §8.A RA-632g, split out of verify-ebatt-632-enclclearui.ts to keep it under 300 lines
 * (plan FB4-2; the ebatt-624/626 scripts/lib precedent). Part of the probe's one §8.A artefact.
 *
 * As the shared E2E user on the probe's own project (POST /api/v1/projects, the RA-627 pattern; never E2E_PROJECT_ID):
 * drawings prepare with cabinetBody() → 200, normalised sheetsByType sha256 = CABINET_OUTPUT_SHA256 (the pre-change
 * capture, unchanged by this spec) and the same inputsHash on a repeat. With room.cabinets[0].enclosedFront =
 * { facing: "+y", depthM: 0.914 } → 200: cabinet 0's FLOOR CLEARANCE hatch equals the front-band region (± 1 mm) and
 * lies at or beyond its front plane, the other cabinets' hatches equal the no-key response's, and the inputsHash
 * differs. `enclosedFront: null` → 400 validation_error. The expected region is recomputed from frontBand, as
 * enclosed-room-plan.test.ts does: clearance-region.ts frontRegion is module-private.
 *
 * Writes: 1 project POST + 4 prepare POSTs as the shared E2E user; no retries. Without E2E_SESSION_COOKIE it FAILs.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./probe-fetch";
import { CABINET_OUTPUT_SHA256, cabinetBody } from "./ebatt-627-distswmodel-fixtures";
import type { Check } from "./ebatt-624-enclui-persist-legs";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { ROOM_PLAN_LAYERS, type RoomPlanInputs } from "../../src/lib/drawings/project-room-plan";
import type { DrawingSheet, Rect } from "../../src/lib/drawings/sheet-model";
import { frontBand } from "../../src/lib/spatial/enclosed-rules";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const HTTP_TOO_MANY_REQUESTS = 429;
const BODY_SLICE = 300;
const MM = 1000;
const TOL_MM = 1;
/** NEC 110.26 at 48 V: wallUnitWorkingSpaceM(48) = 0.914 m (spec §8.A RA-632g). */
const KEY = { facing: "+y", depthM: 0.914 } as const;

/** RA-632h reads the keyed FLOOR sheet text from here. */
export interface DrawingsState { floorText: string | null }

type Sheets = Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>;
interface Envelope {
  result?: { project?: { id?: unknown }; sheetsByType?: Sheets; inputsHash?: unknown };
  error?: { type?: unknown };
}
interface Reply { status: number; json: Envelope | null; text: string }

/** One request as the shared E2E user; no retries (verify-ebatt-627-distswmodel.ts call, module-private there). */
async function call(method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-632 RA-632g ${method} ${path}` });
  try {
    return { status: res.status, json: JSON.parse(res.text) as Envelope, text: res.text.slice(0, BODY_SLICE) };
  } catch {
    return { status: res.status, json: null, text: res.text.slice(0, BODY_SLICE) }; // an HTML error page fails on status
  }
}

/** "status <n> — <body>", naming a 429 so a shared-session collision reads as one. */
const got = (r: Reply): string =>
  `status ${r.status}${r.status === HTTP_TOO_MANY_REQUESTS ? " (rate limited: 30 writes/min per user)" : ""} — ${r.text}`;
const sha256 = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** The prepare route's sheetsByType with the per-project title-block fields nulled (verify-ebatt-627 normalised()). */
function normalised(s: Sheets): Record<string, DrawingSheet[]> {
  const strip = (sheets: DrawingSheet[]): DrawingSheet[] => sheets.map((x) =>
    ({ ...x, titleBlock: { ...x.titleBlock, projectName: null as unknown as string, projectCode: null, docNumber: null } }));
  return { FLOOR: strip(s.FLOOR), ELEVATION_2D: strip(s.ELEVATION_2D), FLOOR3D: strip(s.FLOOR3D) };
}

/** Every CLEARANCE-layer hatch region of the FLOOR sheets, in sheet, view and hatch (= projectRoomPlan tag) order. */
const clearanceOf = (s: Sheets): Rect[] => s.FLOOR.flatMap((sheet) => sheet.views.flatMap((v) =>
  v.hatches.filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance).map((h) => h.region)));

/** cabinetBody() with cabinets[0].enclosedFront set to `front` (a fresh body each call). */
function keyedBody(front: unknown): Record<string, unknown> {
  const base = cabinetBody();
  const room = base.room as RoomPlanInputs;
  return { ...base, room: { ...room, cabinets: room.cabinets.map((c, i) => (i === 0 ? { ...c, enclosedFront: front } : c)) } };
}

/** The region the S2 key must hatch for cabinet 0: depth × frontBand, in mm (enclosed-room-plan.test.ts test 1), as
 *  drawn north-up (EBATT-BUGFIX-2373): the input-frame front plane (yM + depthM from the north wall) is drawn at W − it. */
function expectedRegion(): Rect {
  const { roomLengthM, roomWidthM, cabinets: [c] } = cabinetBody().room as RoomPlanInputs;
  const band = frontBand({ length: roomLengthM, width: roomWidthM },
    { x: c.xM, y: c.yM, width: c.widthM, depth: c.depthM, height: 0 }, "north");
  return { x: band.a0 * MM, y: roomWidthM * MM - (c.yM + c.depthM) * MM - KEY.depthM * MM, w: (band.a1 - band.a0) * MM,
    h: KEY.depthM * MM };
}

const near = (a: Rect | undefined, b: Rect): boolean => a !== undefined
  && [[a.x, b.x], [a.y, b.y], [a.w, b.w], [a.h, b.h]].every(([p, q]) => Math.abs(p - q) <= TOL_MM);

/** RA-632g. Sets st.floorText to the keyed response's FLOOR sheets (JSON) for RA-632h. */
export async function drawingsLeg(st: DrawingsState): Promise<Check[]> {
  if (!SESSION) return [["E2E_SESSION_COOKIE set", false, "missing — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips"]];
  const create = await call("POST", "/api/v1/projects", { name: "RA-632 enclclearui drawings" });
  const id = create.json?.result?.project?.id;
  if (create.status !== 201 || typeof id !== "string") return [["POST /api/v1/projects → 201 with an id", false, got(create)]];
  const prepare = (body: unknown): Promise<Reply> => call("POST", `/api/v1/projects/${encodeURIComponent(id)}/drawings/prepare`, body);
  const [first, repeat, keyed, bad] = [await prepare(cabinetBody()), await prepare(cabinetBody()),
    await prepare(keyedBody(KEY)), await prepare(keyedBody(null))];
  const [a, k] = [first.json?.result, keyed.json?.result];
  if (first.status !== 200 || !a?.sheetsByType) return [["prepare cabinetBody() → 200 with sheetsByType", false, got(first)]];
  if (keyed.status !== 200 || !k?.sheetsByType) return [["prepare with enclosedFront → 200 with sheetsByType", false, got(keyed)]];
  st.floorText = JSON.stringify(k.sheetsByType.FLOOR);
  const [plain, hatched, want] = [clearanceOf(a.sheetsByType), clearanceOf(k.sheetsByType), expectedRegion()];
  const front = cabinetBody().room as RoomPlanInputs;
  const frontPlaneMm = front.roomWidthM * MM - (front.cabinets[0].yM + front.cabinets[0].depthM) * MM; // drawn north-up
  return [
    ["no key: normalised sheetsByType sha256 = CABINET_OUTPUT_SHA256", sha256(normalised(a.sheetsByType)) === CABINET_OUTPUT_SHA256,
      sha256(normalised(a.sheetsByType))],
    ["no key, repeated: 200 and the same inputsHash", repeat.status === 200 && typeof a.inputsHash === "string"
      && repeat.json?.result?.inputsHash === a.inputsHash, `${String(a.inputsHash)} vs ${String(repeat.json?.result?.inputsHash)}`],
    ["keyed: cabinet 0's CLEARANCE hatch = the front-band region ± 1 mm", near(hatched[0], want),
      `${JSON.stringify(hatched[0])} vs ${JSON.stringify(want)}`],
    ["keyed: the hatch lies at or beyond the cabinet's front plane (drawn north-up)",
      hatched[0] !== undefined && hatched[0].y + hatched[0].h <= frontPlaneMm + TOL_MM,
      `top ${hatched[0] === undefined ? undefined : hatched[0].y + hatched[0].h} vs front ${frontPlaneMm}`],
    // Cabinet 0's pieces lead both lists (tag order). EBATT-780 hatches an open-rule zone as up to four rectangles,
    // so the other cabinets' hatches are the tails of equal length, not equal-length lists.
    ["keyed: the other cabinets' hatches equal the no-key response's", hatched.length - 1 <= plain.length
      && isDeepStrictEqual(hatched.slice(1), plain.slice(plain.length - (hatched.length - 1))),
      `${hatched.length - 1} other cabinet hatch(es) in cabinetBody()`],
    ["keyed: inputsHash differs from the no-key one", typeof k.inputsHash === "string" && k.inputsHash !== a.inputsHash,
      `${String(k.inputsHash)} vs ${String(a.inputsHash)}`],
    ["enclosedFront: null → 400 validation_error", bad.status === 400 && bad.json?.error?.type === "validation_error", got(bad)],
  ];
}
