/**
 * EBATT-542 §8.A Runtime Acceptance — the Assistant uses the project instead of re-asking
 * (#1137), proven over REAL local D1 (the SQLite the Workers preview serves), not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/ai/project-record.test.ts` runs `buildProjectRecord` on
 * hand-built records. None of them sees the stored JSON columns round-trip through
 * `project_contexts` and the real `hydrate()` (including the provenance currency rule), which is
 * the drawings-500 class (`.claude/rules/quality-gates.md`): green under mocks, wrong at the edge.
 *
 * WHY THESE LEGS AND NOT A CHAT CALL. CI binds no `ANTHROPIC_API_KEY`, so `POST /api/v1/ai/chat`
 * returns 503 before the preamble or tools run (SPEC §8.A). The legs therefore run the real
 * readers and the real preamble builder in-process over real local D1. RA-542c's one chat POST
 * proves only that the Worker bundle (with project-record.ts now in the chat route's graph)
 * loads on workerd and answers without a 5xx other than the unconfigured-key 503.
 *
 * LEGS BY SPRINT. Sprint 1: RA-542a (the reader over the stored row). Sprint 2: RA-542b (the
 * real buildProjectContextAwarePrompt renders every held value at stage 9) and RA-542c (the
 * preview's chat route answers < 500). Sprint 3: RA-542d (the calculateIEEE485 fill over the
 * real-D1 record, then the same values through the preview's IEEE 485 route). Sprint 4: RA-542e
 * (form drop) and RA-542f (quote fill), in scripts/lib/ebatt-542-form-quote-legs.ts. Sprint 5:
 * RA-542g/h (selection floored to the saved 320 Ah over three seeded 12 V catalogue rows) and
 * RA-542i (ventilation filled from the project), in scripts/lib/ebatt-542-selection-vent-legs.ts.
 * Sprint 6: RA-542j/k (the D2 chat writers, read back through the preview) and the opt-in, billed
 * RA-542L (the live J11 chat; NOTE without REQUIRE_LLM_LEGS=1), in scripts/lib/ebatt-542-write-legs.ts.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-542<x>` / `FAIL  RA-542<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the
 * floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A failed seed statement prints every leg as FAIL and exits 1. A missing
 * project row, a module that fails to import or an unreachable preview fails that leg (#785);
 * the later legs still run and the exit code is 1.
 *
 * FIXTURE. Seeds its own project (fixed id, delete-then-insert, so reruns are idempotent). The
 * owner is the runtime-acceptance fixture user; importing `FIXTURE` and
 * `SAMPLE_SPEC_REQUIREMENTS` does not run either seed's main. The row is not deleted afterwards:
 * CI starts from a fresh D1.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npm run preview   # RA-542c needs it on BASE_URL (default http://localhost:8788)
 *        npm run verify -- ebatt-542-assistant-held-values-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import { localDb, runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { ra542e, ra542f, type LegContext } from "./lib/ebatt-542-form-quote-legs";
import { catalogueSeedSql, ra542g, ra542h, ra542i } from "./lib/ebatt-542-selection-vent-legs";
import { ra542j, ra542k, ra542L } from "./lib/ebatt-542-write-legs";
import { probeFetch } from "./lib/probe-fetch";
import { stubServerOnly } from "./lib/ebatt-552-legs";
import type { ProjectRecord } from "../src/lib/ai/project-record";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** RA-542L is not listed: it is opt-in, so failAll never prints a FAIL for a leg CI does not run. */
const LEGS = ["RA-542a", "RA-542b", "RA-542c", "RA-542d", "RA-542e", "RA-542f", "RA-542g", "RA-542h", "RA-542i", "RA-542j", "RA-542k"] as const;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PROJECT_ID = "542e0000-0000-4000-8000-000000000001";
const SOURCE = "spec:ebatt542fixture";
const AT = "2026-09-30T00:00:00.000Z";

const SIZING = {
  agingFactor: 1.25, endOfDischargeVpc: 1.85, designMarginFactor: 1.15,
  designLifeYears: null, sizingTemperatureC: 15,
};
const IEEE485 = { requiredCellCapacity: 320, cellsInSeries: 54, designMargin: 1.15, agingFactor: 1.25, temperatureFactor: 1.04 };
const H2 = { hydrogenProduction: 0.0118, ventilationFlow: 2.95, airChangesPerHour: 0.0205 };
const BATTERY = {
  batteryId: "5420003", userBatteryId: null, quantity: 18, seriesGroups: 9, parallelGroups: 2,
  snapshot: {
    batteryId: "5420003", model: "EBATT-542 12V200", manufacturer: "EBATT-542 Fixture Co",
    chemistry: "VRLA", blockVoltageV: 12, cellCount: 6, capacityAh: 200,
    dimensionsMm: { lengthMm: 522, widthMm: 240, heightMm: 219 }, weightKg: 60, capturedAt: AT,
  },
};
const ROOM = { lengthM: 6, widthM: 8, heightM: 3 };
const LOCATION = { country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null };

/** The 12 held requirement fields and the exact values their columns store. */
const HELD_VALUES: Record<string, unknown> = {
  ...SAMPLE_SPEC_REQUIREMENTS,
  agingFactor: SIZING.agingFactor,
  endOfDischargeVpc: SIZING.endOfDischargeVpc,
  designMarginFactor: SIZING.designMarginFactor,
  sizingTemperatureC: SIZING.sizingTemperatureC,
};

const json = (v: unknown): string => sqlText(JSON.stringify(v));

/** Provenance built from the same values the columns store, so the currency rule keeps it. */
function provenance(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(HELD_VALUES).map(([f, value]) => [f, { source: SOURCE, at: AT, value }]),
  );
}

function seedSql(): string {
  const r = SAMPLE_SPEC_REQUIREMENTS;
  const id = sqlText(PROJECT_ID);
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_requests WHERE project_id = ${id};
DELETE FROM project_contexts WHERE id = ${id};
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage,
  stage_statuses_json, application, system_voltage_v, backup_time_minutes, temperature_range_json,
  chemistry_preference, redundancy, standards_json, load_profile_json, sizing_inputs_json,
  requirements_provenance_json, ieee485_result_json, h2_vent_result_json, selected_battery_json,
  room_dimensions_json, location_json)
VALUES (${id}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, 'EBATT-542 Held Values 108 VDC',
  'battery', 'E2E-542', 9, '{}', ${sqlText(r.application)}, ${r.systemVoltageV}, ${r.backupTimeMinutes},
  ${json(r.temperatureRangeC)}, ${sqlText(r.chemistryPreference)}, ${sqlText(r.redundancy)},
  ${json(r.standards)}, ${json(r.loadProfile)}, ${json(SIZING)}, ${json(provenance())},
  ${json(IEEE485)}, ${json(H2)}, ${json(BATTERY)}, ${json(ROOM)}, ${json(LOCATION)});
${catalogueSeedSql()}
SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${id};`.trim();
}

/** The first RA-542a mismatch, or null when the record holds every fixture value. */
function ra542aMismatch(r: ProjectRecord): string | null {
  const v = r.values;
  const checks: Array<[string, boolean]> = [
    ["values.systemVoltageV", v.systemVoltageV === 108],
    ["values.backupTimeMinutes", v.backupTimeMinutes === 480],
    ["values.temperatureRangeC", isDeepStrictEqual(v.temperatureRangeC, { min: 15, max: 30 })],
    ["values.sizingTemperatureC", v.sizingTemperatureC === 15],
    ["values.designMarginFactor", v.designMarginFactor === 1.15],
    ["values.agingFactor", v.agingFactor === 1.25],
    ["values.loadProfile.steps", isDeepStrictEqual(
      (v.loadProfile as { steps?: unknown } | undefined)?.steps,
      SAMPLE_SPEC_REQUIREMENTS.loadProfile.steps,
    )],
    ["values.designLifeYears absent", v.designLifeYears === undefined],
    ...Object.keys(HELD_VALUES).map((f): [string, boolean] => [
      `sources.${f}`, r.sources[f as keyof ProjectRecord["sources"]] === SOURCE,
    ]),
    ["ieee485.requiredCellCapacityAh", r.ieee485?.requiredCellCapacityAh === 320],
    ["ieee485.cellsInSeries", r.ieee485?.cellsInSeries === 54],
    ["h2Vent.hydrogenProductionM3h", r.h2Vent?.hydrogenProductionM3h === 0.0118],
    ["selectedBattery 9 x 2", r.selectedBattery?.seriesGroups === 9 && r.selectedBattery?.parallelGroups === 2],
    ["room", isDeepStrictEqual(r.room, ROOM)],
    ["altitudeM", r.altitudeM === null],
  ];
  const bad = checks.find(([, ok]) => !ok);
  return bad ? `${bad[0]} (record: ${JSON.stringify(r).slice(0, 400)})` : null;
}

async function ra542a(): Promise<string | null> {
  const [{ getProjectContext }, { buildProjectRecord }] = await Promise.all([
    import("../src/lib/project-context/queries"),
    import("../src/lib/ai/project-record"),
  ]);
  const pc = await getProjectContext(localDb(), PROJECT_ID, FIXTURE.userId);
  if (!pc) return `getProjectContext returned null for ${PROJECT_ID}`;
  return ra542aMismatch(buildProjectRecord(pc));
}

/** `system-prompts.ts:695-701` at dfe08133, before EBATT-542: the stage-9 preamble fields. */
const PRE_542_STAGE9 = ["name", "application", "selectedBattery", "roomDimensions", "cabinetPlacements"];
const HIDDEN_BEFORE_542 = ["systemVoltageV", "loadProfile", "backupTimeMinutes", "temperatureRangeC"];

/** Every string SPEC §8.A RA-542b requires the stage-9 preamble to contain. */
function ra542bExpected(): string[] {
  return [
    "stage=9",
    "System voltage: 108 V DC", "Backup time: 480 min", "Site temperature range: 15–30 °C",
    "Sizing temperature basis: 15 °C", "Design margin: 1.15", "Aging factor: 1.25",
    ...SAMPLE_SPEC_REQUIREMENTS.loadProfile.steps.map((s) => `${s.durationMinutes} min at ${s.loadKw} kW (${s.label})`),
    "320 Ah required per string", "hydrogen 0.0118 m³/h", "9 in series × 2 parallel strings = 18 units", "6 × 8 × 3 m",
  ];
}

async function ra542b(): Promise<string | null> {
  const vacuous = HIDDEN_BEFORE_542.filter((f) => PRE_542_STAGE9.includes(f));
  if (vacuous.length > 0) return `non-vacuity: the pre-542 stage-9 list already held ${vacuous.join(", ")}`;
  const [{ getProjectContext }, { buildProjectContextAwarePrompt }] = await Promise.all([
    import("../src/lib/project-context/queries"),
    import("../src/lib/ai/system-prompts"),
  ]);
  const pc = await getProjectContext(localDb(), PROJECT_ID, FIXTURE.userId);
  if (!pc) return `getProjectContext returned null for ${PROJECT_ID}`;
  const preamble = buildProjectContextAwarePrompt(pc);
  const missing = ra542bExpected().find((s) => !preamble.includes(s));
  return missing === undefined ? null : `preamble lacks "${missing}" (preamble: ${JSON.stringify(preamble.slice(0, 600))})`;
}

/** PASS detail for RA-542c, or throws with the reason the route did not answer. */
async function ra542c(): Promise<string> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ebatt_session=${FIXTURE.sessionId}` },
      body: JSON.stringify({ messages: [{ role: "user", content: "EBATT-542 RA-542c bundle probe" }], projectId: PROJECT_ID }),
    },
    { retries: 0, label: "EBATT-542 RA-542c POST /api/v1/ai/chat" },
  );
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    return `status 503: no ANTHROPIC_API_KEY bound — bundle loaded, route answered`;
  }
  if (res.status < 500) return `status ${res.status}: bundle loaded, route answered`;
  throw new Error(`status ${res.status}: ${res.text.slice(0, 300)}`);
}

/** SPEC §8.A RA-542d: the five values the calculateIEEE485 fill takes from the fixture. */
const RA542D_FILLED = { systemVoltage: 108, batteryType: "VRLA", temperature: 15, designMargin: 1.15, agingFactor: 1.25 };
const RA542D_MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };

/**
 * The real loader and fill over real local D1, then the filled values through the preview's
 * IEEE 485 route, normalised as calculation-tools.ts:99-109 does (the tool itself imports
 * server-only and cannot load under tsx, SPEC §2.6). Owner cookie: the route charges anon quota.
 */
async function ra542d(): Promise<string | null> {
  const [{ loadProjectRecord, HELD_INPUT_RULES }, { buildDutyCycleFromSummary }, { normalizeBatteryType }] = await Promise.all([
    import("../src/lib/ai/tools/project-held-inputs"),
    import("../src/lib/calculations/shared/duty-cycle-builder"),
    import("../src/lib/calculations/shared/battery-type-normalizer"),
  ]);
  const record = await loadProjectRecord(localDb(), PROJECT_ID, FIXTURE.userId);
  if (!record) return `loadProjectRecord returned null for ${PROJECT_ID}`;
  const fill = HELD_INPUT_RULES.calculateIEEE485?.fill;
  if (!fill) return "HELD_INPUT_RULES.calculateIEEE485.fill is not defined";
  const filled = fill(RA542D_MODEL_INPUT, record).input;
  const wrong = Object.entries(RA542D_FILLED).find(([k, v]) => !isDeepStrictEqual(filled[k], v));
  if (wrong) return `fill gave ${wrong[0]}=${JSON.stringify(filled[wrong[0]])}, expected ${JSON.stringify(wrong[1])}`;
  const systemVoltage = filled.systemVoltage as number;
  const body = {
    loads: buildDutyCycleFromSummary({ ...RA542D_MODEL_INPUT, systemVoltage, loadType: "dc" }),
    batteryType: normalizeBatteryType(String(filled.batteryType)),
    temperature: filled.temperature, designMargin: filled.designMargin, systemVoltage, agingFactor: filled.agingFactor,
  };
  const res = await probeFetch(
    `${BASE_URL}/api/v1/calculate/ieee485`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ebatt_session=${FIXTURE.sessionId}` },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-542 RA-542d POST /api/v1/calculate/ieee485" },
  );
  if (res.status < 200 || res.status >= 300) return `status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = (JSON.parse(res.text) as { result?: { agingFactor?: unknown; designMargin?: unknown } }).result;
  if (result?.agingFactor !== 1.25 || result?.designMargin !== 1.15) {
    return `result agingFactor=${String(result?.agingFactor)} designMargin=${String(result?.designMargin)} (body: ${res.text.slice(0, 300)})`;
  }
  return null;
}

function failAll(reason: string): never {
  for (const leg of LEGS) console.log(`FAIL  ${leg} — ${reason}`);
  process.exit(1);
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

/** Runs one leg; a throw or a mismatch prints FAIL. True when the leg passed. */
async function runLeg(leg: (typeof LEGS)[number], pass: () => string, run: () => Promise<string | null>): Promise<boolean> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  console.log(problem === null ? `PASS  ${leg}  ${pass()}` : `FAIL  ${leg} — ${problem}`);
  return problem === null;
}

async function main(): Promise<void> {
  // EBATT-936: battery-tools now reaches the readiness chain (server-only); stub the bare
  // specifier in this probe process before any leg dynamically imports it.
  stubServerOnly();
  try {
    const seeded = runSql(seedSql());
    if (Number(seeded[0]?.n) !== 1) failAll(`seed did not leave exactly one fixture row (${JSON.stringify(seeded)})`);
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }
  let chatDetail = "";
  const ctx: LegContext = { baseUrl: BASE_URL, projectId: PROJECT_ID, userId: FIXTURE.userId, sessionId: FIXTURE.sessionId };
  const results = [
    await runLeg("RA-542a", () => "getProjectContext over real local D1 -> buildProjectRecord holds every fixture value with its spec: source", ra542a),
    await runLeg("RA-542b", () => "real local D1 -> buildProjectContextAwarePrompt at stage=9 renders every held value (pre-542 stage-9 list held none of voltage/load/backup/temperature)", ra542b),
    await runLeg("RA-542c", () => `POST /api/v1/ai/chat on the preview answered (${chatDetail})`, async () => {
      chatDetail = await ra542c();
      return null;
    }),
    await runLeg("RA-542d", () => "real local D1 -> loadProjectRecord -> calculateIEEE485 fill gave 108 V, VRLA, 15 °C, 1.15, 1.25; POST /api/v1/calculate/ieee485 with them -> 2xx, result.agingFactor 1.25, designMargin 1.15", ra542d),
    await runLeg("RA-542e", () => "real requestStructuredInput wrapped over real local D1: J11 form 7 -> 0 fields (7 heldFromProject); ieee485_sizing template 11 -> [loadType]", () => ra542e(ctx)),
    await runLeg("RA-542f", () => "real generateQuoteRequest on the fixture project: projectRecord IEEE 485 and H2 filed; GET /api/v1/quotes/{id} on the preview -> 108 V, 320 Ah, 54 cells, VRLA", () => ra542f(ctx)),
    await runLeg("RA-542g", () => "real recommendBatteries wrapped over real local D1: model 100 Ah floored to 320; every candidate provides >= 320 Ah (unwrapped ranks one below)", () => ra542g(ctx)),
    await runLeg("RA-542h", () => "real advancedBatterySearch wrapped over real local D1: no minCapacityAh given, floored to 320; every candidate provides >= 320 Ah (unwrapped ranks one below)", () => ra542h(ctx)),
    await runLeg("RA-542i", () => "real runVentilationDesign wrapped over real local D1: only altitudeMeters missing; H2, flow, height and 30 °C filled; POST /api/v1/ventilation/design on the preview -> same temperatureFactor", () => ra542i(ctx)),
    await runLeg("RA-542j", () => "real saveProjectRequirements wrapped over real local D1 saved designLifeYears 20; GET /api/v1/projects/{id} on the preview -> sizingInputs.designLifeYears 20, source user", () => ra542j(ctx)),
    await runLeg("RA-542k", () => "real selectProjectBattery wrapped over real local D1 saved 5420001 at 9 x 4; GET on the preview -> 36 units, 100 Ah snapshot; raw stage and stage_statuses_json unchanged", () => ra542k(ctx)),
  ];
  const llmOk = await ra542L(ctx, () => void runSql(seedSql()));
  process.exit(results.every(Boolean) && llmOk ? 0 : 1);
}

void main();
