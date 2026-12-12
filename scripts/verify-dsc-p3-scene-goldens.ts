/**
 * EBATT-565 §8.A runtime acceptance (DSC-P3, ADR-024) — browser-free,
 * in-dispatch-safe gate for the scene-unit discriminated-union programme.
 *
 * The union refactor must change nothing a user can observe. This probe proves
 * that against a real Workers runtime plus the real modules executed under tsx,
 * with NO vitest mocks anywhere (the disproof of the live-Worker-500 class, #304):
 *
 *   RA-565a  anonymous GET /design-studio → 200 HTML with the studio placeholder.
 *   RA-565b  a live anonymous POST /api/v1/spatial/optimize result bridges into a
 *            valid scene that projects to BOM + drawing roles, and charger tagging
 *            still lands on slot 0. S2: every live unit has kind "cabinet" and the
 *            tagged slot 0 has kind "chargerCabinet". S6: no live or tagged unit
 *            carries the retired cabinetRole key.
 *   RA-565c  canonicalJson(buildSceneGoldens()) is byte-equal to the committed
 *            src/lib/3d/__tests__/fixtures/scene-goldens.json.
 *   RA-565d  (S2) the golden kind table: per input, the exact ADR-024 `kind`
 *            sequence, and DC roles ["charger","battery"].
 *   RA-565e  (S2) an authenticated POST /api/v1/mechanical/optimize returns at
 *            least one non-null profile sceneData, and every unit of every
 *            sceneData carries kind "cabinet" on the wire. S6: the raw response
 *            text contains no "cabinetRole".
 *   RA-565f  (S6) no unit carries the retired cabinetRole: the committed golden
 *            file has no "cabinetRole" substring and no rebuilt golden unit has
 *            the key.
 *
 * Output: exactly ONE `PASS  RA-565x — …` / `FAIL  RA-565x — …` line per leg
 * (scripts/ra-floor-guard.sh counts these); sub-checks print as indented
 * `ok` / `not ok` detail lines without the RA- token.
 *
 * Side effects: ONE anonymous metered POST /api/v1/spatial/optimize per run (one
 * anon_calc_quota row — the verify-design-studio-runtime.ts precedent). No Origin
 * and no Cookie header: an Origin triggers the session-origin 403 on plain
 * preview, and a reused anon cookie can hit the 429 quota. ONE authenticated
 * POST /api/v1/mechanical/optimize (RA-565e), read-only: the route reads the
 * cabinet catalog (listCabinets) and writes nothing. No other writes.
 *
 * Prereqs:
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # exports E2E_SESSION_COOKIE
 *                              # (CI: leg 0300). Absent = RA-565e FAIL, never a skip.
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-p3-scene-goldens
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { readFileSync } from "node:fs";
import { probeFetch } from "./lib/probe-fetch";
// Relative (not "@/") imports at the entry point, mirroring the other probes.
import {
  buildSceneGoldens,
  canonicalJson,
  GOLDEN_BATTERY_MM,
  GOLDEN_CABINET,
  GOLDEN_INPUT_IDS,
  GOLDEN_WEIGHT_PER_BATTERY_KG,
  type GoldenInputId,
} from "../src/lib/3d/__tests__/fixtures/scene-golden-inputs";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { generateBom } from "../src/lib/3d/bom-generator";
import { sceneToRoomPlan } from "../src/lib/3d/scene-to-room-plan";
import { isChargerCabinet } from "../src/lib/3d/representative-cabinet";
import { applyChargerRole } from "../src/app/room-layout-3d/sector-wiring";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";
import type { MechanicalOptimizationResult } from "../src/lib/mechanical/types";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const STUDIO_PATH = "/design-studio";
const STUDIO_MARKER = "Enter room and battery dimensions";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const LIVE_ROOM = { length: 8, width: 6, height: 3 };
const LIVE_BATTERY_COUNT = 40;
const OPTIMIZE_BODY = {
  room: LIVE_ROOM, batteryWidth: 1.0, batteryDepth: 0.6, batteryHeight: 2.0, batteryCount: 4, systemVoltage: 48,
};
const MECH_PATH = "/api/v1/mechanical/optimize";
const MECH_BODY = {
  battery: { width: 200, height: 200, depth: 200 },
  room: { length: 14, width: 10, height: 3 },
  totalBatteryCount: 40,
  systemVoltage: 48,
};
const SESSION = process.env.E2E_SESSION_COOKIE;
const CHARGER_FIRST = ["chargerCabinet", "cabinet", "cabinet", "cabinet"];
const GOLDEN_URL = new URL("../src/lib/3d/__tests__/fixtures/scene-goldens.json", import.meta.url);
const DETAIL_MAX = 200;

const failedLegs: string[] = [];

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Prints the single per-leg verdict line the floor guard counts. */
function leg(id: string, details: string[], summary: string): void {
  const failed = details.filter((d) => d.startsWith("not ok"));
  for (const d of details) console.log(`    ${d}`);
  if (failed.length === 0) {
    console.log(`PASS  ${id} — ${summary}`);
    return;
  }
  console.error(`FAIL  ${id} — ${failed.length} sub-check(s) failed: ${failed.join("; ").slice(0, DETAIL_MAX * 2)}`);
  failedLegs.push(id);
}

function sub(details: string[], label: string, ok: boolean, detail?: unknown): void {
  const suffix = ok || detail === undefined ? "" : ` (${JSON.stringify(detail)?.slice(0, DETAIL_MAX)})`;
  details.push(`${ok ? "ok" : "not ok"} ${label}${suffix}`);
}

/** RA-565a — the user-observable studio surface answers and never 500s. */
async function legA(): Promise<void> {
  const d: string[] = [];
  try {
    const res = await probeFetch(`${BASE_URL}${STUDIO_PATH}`, { method: "GET" }, { label: "RA-565a GET /design-studio" });
    const contentType = res.headers.get("content-type") ?? "";
    sub(d, `status 200 (got ${res.status})`, res.status === 200, res.text.slice(0, DETAIL_MAX));
    sub(d, "content-type is text/html", contentType.includes("text/html"), contentType);
    sub(d, `body contains "${STUDIO_MARKER}"`, res.text.includes(STUDIO_MARKER));
  } catch (err: unknown) {
    sub(d, `GET ${STUDIO_PATH} reachable on ${BASE_URL} (is \`npm run preview\` up?)`, false, errText(err));
  }
  leg("RA-565a", d, `anonymous GET ${STUDIO_PATH} → 200 HTML with the studio placeholder`);
}

/** RA-565b — a live anonymous optimize result bridges, projects and tags slot 0. */
async function legB(): Promise<void> {
  const d: string[] = [];
  try {
    const res = await probeFetch(
      `${BASE_URL}${OPTIMIZE_PATH}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(OPTIMIZE_BODY) },
      { label: "RA-565b POST /api/v1/spatial/optimize" },
    );
    sub(d, `status 200 (got ${res.status})`, res.status === 200, res.text.slice(0, DETAIL_MAX));
    const body = JSON.parse(res.text) as { success?: unknown; result?: LayoutOptimizationResult };
    sub(d, "success === true", body.success === true, body.success);
    const result = body.result;
    const best = result?.bestCandidate ?? null;
    sub(d, "result.bestCandidate is non-null", best !== null);
    if (result && best) checkBridged(d, result, best);
  } catch (err: unknown) {
    sub(d, `POST ${OPTIMIZE_PATH} answered with a JSON envelope`, false, errText(err));
  }
  leg("RA-565b", d, "live anon optimize result bridges to a valid scene; BOM + drawing roles + charger slot 0 hold");
}

function checkBridged(
  d: string[],
  result: LayoutOptimizationResult,
  best: NonNullable<LayoutOptimizationResult["bestCandidate"]>,
): void {
  const scene = bridgeCandidateToScene(
    best, LIVE_ROOM, GOLDEN_BATTERY_MM, LIVE_BATTERY_COUNT, result.roomAnalysis, GOLDEN_CABINET,
  );
  const n = scene.cabinets.length;
  sub(d, `unit count ${n} === positions ${best.positions.length} > 0`, n === best.positions.length && n > 0);
  sub(d, "every unit position is finite", scene.cabinets.every((c) =>
    [c.position.x, c.position.y, c.position.z].every(Number.isFinite)));
  sub(d, "every data.cabinet dim is > 0", scene.cabinets.every((c) =>
    c.data.cabinet.width > 0 && c.data.cabinet.depth > 0 && c.data.cabinet.height > 0));
  const bom = generateBom(scene, GOLDEN_WEIGHT_PER_BATTERY_KG);
  sub(d, `BOM totalCabinets === ${n}`, bom.totalCabinets === n, bom.totalCabinets);
  const roles = sceneToRoomPlan(scene).cabinets.map((c) => c.role);
  sub(d, "untagged room-plan roles are all battery", roles.every((r) => r === "battery"), roles);
  const tagged = applyChargerRole(scene, true);
  const taggedRoles = sceneToRoomPlan(tagged).cabinets.map((c) => c.role);
  sub(d, "tagged room-plan role[0] === charger", taggedRoles[0] === "charger", taggedRoles);
  sub(d, "isChargerCabinet(tagged slot 0)", isChargerCabinet(tagged.cabinets[0]));
  const liveKinds = scene.cabinets.map((c) => c.kind);
  sub(d, "every live unit has kind === cabinet", liveKinds.every((k) => k === "cabinet"), liveKinds);
  sub(d, "tagged slot 0 has kind === chargerCabinet", tagged.cabinets[0]?.kind === "chargerCabinet", tagged.cabinets[0]?.kind);
  sub(d, "no live or tagged unit has a cabinetRole key", [...scene.cabinets, ...tagged.cabinets].every((c) =>
    !Object.prototype.hasOwnProperty.call(c, "cabinetRole")));
}

/** RA-565c — the five fixed inputs reproduce the committed goldens byte-for-byte. */
function legC(): void {
  const d: string[] = [];
  try {
    const committed = readFileSync(GOLDEN_URL, "utf8");
    const actual = canonicalJson(buildSceneGoldens());
    const equal = actual === committed;
    sub(d, `byte-equal to the committed golden (${committed.length} chars)`, equal, equal ? undefined : firstDiff(actual, committed));
  } catch (err: unknown) {
    sub(d, "goldens rebuilt and the committed file read", false, errText(err));
  }
  leg("RA-565c", d, "canonicalJson(buildSceneGoldens()) is byte-equal to scene-goldens.json");
}

/** RA-565d — every producer writes the expected kind (and DC role) on the goldens. */
function legD(): void {
  const d: string[] = [];
  try {
    const goldens = buildSceneGoldens();
    const kinds = (id: GoldenInputId): Array<string | undefined> => goldens[id].scene.cabinets.map((u) => u.kind);
    const same = (a: unknown[], b: unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);
    for (const id of ["cabinet-charger-envelope", "cabinet-charger-clone"] as const) {
      sub(d, `${id} kinds === ${CHARGER_FIRST.join(",")}`, same(kinds(id), CHARGER_FIRST), kinds(id));
    }
    sub(d, "rack kinds === 4 × openRack", same(kinds("rack"), Array(4).fill("openRack")), kinds("rack"));
    sub(d, "dc kinds === 2 × dcEnclosure", same(kinds("dc"), ["dcEnclosure", "dcEnclosure"]), kinds("dc"));
    const dcRoles = goldens.dc.scene.cabinets.map((u) => (u.kind === "dcEnclosure" ? u.role : undefined));
    sub(d, "dc roles === charger,battery", same(dcRoles, ["charger", "battery"]), dcRoles);
    const mech = kinds("mechanical-handshake");
    sub(d, "mechanical-handshake kinds all cabinet (≥ 1)", mech.length > 0 && mech.every((k) => k === "cabinet"), mech);
  } catch (err: unknown) {
    sub(d, "goldens rebuilt", false, errText(err));
  }
  leg("RA-565d", d, "golden kind table: charger-first cabinets, openRack, dcEnclosure+role, mechanical cabinet");
}

/** RA-565e — an authenticated mechanical optimize carries kind on every wire unit. */
async function legE(): Promise<void> {
  const d: string[] = [];
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  sub(d, "E2E_SESSION_COOKIE present (seed leg 0300 / seed-runtime-acceptance-e2e.ts)", sessionPresent);
  if (sessionPresent) {
    try {
      // No Origin header: auth-middleware runs its CORS check only when Origin is present.
      const res = await probeFetch(
        `${BASE_URL}${MECH_PATH}`,
        {
          method: "POST",
          headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
          body: JSON.stringify(MECH_BODY),
        },
        { label: "RA-565e POST /api/v1/mechanical/optimize" },
      );
      sub(d, `status 200 (got ${res.status})`, res.status === 200, res.text.slice(0, DETAIL_MAX));
      const body = JSON.parse(res.text) as { success?: unknown; result?: MechanicalOptimizationResult };
      sub(d, "success === true", body.success === true, body.success);
      const scenes = (body.result?.profiles ?? []).flatMap((p) => (p.sceneData ? [p.sceneData] : []));
      sub(d, `≥ 1 profile with non-null sceneData (got ${scenes.length})`, scenes.length > 0);
      const wireKinds = scenes.flatMap((sc) => sc.cabinets.map((c) => c.kind));
      sub(d, `every wire unit (${wireKinds.length}) has kind === cabinet`,
        wireKinds.length > 0 && wireKinds.every((k) => k === "cabinet"), wireKinds);
      sub(d, "raw response text contains no \"cabinetRole\"", !res.text.includes('"cabinetRole"'));
    } catch (err: unknown) {
      sub(d, `POST ${MECH_PATH} answered with a JSON envelope`, false, errText(err));
    }
  }
  leg("RA-565e", d, "authenticated mechanical optimize → 200; every sceneData unit has kind cabinet");
}

/** RA-565f — the retired cabinetRole is gone from the golden file and every rebuilt unit. */
function legF(): void {
  const d: string[] = [];
  try {
    const committed = readFileSync(GOLDEN_URL, "utf8");
    sub(d, "committed golden JSON has no \"cabinetRole\" substring", !committed.includes('"cabinetRole"'));
    const goldens = buildSceneGoldens();
    sub(d, "no unit of any golden scene has a cabinetRole key", GOLDEN_INPUT_IDS.every((id) =>
      goldens[id].scene.cabinets.every((u) => !Object.prototype.hasOwnProperty.call(u, "cabinetRole"))));
  } catch (err: unknown) {
    sub(d, "goldens rebuilt and the committed file read", false, errText(err));
  }
  leg("RA-565f", d, "no unit carries the retired cabinetRole (golden file + rebuilt scenes)");
}

function firstDiff(actual: string, committed: string): string {
  const a = actual.split("\n");
  const c = committed.split("\n");
  const i = a.findIndex((line, idx) => line !== c[idx]);
  const at = i === -1 ? a.length : i;
  return `line ${at + 1}: actual=${(a[at] ?? "<eof>").slice(0, DETAIL_MAX)} committed=${(c[at] ?? "<eof>").slice(0, DETAIL_MAX)}`;
}

async function main(): Promise<void> {
  console.log(`EBATT-565 §8.A scene-unit union probe — BASE_URL=${BASE_URL}`);
  await legA();
  await legB();
  legC();
  legD();
  await legE();
  legF();
  if (failedLegs.length > 0) {
    console.error(`\nFAILED — ${failedLegs.length} leg(s): ${failedLegs.join(", ")}`);
    process.exit(1);
  }
  console.log("\nAll EBATT-565 §8.A legs passed.");
}

void main();
