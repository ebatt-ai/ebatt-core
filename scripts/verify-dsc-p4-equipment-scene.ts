/**
 * EBATT-593 §8.A Runtime Acceptance (DSC-P4-S1): the equipment generate path's
 * requests, routes and scene bridge on a REAL Workers preview (opennextjs-cloudflare
 * preview + the local D1 migrated by e2e-runtime-acceptance.yml through 0080). The
 * Sprint 6 unit tests stub fetch; this probe sends the bodies the client builds, with
 * the client's own modules (equipment-mode.ts, equipment-generate.ts's
 * equipmentSpatialBody, equipment-scene-bridge.ts, scene-invariants.ts), to the live
 * routes over the live 0080 rows.
 *
 * EBATT-599 adds RA-599a–c: the equipment drawings prepare/save chain on the same scene;
 * and RA-599d–e: the server-decided Equipment rack segment on /design-studio (Sprint 6).
 *
 * Legs (browser-free; the anonymous metered POSTs (RA-593d/e) send content-type JSON,
 * NO Origin and NO Cookie, so each mints a fresh anon id; RA-599a–c send the seeded
 * FIXTURE session cookie instead; retries stay 0 on every POST):
 *   RA-593a  anon GET /design-studio → 200 text/html (the dark segment did not break the page).
 *   RA-593b  GET /api/v1/components?review_status=all → 200 with the three 0080 rows and fields.
 *   RA-593c  in-process over the live rows: modulesForVoltage(rows, 110) is empty; the
 *            sub-rack auto-pick resolves the C+5R Flatpack S shelf (EBATT-603 controller
 *            tie-break); validateEquipmentDesignForm (6 kW / 48 V / n+1 / wall-12u-600 /
 *            1 × distribution, the 6-slot shelf forced) is ok and its body passes
 *            ruSlottingBodySchema.
 *   RA-593d  anon POST /api/v1/equipment-racks/optimize with that body → 200, X-Anon-Quota-Limit,
 *            candidates[0] on wall-12u-600 with 2 slots.
 *   RA-593e  anon POST /api/v1/spatial/optimize with equipmentSpatialBody(...) → 200, ≥ 1 candidate.
 *   RA-593f  bridgeEquipmentElevationToScene over the d/e responses → one equipmentRack unit,
 *            shelf modulesFitted 5 of 6, wall-mounted at plinthM, equipmentRack summary set,
 *            no dcSystem, checkSceneInvariants(scene, { count: 1 }) === [].
 *   RA-597a  generateBom over the RA-593f scene → exactly two `equipment-component` lines, each
 *            labelled Indicative (envelope) and carrying its live row's review_status (matched by
 *            model_number); the sub-rack line 5 of 6 fitted; 1 cabinet, 0 batteries, 0 m² (wall).
 *   RA-597b  GET /dev/golden-scene → 404 on the production-built preview (the EBATT-597 dev-only
 *            capture page; mirrors RA-566a for /dev/ui).
 *   RA-599a  authenticated POST drawings/prepare with the body the client builds from the RA-593f
 *            scene (sceneToRoomPlan, equipmentDrawingInputsFromScene, selectRepresentativeCabinet)
 *            → 200; ELEVATION_2D is one E-01 sheet with the equipment-front view (9 rects,
 *            5 hatches), the rectifier design-aid note, and the S-01 row EQ1 / Equipment rack.
 *   RA-599b  multipart POST drawings with one PDF part per prepared doc number plus that compose input
 *            → 2xx, two documents (FLOOR, ELEVATION_2D; EBATT-758: no FLOOR3D without a snapshot),
 *            inputsHash equal to prepare's (the save route forwards `equipment`).
 *   RA-599c  the RA-599a body with equipment.usableRu = 0 → 400 validation_error naming
 *            equipment.usableRu, never 500 (the drawings-500/#304 class).
 *   RA-599d  Host eq-dark.test (a tenant_only fixture tenant with no rows of its own) →
 *            components?type=rectifier_module total 0; GET /design-studio 200 renders the
 *            segment row (control: Enclosed cabinet) and NO Equipment rack segment.
 *   RA-599e  Host ebatt.ai → components include eltek-flatpack-s-48-1800-he; GET /design-studio
 *            renders both the control and the Equipment rack segment.
 *
 * Writes: two anon_calc_quota rows per run (one `equipmentrack`, one `spatial`); RA-599b saves
 * two S0 documents (doc_register rows plus R2 objects) and one R2 compose-input object for the
 * FIXTURE project, and PATCHes its `drawingSet`; RA-599d upserts the `ra-599-no-rectifier`
 * tenant row (INSERT OR REPLACE) and deletes that tenant's own power_components rows (none
 * exist). Nothing else.
 *
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   BASE_URL=http://localhost:8788 npm run verify -- dsc-p4-equipment-scene
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { request } from "node:http";
import { probeFetch } from "./lib/probe-fetch";
import { studioModeMarker } from "../e2e/fixtures/studio-mode";
import { resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-design-studio-e2e";
import {
  INITIAL_EQUIPMENT_FORM, modulesForVoltage, resolveEquipmentComponents, validateEquipmentDesignForm,
  type ValidatedEquipmentInputs,
} from "../src/app/room-layout-3d/equipment-mode";
import { equipmentSpatialBody } from "../src/app/room-layout-3d/generate-paths/equipment-generate";
import { ruSlottingBodySchema } from "../src/lib/calculations/shared/ru-slotting-schemas";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import { generateBom } from "../src/lib/3d/bom-generator";
import { INDICATIVE_ENVELOPE_LABEL } from "../src/lib/3d/bom-lines";
import { sceneToRoomPlan } from "../src/lib/3d/scene-to-room-plan";
import { selectRepresentativeCabinet } from "../src/lib/3d/representative-cabinet";
import { equipmentDrawingInputsFromScene, EQUIPMENT_FRONT_VIEW_ID } from "../src/lib/drawings/project-equipment-rack";
import { RECTIFIER_DESIGN_AID_NOTE } from "../src/lib/calculations/shared/reference-only-parameters";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { RackElevation, RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";
import type { LayoutOptimizationResult } from "../src/lib/spatial/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** RA-599d/e Host-override GETs: a per-socket idle timeout (the DSC-PW probe's rule). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const PROFILE_ID = "wall-12u-600";
const ROOM = { length: 8, width: 6, height: 3 };
const VOLTAGE_DC = 48;
/** 110 V DC: no 0080 rectifier module is rated for it (RA-593c empty-list check). */
const UNRATED_VOLTAGE_DC = 110;
const ID = {
  module: "eltek-flatpack-s-48-1800-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  autoShelf: "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
/** 6 kW / 1.8 kW → 4 modules, + 1 spare for n+1 = 5, on one 6-slot shelf (spec §8.A). */
const EXPECTED_MODULES_FITTED = 5;
const EXPECTED_MODULE_SLOTS = 6;
const EXPECTED_SLOT_COUNT = 2;
/** RA-597a: one BOM line per slot (distribution + shelf), nothing else. */
const EXPECTED_EQUIPMENT_LINES = 2;
/** RA-597b: the EBATT-597 dev-only golden-scene capture page. */
const DEV_GOLDEN_PATH = "/dev/golden-scene";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const DRAWINGS = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** EBATT-755: the drawings request schema accepts only a calendar date YYYY-MM-DD (a datetime is a 400). */
const ISSUE_DATE = "2026-10-04";
/** ElectricalInputs' 15 keys, null: the studio's no-selected-battery body (RoomLayout3DClient). */
const NULL_ELECTRICAL = Object.fromEntries([
  "systemVoltageV", "cellsInSeries", "designMargin", "agingFactor", "temperatureCorrection", "model", "manufacturer",
  "chemistry", "blockVoltageV", "cellCount", "capacityAh", "weightKg", "seriesGroups", "parallelGroups", "quantity",
].map((k) => [k, null]));
/** RA-505d's minimal part: the save route stores bytes, it does not parse them. */
const PDF_PART_BYTES = "%PDF-1.4\n%EBATT-599 RA-599b\n";
/** RA-599a: 1 outline + 2 faceplates + 6 module cells; 5 fitted cells hatched. */
const EXPECTED_E01_RECTS = 9;
const EXPECTED_E01_HATCHES = 5;
/** RA-599d: a tenant_only tenant with no power_components rows of its own → zero rectifier_module rows. */
const DARK_TENANT = { id: "ra-599-no-rectifier", host: "eq-dark.test" } as const;
const SEGMENT = studioModeMarker("equipment"); // the Equipment mode control's SSR marker: present iff it rendered
const CONTROL = studioModeMarker("cabinet"); // the cabinet control's marker; proves the mode row SSR'd (non-vacuity)
const RECTIFIER_LIST = "/api/v1/components?type=rectifier_module";

type Check = [label: string, ok: boolean, detail?: string];
interface Envelope<T> {
  success?: boolean; result?: T;
  error?: { message?: string; type?: string; details?: { issues?: Array<{ path: Array<string | number> }> } };
}
interface PreparedResult { sheetsByType: Record<string, DrawingSheet[]>; docNumbers: Record<string, string>; inputsHash: string }

let failures = 0;
const rows: PowerComponentInput[] = [];
let validated: ValidatedEquipmentInputs | null = null;
let elevation: RackElevation | null = null;
let spatial: LayoutOptimizationResult | null = null;
let equipmentScene: SceneData | null = null;
let prepared: { body: Record<string, unknown>; hash: string; docNumbers: Record<string, string> } | null = null;

/** One `PASS  RA-593x — …` / `FAIL  RA-593x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

async function postJson<T>(path: string, body: unknown, label: string): Promise<{ status: number; headers: Headers; env: Envelope<T> | null }> {
  const r = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }, { label, retries: 0 });
  return { status: r.status, headers: r.headers, env: parseEnvelope<T>(r.text) };
}

/** JSON envelope or null: a non-JSON body (an HTML 500 page) is reported by the leg's status check,
 *  never thrown out of main. */
function parseEnvelope<T>(text: string): Envelope<T> | null {
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return null;
  }
}

/** One GET with an explicit Host header (WHATWG fetch cannot set it), fully buffered as UTF-8.
 *  Copied from verify-dsc-pw-tenant-brand.ts getWithHost; TIMEOUT_MS is a per-socket idle timeout. */
function hostGet(path: string, host: string): Promise<{ status: number; body: string }> {
  const base = new URL(BASE_URL);
  const headers: Record<string, string> = { host, "accept-encoding": "identity", connection: "close" };
  return new Promise((resolve, reject) => {
    const req = request({ hostname: base.hostname, port: base.port, path, method: "GET", headers }, (res) => {
      res.setEncoding("utf8");
      let body = "";
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`RA-599 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

/** result.total of a components envelope; -1 on a non-JSON body (reported by the check, never thrown). */
function totalOf(body: string): number {
  return parseEnvelope<{ total?: number }>(body)?.result?.total ?? -1;
}

/** result.components[].id of a components envelope; [] on a non-JSON body. */
function idsOf(body: string): string[] {
  return (parseEnvelope<{ components?: Array<{ id: string }> }>(body)?.result?.components ?? []).map((c) => c.id);
}

/** Fixed literals only: no request data reaches this SQL. Idempotent. */
function seedDarkTenant(): void {
  runSqlite(`
INSERT OR REPLACE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active,
   logo_url, primary_color_hex, product_name, catalog_scope)
VALUES
  ('${DARK_TENANT.id}', 'RA 599 No Rectifier', '${DARK_TENANT.host}', 'RA 599 No Rectifier',
   'RA 599 <ra@${DARK_TENANT.host}>', 'ra@${DARK_TENANT.host}', 'http://${DARK_TENANT.host}', '${DARK_TENANT.host}',
   'RA 599', '${DARK_TENANT.host}', 1, NULL, NULL, NULL, 'tenant_only');
DELETE FROM power_components WHERE tenant_id = '${DARK_TENANT.id}';`);
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "dsc-p4 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function legB(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "dsc-p4 GET components" });
  if (r.status !== 200) return [["status 200", false, `got ${r.status}`]];
  rows.push(...((JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []));
  const m = rows.find((c) => c.id === ID.module);
  const s = rows.find((c) => c.id === ID.shelf);
  const d = rows.find((c) => c.id === ID.dist);
  return [
    ["status 200", true],
    [`${ID.module} rectifier_module, Flatpack S, 48 V, 1800 W`, m?.component_type === "rectifier_module" &&
      m.series === "Flatpack S" && m.voltage_dc === VOLTAGE_DC && m.power_w === 1800, JSON.stringify(m ?? null)],
    [`${ID.shelf} subrack, 6 slots, 1 U, accepts Flatpack S`, s?.component_type === "subrack" && s.module_slots === 6 &&
      s.u_height === 1 && (s.accepts_module_series ?? []).includes("Flatpack S"), JSON.stringify(s ?? null)],
    [`${ID.dist} dc_distribution, 1 U`, d?.component_type === "dc_distribution" && d.u_height === 1, JSON.stringify(d ?? null)],
  ];
}

async function legC(): Promise<Check[]> {
  if (rows.length === 0) return [["live rows loaded", false, "skipped: RA-593b failed"]];
  const eq = { ...INITIAL_EQUIPMENT_FORM, profileId: PROFILE_ID, rectificationKw: "6", voltageDc: "48", redundancy: "n+1" as const,
    moduleComponentId: ID.module, subrackComponentId: ID.shelf, panelQuantities: { [ID.dist]: "1" } };
  const picked = resolveEquipmentComponents(rows, { ...eq, subrackComponentId: "" }).subrack?.id;
  const v = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment: eq }, rows);
  if (v.ok) validated = v.inputs;
  const parsed = v.ok ? ruSlottingBodySchema.safeParse(v.inputs.body) : null;
  return [
    ["modulesForVoltage(rows, 110) is empty", modulesForVoltage(rows, UNRATED_VOLTAGE_DC).length === 0],
    [`sub-rack auto-pick is ${ID.autoShelf} (EBATT-603 controller tie-break)`, picked === ID.autoShelf, `got ${picked}`],
    ["validateEquipmentDesignForm ok", v.ok, v.ok ? undefined : v.error],
    ["body passes ruSlottingBodySchema", parsed?.success === true, parsed?.success === false ? parsed.error.message : undefined],
  ];
}

async function legD(): Promise<Check[]> {
  if (!validated) return [["validated body", false, "skipped: RA-593c failed"]];
  const r = await postJson<RuSlottingResult>("/api/v1/equipment-racks/optimize", validated.body, "dsc-p4 POST equipment-racks");
  const c = r.env?.result?.candidates ?? [];
  if (r.status === 200 && c.length > 0) elevation = c[0];
  return [
    ["status 200", r.status === 200, `got ${r.status}${r.env?.error?.message ? `: ${r.env.error.message}` : ""}`],
    ["X-Anon-Quota-Limit present", r.headers.get("x-anon-quota-limit") !== null],
    ["candidates.length >= 1", c.length >= 1, `got ${c.length}`],
    [`candidates[0].profileId ${PROFILE_ID}`, c[0]?.profileId === PROFILE_ID, `got ${c[0]?.profileId}`],
    [`candidates[0].slots.length ${EXPECTED_SLOT_COUNT}`, c[0]?.slots.length === EXPECTED_SLOT_COUNT, JSON.stringify(c[0]?.slots ?? null)],
  ];
}

async function legE(): Promise<Check[]> {
  if (!validated) return [["validated profile", false, "skipped: RA-593c failed"]];
  const body = equipmentSpatialBody(ROOM, validated.profile, VOLTAGE_DC, "balanced");
  const r = await postJson<LayoutOptimizationResult>("/api/v1/spatial/optimize", body, "dsc-p4 POST spatial");
  const n = r.env?.result?.candidates.length ?? 0;
  if (r.status === 200 && n > 0) spatial = r.env?.result ?? null;
  return [
    ["status 200", r.status === 200, `got ${r.status}${r.env?.error?.message ? `: ${r.env.error.message}` : ""}`],
    ["result.candidates.length >= 1", n >= 1, `got ${n}; body ${JSON.stringify(body)}`],
  ];
}

async function legF(): Promise<Check[]> {
  if (!validated || !elevation || !spatial) return [["inputs from d/e", false, "skipped: RA-593d/e failed"]];
  const scene = bridgeEquipmentElevationToScene(spatial.bestCandidate ?? spatial.candidates[0], ROOM, elevation,
    validated.profile, validated.components, spatial.roomAnalysis);
  equipmentScene = scene;
  const units = scene.cabinets.filter((u) => u.kind === "equipmentRack");
  const unit = units[0];
  const el = unit?.kind === "equipmentRack" ? unit.elevation : null;
  const shelf = el?.slots.find((s) => s.componentId === ID.shelf);
  const invariants = checkSceneInvariants(scene, { count: 1 });
  return [
    ["exactly one equipmentRack unit", units.length === 1 && scene.cabinets.length === 1, `got ${scene.cabinets.length} units`],
    [`elevation.slots.length ${EXPECTED_SLOT_COUNT}`, el?.slots.length === EXPECTED_SLOT_COUNT, JSON.stringify(el?.slots ?? null)],
    [`shelf modulesFitted ${EXPECTED_MODULES_FITTED} of ${EXPECTED_MODULE_SLOTS}`,
      shelf?.modulesFitted === EXPECTED_MODULES_FITTED && shelf.moduleSlots === EXPECTED_MODULE_SLOTS, JSON.stringify(shelf ?? null)],
    ["elevation.wallMounted", el?.wallMounted === true],
    ["position.y === elevation.plinthM", unit !== undefined && el !== null && unit.position.y === el.plinthM, `${unit?.position.y} vs ${el?.plinthM}`],
    ["scene.equipmentRack defined", scene.equipmentRack !== undefined],
    ["scene.dcSystem undefined", scene.dcSystem === undefined],
    ["checkSceneInvariants === []", invariants.length === 0, invariants.join("; ")],
  ];
}

async function legG(): Promise<Check[]> {
  if (!equipmentScene) return [["scene from f", false, "skipped: RA-593f failed"]];
  const bom = generateBom(equipmentScene);
  const lines = bom.lineItems;
  const shelfModel = rows.find((c) => c.id === ID.shelf)?.model_number;
  const shelfLine = lines.find((l) => l.model === shelfModel);
  const unmatched = lines.filter((l) => !rows.some((r) => r.model_number === l.model && l.reviewStatus === r.review_status));
  const totals = { totalCabinets: bom.totalCabinets, totalBatteries: bom.totalBatteries, totalFootprintM2: bom.totalFootprintM2 };
  return [
    [`exactly ${EXPECTED_EQUIPMENT_LINES} equipment-component lines`, lines.length === EXPECTED_EQUIPMENT_LINES &&
      lines.every((l) => l.category === "equipment-component"), JSON.stringify(lines.map((l) => [l.category, l.model]))],
    [`every description contains "${INDICATIVE_ENVELOPE_LABEL}"`, lines.every((l) => l.description.includes(INDICATIVE_ENVELOPE_LABEL)),
      JSON.stringify(lines.map((l) => l.description))],
    ["every line's reviewStatus equals its live row's review_status (by model_number)", unmatched.length === 0,
      JSON.stringify(lines.map((l) => [l.model, l.reviewStatus]))],
    [`sub-rack line modulesFitted ${EXPECTED_MODULES_FITTED} of ${EXPECTED_MODULE_SLOTS}`,
      shelfLine?.modulesFitted === EXPECTED_MODULES_FITTED && shelfLine.moduleSlots === EXPECTED_MODULE_SLOTS, JSON.stringify(shelfLine ?? null)],
    ["totalCabinets 1, totalBatteries 0, totalFootprintM2 0 (wall-mounted)",
      totals.totalCabinets === 1 && totals.totalBatteries === 0 && totals.totalFootprintM2 === 0, JSON.stringify(totals)],
  ];
}

async function legH(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}${DEV_GOLDEN_PATH}`, undefined, { label: "dsc-p4 GET /dev/golden-scene" });
  return [["status 404", r.status === 404, `got ${r.status}`]];
}

/** The compose body exactly as DrawingsPanel builds it from the RA-593f scene (Sprints 3–5 builders). */
function equipmentComposeBody(scene: SceneData): Record<string, unknown> {
  const equipment = equipmentDrawingInputsFromScene(scene);
  if (!equipment) throw new Error("equipmentDrawingInputsFromScene returned null for the bridged scene");
  const representative = selectRepresentativeCabinet(scene.cabinets) ?? scene.cabinets[0];
  if (!representative) throw new Error("the bridged scene has no cabinet to take systemData from");
  return {
    systemData: representative.data,
    room: sceneToRoomPlan(scene), electrical: NULL_ELECTRICAL, issueDate: ISSUE_DATE, equipment,
  };
}

async function postPrepare(body: unknown, label: string): Promise<{ status: number; env: Envelope<PreparedResult> | null }> {
  const r = await probeFetch(`${BASE_URL}${DRAWINGS}/prepare`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { label, retries: 0 });
  return { status: r.status, env: parseEnvelope<PreparedResult>(r.text) };
}

const statusDetail = (status: number, env: Envelope<unknown> | null): string =>
  `got ${status}${env === null ? " (non-JSON body)" : env.error?.message ? `: ${env.error.message}` : ""}`;

async function legI(): Promise<Check[]> { // RA-599a
  if (!equipmentScene) return [["scene from f", false, "skipped: RA-593f failed"]];
  const body = equipmentComposeBody(equipmentScene);
  const r = await postPrepare(body, "dsc-p4 POST drawings/prepare");
  const res = r.env?.result;
  const elev = res?.sheetsByType.ELEVATION_2D ?? [];
  const view = elev[0]?.views.find((v) => v.id === EQUIPMENT_FRONT_VIEW_ID);
  const schedule = res?.sheetsByType.FLOOR?.[0]?.bom ?? [];
  if (r.status === 200 && res) prepared = { body, hash: res.inputsHash, docNumbers: res.docNumbers };
  return [
    ["status 200", r.status === 200, statusDetail(r.status, r.env)],
    ["ELEVATION_2D is exactly one sheet E-01 with the equipment-front view",
      elev.length === 1 && elev[0].sheetNo === "E-01" && view !== undefined, JSON.stringify(elev.map((s) => [s.sheetNo, s.title]))],
    ["equipment-front: 1 outline + 2 faceplates + 6 module cells, 5 fitted (hatched)",
      view?.rects.length === EXPECTED_E01_RECTS && view.hatches.length === EXPECTED_E01_HATCHES,
      `${view?.rects.length} rects, ${view?.hatches.length} hatches`],
    ["E-01 notes carry RECTIFIER_DESIGN_AID_NOTE verbatim", elev[0]?.notes.includes(RECTIFIER_DESIGN_AID_NOTE) === true],
    ["E-01 notes carry Indicative (envelope), 'unreviewed' and the 1300 mm wall note",
      ["Indicative (envelope)", "unreviewed", "underside 1300 mm"].every((t) => elev[0]?.notes.some((n) => n.includes(t))),
      JSON.stringify(elev[0]?.notes ?? null)],
    ["S-01 schedule row EQ1 / Equipment rack / equipment",
      schedule.some((row) => row.cells[0] === "EQ1" && row.cells[1] === "Equipment rack" && row.cells[3] === "equipment"),
      JSON.stringify(schedule)],
  ];
}

async function legJ(): Promise<Check[]> { // RA-599b
  if (!prepared) return [["prepare result", false, "skipped: RA-599a failed"]];
  const fd = new FormData();
  for (const t of Object.keys(prepared.docNumbers)) {
    fd.append(`pdf_${t}`, new Blob([PDF_PART_BYTES], { type: "application/pdf" }), `${t}.pdf`);
  }
  fd.append("composeInput", JSON.stringify(prepared.body));
  fd.append("expectedDocNumbers", JSON.stringify(prepared.docNumbers));
  const r = await probeFetch(`${BASE_URL}${DRAWINGS}`, { method: "POST", headers: { cookie: COOKIE }, body: fd },
    { label: "dsc-p4 POST drawings", retries: 0 });
  const env = parseEnvelope<{ drawings: { docType: string }[]; inputsHash: string }>(r.text);
  const res = env?.result;
  return [
    ["status 2xx", r.status >= 200 && r.status < 300, statusDetail(r.status, env)],
    // EBATT-758: no snapshot, so prepare numbers and the save files FLOOR and ELEVATION_2D only.
    ["two register documents saved: FLOOR, ELEVATION_2D",
      JSON.stringify(res?.drawings.map((d) => d.docType)) === JSON.stringify(["FLOOR", "ELEVATION_2D"]),
      JSON.stringify(res?.drawings ?? null)],
    // If the save route dropped `equipment`, it would hash a different compose input.
    ["save inputsHash === prepare inputsHash", res?.inputsHash === prepared.hash, `${res?.inputsHash} vs ${prepared.hash}`],
  ];
}

async function legK(): Promise<Check[]> { // RA-599c
  if (!equipmentScene) return [["scene from f", false, "skipped: RA-593f failed"]];
  const body = equipmentComposeBody(equipmentScene);
  const equipment = body.equipment as Record<string, unknown>;
  const r = await postPrepare({ ...body, equipment: { ...equipment, usableRu: 0 } }, "dsc-p4 POST drawings/prepare (usableRu 0)");
  const issues = r.env?.error?.details?.issues ?? [];
  return [
    // A 500 here is the drawings-500/#304 class: malformed wire data must be refused, never thrown.
    ["status 400", r.status === 400, statusDetail(r.status, r.env)],
    ["error.type validation_error", r.env?.error?.type === "validation_error", `got ${r.env?.error?.type}`],
    ["an issue names equipment.usableRu", issues.some((i) => i.path.join(".") === "equipment.usableRu"),
      JSON.stringify(issues.map((i) => i.path))],
  ];
}

async function legL(): Promise<Check[]> { // RA-599d — zero-row tenant: no segment
  seedDarkTenant();
  const api = await hostGet(RECTIFIER_LIST, DARK_TENANT.host);
  const page = await hostGet("/design-studio", DARK_TENANT.host);
  return [
    ["components?type=rectifier_module → 200, total 0", api.status === 200 && totalOf(api.body) === 0, `${api.status} ${totalOf(api.body)}`],
    ["GET /design-studio → 200", page.status === 200, `got ${page.status}`],
    ["the segment row rendered (control)", page.body.includes(CONTROL)],
    ["no Equipment rack segment", !page.body.includes(SEGMENT)],
  ];
}

async function legM(): Promise<Check[]> { // RA-599e — ebatt.ai: the segment renders
  const api = await hostGet(RECTIFIER_LIST, "ebatt.ai");
  const page = await hostGet("/design-studio", "ebatt.ai");
  return [
    [`components?type=rectifier_module → ≥ 1 incl. ${ID.module}`,
      api.status === 200 && idsOf(api.body).includes(ID.module), JSON.stringify(idsOf(api.body))],
    ["GET /design-studio → 200", page.status === 200, `got ${page.status}`],
    ["the segment row rendered (control)", page.body.includes(CONTROL)],
    ["Equipment rack segment rendered", page.body.includes(SEGMENT)],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-593/597/599 §8.A equipment scene probe against ${BASE_URL}`);
  await leg("RA-593a", "anonymous GET /design-studio returns 200 text/html", legA);
  await leg("RA-593b", "GET /api/v1/components lists the three 0080 rows with their fields", legB);
  await leg("RA-593c", "equipment-mode.ts over the live rows: voltage filter, auto-pick, valid P2 body", legC);
  await leg("RA-593d", "anonymous POST /api/v1/equipment-racks/optimize returns a 2-slot wall-12u-600 elevation", legD);
  await leg("RA-593e", "anonymous POST /api/v1/spatial/optimize with equipmentSpatialBody returns a candidate", legE);
  await leg("RA-593f", "the bridge commits one equipmentRack unit that passes the scene invariants", legF);
  await leg("RA-597a", "generateBom over the RA-593f scene: two indicative equipment lines with live review badges", legG);
  await leg("RA-597b", "GET /dev/golden-scene answers 404 on the production-built preview", legH);
  await leg("RA-599a", "authenticated POST drawings/prepare with the client-built equipment body returns the E-01 equipment sheet", legI);
  await leg("RA-599b", "multipart POST drawings saves two documents with inputsHash equal to prepare's", legJ);
  await leg("RA-599c", "drawings/prepare with equipment.usableRu = 0 returns 400 validation_error, never 500", legK);
  await leg("RA-599d", "zero-rectifier tenant: components total 0 and /design-studio renders no Equipment rack segment", legL);
  await leg("RA-599e", "ebatt.ai: components include eltek-flatpack-s-48-1800-he and /design-studio renders the Equipment rack segment", legM);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-593 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
