/**
 * EBATT-527 §8.A runtime acceptance — the offline recommendation-movement replay against a real
 * Workers preview with a real D1. Everything the movement report claims is computed by replay
 * (scripts/audit/EBATT-527-recommendation-movement.ts); this probe proves, at the edge:
 *
 *   RA-1  the replay (scripts/lib/catalogue-d1.ts + the LIVE engine) reproduces what the Worker
 *         serves for the same rows (whole battery payload) — the foundation of the whole report;
 *   RA-2  `slice(0, 30)` drops a candidate SILENTLY (absent from every list), and the dropped
 *         candidate would have won (in-process counterfactual without near_30) — F6;
 *   RA-3  no-requirement ranking at the edge is still the reference engine's (REFERENCE_STAGE,
 *         the materialised S7 engine after the EBATT-956 Sprint 2 re-baseline) — P06 neutrality
 *         (SPEC §2.6), on the payload that engine can produce.
 *
 * GUARDS (never delete either to simplify this probe). RA-0 guards RA-1 and RA-3 against
 * vacuity: exactly the 31 fixture rows were evaluated and filtered, and nothing else (no foreign
 * catalogue row, no user row) reached the result. RA-2's counterfactual half is what proves
 * absence means "never scored" rather than "ranked 11th or lower". RA-4: no cookie is 401.
 *
 * PREREQS (the probe seeds, reads back and cleans up its own fixture):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts            # tenant + user + session (leg 0150 in CI)
 *   npm run preview:local -- --port 8788
 *   npm run verify -- ebatt-527-movement-replay-runtime
 * RA-3 materialises the reference engine from git history: the checkout needs it (CI: fetch-depth 0).
 *
 * NO `Origin` HEADER ON ANY LEG: auth-middleware CORS-checks only when present, and RA-4 asserts
 * 401-not-500 with no cookie and no Origin. Exit 0 = every leg passed; exit 1 = at least one failed.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { selectionInputSchema } from "../src/lib/batteries/selection-schemas";
import { createCatalogueD1 } from "./lib/catalogue-d1";
import type { Catalogue } from "./lib/catalogue-d1";
import {
  buildCleanupSql, buildReadbackSql, buildSeedSql, FAR_ID, FIXTURE, FIXTURE_ROWS, fixtureCatalogue, NEAR_30_ID,
} from "./lib/ebatt-527-movement-fixture";
import { probeFetch } from "./lib/probe-fetch";
import { loadStageEngine, STAGES } from "./lib/stage-engines";
import type { SelectFn, Stage } from "./lib/stage-engines";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";

export { FIXTURE_ROWS, fixtureCatalogue };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;
const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";
const FIXTURE_COUNT = FIXTURE_ROWS.length;
const RATE_COUNT = FIXTURE_ROWS.filter((r) => r.amps !== null).length;

/** The engine RA-3 compares the edge with. A spec that deliberately moves no-requirement
 *  ranking re-runs the movement runner with --write and re-points this, as a declared act. */
export const REFERENCE_STAGE: Stage["id"] = "S7";

type Body = Record<string, unknown>;
const BASE = { requiredCapacityAh: FIXTURE.requiredCapacityAh, chemistry: "VRLA", dischargeTimeMinutes: FIXTURE.durationMinutes, maxResults: 10 };
/** SPEC §8.A requests. No designLifeRequirement on any: the edge takes the three-argument call. */
export const REQUESTS: readonly { name: string; body: Body }[] = [
  { name: "Q1", body: { ...BASE, systemVoltage: 48 } },
  { name: "Q2", body: { ...BASE, systemVoltage: 110, applicationType: "substation", criticality: "critical" } },
  { name: "Q3", body: { ...BASE, systemVoltage: 48, peakCurrentA: 11000 } },
  { name: "Q4", body: { ...BASE, systemVoltage: 110, peakCurrentA: 11000, applicationType: "telecom" } },
];

type Result = Record<string, unknown>;
type Entry = Record<string, unknown>;
const arr = (v: unknown): Entry[] => (Array.isArray(v) ? (v as Entry[]) : []);
const meta = (r: Result): Entry => (r.metadata ?? {}) as Entry;
const idOf = (e: Entry): unknown => (e.battery as Entry | undefined)?.id ?? e.batteryId;

/** `[recommendation, ...alternatives]`, a null recommendation dropped. */
export function rankedOf(r: Result): Entry[] {
  return [...(r.recommendation ? [r.recommendation as Entry] : []), ...arr(r.alternatives)];
}

/** A ranked `battery` object projected onto `batteryKeys` when given; untouched otherwise so a
 *  missing key the edge carries still shows as a diff. */
function projectBattery(value: unknown, keys: ReadonlySet<string> | undefined): unknown {
  if (keys === undefined || value === null || typeof value !== "object") return value;
  const out: Entry = {};
  for (const [k, v] of Object.entries(value as Entry)) if (keys.has(k)) out[k] = v;
  return out;
}

/** The keys of the first ranked entry's `battery` payload (every entry has one shape); empty when
 *  nothing is ranked. RA-3 derives its projection from the reference's own replay this way. */
export function batteryKeysOf(r: Result): Set<string> {
  const battery = rankedOf(r)[0]?.battery;
  return battery !== null && typeof battery === "object" ? new Set(Object.keys(battery)) : new Set();
}

/** SPEC §8.A: what RA-1 / RA-3 compare, in this order. `batteryKeys` scopes each ranked battery
 *  object to the payload the reference engine can emit (RA-3); omitted, the whole payload compares. */
export function fingerprint(r: Result, batteryKeys?: ReadonlySet<string>): unknown {
  const m = meta(r);
  return {
    ranked: rankedOf(r).map((e) => ({ battery: projectBattery(e.battery, batteryKeys), score: e.score, configuration: e.configuration, reasoning: e.reasoning, source: e.source })),
    excluded: arr(r.excluded).map((e) => ({ batteryId: e.batteryId, cause: e.cause, reason: e.reason, basis: e.basis }))
      .sort((a, b) => Number(a.batteryId) - Number(b.batteryId)),
    metadata: { candidatesEvaluated: m.candidatesEvaluated, candidatesFiltered: m.candidatesFiltered,
      voltageConfigurationsConsidered: m.voltageConfigurationsConsidered, appliedWeights: m.appliedWeights,
      endVoltagePerCell: m.endVoltagePerCell },
  };
}

/** One in-process replay: the body parsed as the route parses it, tenant "ebatt", NO userId,
 *  JSON round-tripped because the edge's JSON drops `undefined` keys. */
export async function replay(select: SelectFn, body: Body, catalogue: Catalogue = fixtureCatalogue()): Promise<Result> {
  const result = await select(createCatalogueD1(catalogue), FIXTURE.tenantId, selectionInputSchema.parse(body));
  return JSON.parse(JSON.stringify(result)) as Result;
}

export function stageOf(id: Stage["id"]): Stage {
  const stage = STAGES.find((s) => s.id === id);
  if (!stage) throw new Error(`no stage ${id} in STAGES`);
  return stage;
}

/** First differing path between two JSON values, for a readable FAIL line. */
export function firstDiff(a: unknown, b: unknown, path = "$"): string | null {
  if (isDeepStrictEqual(a, b)) return null;
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) {
      const d = firstDiff((a as Entry)[k], (b as Entry)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: edge ${JSON.stringify(a)?.slice(0, 160)} vs replay ${JSON.stringify(b)?.slice(0, 160)}`;
}

// --- seed (the seed-ebatt-515-wh-per-kg-e2e.ts pattern: cleanup, insert, read back) ---

function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const file = join(mkdtempSync(join(tmpdir(), "ebatt-527-probe-")), `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  const args = ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file, ...extraArgs];
  try {
    return execFileSync("npx", args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  } catch (err: unknown) {
    const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr ?? "") : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function rowsOf(json: string): Entry[] {
  const parsed = JSON.parse(json) as unknown;
  return (Array.isArray(parsed) ? (parsed[0] as Entry)?.results : (parsed as Entry).results) as Entry[] ?? [];
}

/** Throws unless all 31 batteries and 20 rates read back with the numbers the replay uses. */
function seed(): void {
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  const sql = buildReadbackSql();
  const batteries = rowsOf(runD1(sql.batteries, "readback-batteries", ["--json"]));
  const rates = rowsOf(runD1(sql.rates, "readback-rates", ["--json"]));
  if (batteries.length !== FIXTURE_COUNT || rates.length !== RATE_COUNT) {
    throw new Error(`[seed] readback: ${batteries.length} batteries (want ${FIXTURE_COUNT}), ${rates.length} rates (want ${RATE_COUNT})`);
  }
  const byId = new Map(batteries.map((b) => [Number(b.id), b]));
  for (const r of FIXTURE_ROWS) {
    const b = byId.get(r.id);
    if (!b || Number(b.nominal_capacity_ah) !== r.capacityAh || Number(b.weight_kg) !== r.weightKg ||
      Number(b.nominal_voltage) !== r.nominalVoltage || b.deactivated_at !== null || b.tenant_id !== FIXTURE.tenantId) {
      throw new Error(`[seed] readback mismatch for id=${r.id}: ${JSON.stringify(b)}`);
    }
  }
  console.log(`[seed] ${FIXTURE_COUNT} batteries and ${RATE_COUNT} rate rows seeded and read back`);
}

// --- legs ---

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): boolean {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
  return ok;
}

async function post(body: Body, label: string, cookie = true): Promise<{ status: number; result: Result; text: string }> {
  const headers = { "content-type": "application/json", ...(cookie ? { cookie: COOKIE } : {}) };
  const res = await probeFetch(`${BASE_URL}${SELECT_PATH}`, { method: "POST", headers, body: JSON.stringify(body) }, { label });
  let parsed: unknown = null;
  try { parsed = JSON.parse(res.text); } catch { parsed = null; } // non-JSON fails RA-0 below
  return { status: res.status, result: ((parsed as { result?: Result } | null)?.result ?? {}) as Result, text: res.text };
}

const FIXTURE_IDS = new Set(FIXTURE_ROWS.map((r) => r.id));

/** RA-0: 200, exactly the 31 fixture rows evaluated and filtered, and only fixture catalogue ids. */
function guard(name: string, res: { status: number; result: Result; text: string }): boolean {
  const m = meta(res.result);
  const ranked = rankedOf(res.result);
  const excluded = arr(res.result.excluded);
  const foreign = [...ranked, ...excluded].map(idOf).filter((id) => !FIXTURE_IDS.has(Number(id)));
  const notCatalog = ranked.filter((e) => e.source !== "catalog").concat(excluded.filter((e) => e.source === "user"));
  return check(`RA-0 ${name} 200, candidatesEvaluated = candidatesFiltered = ${FIXTURE_COUNT}, every id a fixture row, every ranked source "catalog"`,
    res.status === 200 && m.candidatesEvaluated === FIXTURE_COUNT && m.candidatesFiltered === FIXTURE_COUNT &&
      foreign.length === 0 && notCatalog.length === 0,
    `status ${res.status}, evaluated ${String(m.candidatesEvaluated)}, filtered ${String(m.candidatesFiltered)}, ` +
    `foreign ids [${foreign.join(", ")}], non-catalog ${notCatalog.length} — a foreign VRLA row in [5000, 250000] Ah, ` +
    `a user battery, or the fixture was not seeded; body ${res.text.slice(0, 300)}`);
}

const RA3_MESSAGE =
  `No-requirement ranking moved relative to the reference engine (${REFERENCE_STAGE}) that the EBATT-527 report measured. ` +
  "If the move is intended, this pull request re-runs `scripts/audit/EBATT-527-recommendation-movement.ts --write` " +
  "and re-points REFERENCE_STAGE as a declared act. If it is not intended, the change breaks ADR-0009's " +
  "provenance-absent guarantee";

/** RA-2: the edge's Q1 names `far` nowhere, and the replay without near_30 recommends it. */
async function truncation(live: SelectFn, q1: Result | null): Promise<void> {
  const name = "RA-2 Q1: far (the 31st by distance) is absent from recommendation, alternatives and excluded at the edge, " +
    "AND the replay over the fixture minus near_30 recommends far";
  if (!q1) {
    check(name, false, "RA-0 failed for Q1; not comparable");
    return;
  }
  const seen = [...rankedOf(q1), ...arr(q1.excluded)].map(idOf).some((id) => Number(id) === FAR_ID);
  const without = await replay(live, REQUESTS[0].body, fixtureCatalogue(FIXTURE_ROWS.filter((r) => r.id !== NEAR_30_ID)));
  const rec = idOf((without.recommendation ?? {}) as Entry);
  check(name, !seen && Number(rec) === FAR_ID,
    `far named at the edge: ${seen}; counterfactual recommendation ${String(rec)} (want ${FAR_ID})`);
}

async function legs(): Promise<void> {
  const live = await loadStageEngine(stageOf("LIVE"));
  let reference: SelectFn | null = null;
  let refError = "";
  try {
    reference = await loadStageEngine(stageOf(REFERENCE_STAGE));
  } catch (err: unknown) {
    refError = `could not materialise ${REFERENCE_STAGE}: ${err instanceof Error ? err.message : String(err)}`;
  }
  const edge: (Result | null)[] = [];
  for (const q of REQUESTS) {
    const res = await post(q.body, `EBATT-527 ${q.name}`);
    edge.push(guard(q.name, res) ? res.result : null);
  }
  for (const [i, q] of REQUESTS.entries()) {
    const e = edge[i];
    const d = e ? firstDiff(fingerprint(e), fingerprint(await replay(live, q.body))) : "RA-0 failed; not comparable";
    check(`RA-1 ${q.name} edge fingerprint equals the replay of the LIVE engine over the fixture`, d === null, String(d));
  }
  await truncation(live, edge[0]);
  for (const [i, q] of REQUESTS.entries()) {
    const e = edge[i];
    let d: string | null;
    if (!e) d = "RA-0 failed; not comparable";
    else if (!reference) d = refError;
    else {
      const ref = await replay(reference, q.body);
      // EBATT-715 added review_status / rating_basis to the battery payload AFTER the older stages,
      // so a frozen stage engine may not emit them. Compare the payload IT produces; RA-1 keeps the
      // whole-payload equality against LIVE, so a field the replay drops is still caught.
      const keys = batteryKeysOf(ref);
      const projected = keys.size > 0 ? keys : undefined; // no ranked entry -> no vacuous pass
      d = firstDiff(fingerprint(e, projected), fingerprint(ref, projected));
    }
    check(`RA-3 ${q.name} edge fingerprint equals the replay of ${REFERENCE_STAGE} (${stageOf(REFERENCE_STAGE).sha?.slice(0, 8)})`,
      d === null, `${RA3_MESSAGE}. ${String(d)}`);
  }
  const anon = await post(REQUESTS[0].body, "EBATT-527 RA-4 (no cookie)", false);
  check("RA-4 POST without a session cookie returns 401, not 500", anon.status === 401, `got ${anon.status} ${anon.text.slice(0, 200)}`);
}

async function main(): Promise<void> {
  console.log(`EBATT-527 §8.A movement-replay probe against ${BASE_URL}`);
  seed();
  try {
    await legs();
  } finally {
    runD1(buildCleanupSql(), "cleanup-after"); // leave no VRLA rows ≥ 42 500 Ah behind for later legs
  }
  if (failures.length > 0) {
    console.log(`\n${failures.length} leg(s) FAILED`);
    process.exit(1);
  }
  console.log("\nall legs passed");
}

// Run only when invoked directly: the offline pre-flight imports the exports above.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(`EBATT-527 probe FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
