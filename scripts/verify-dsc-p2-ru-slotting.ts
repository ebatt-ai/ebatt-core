/**
 * EBATT-582 §8.A Runtime Acceptance: POST /api/v1/equipment-racks/optimize on a REAL
 * Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml, which includes 0073, 0079 and 0080). vitest mocks the
 * D1 lookup, the quota UPSERT and the Worker bundle; only a real response proves the
 * SQL, the `server-only` engine inside the bundle and the anon quota under the new
 * `equipmentrack` scope.
 *
 * Setup: anon GET /api/v1/components?review_status=all, indexed by id, for the four
 * 0080 rows below. Expected values are COMPUTED from the returned rows with the
 * engine's formulas (engine-ru-demand.ts resolveDerivedDemand / planRuDemand,
 * including the 1 mW kW→W rounding), so a curator's data correction does not break
 * the probe but a deleted row does: every dependent leg then FAILS (never skips).
 *
 * Legs (browser-free; every POST sends content-type JSON and NO Origin header; each
 * anonymous leg sends no cookie, so it mints a fresh anon id, except RA-582g):
 *   RA-582a  anon, derived 6 kW / 48 V / n+1 (48 V module + 6-slot shelf), explicit
 *            1 × distribution, wall-12u-600 → 200, ≥ 1 candidate; demandResolved,
 *            slots (startRu desc), usedRu, reviewStatus, dataGaps and the totals
 *            (±0.05) equal the formula; X-Anon-Quota-Limit 3.
 *   RA-582b  the RA-582a body twice → both 200, `result` identical (metadata excluded).
 *   RA-582c  derived 150 kW on wall-12u-600 → 200, candidates [], feasible 0,
 *            pruned.ru_overflow === evaluated (the computed usedRu exceeds 12 RU).
 *   RA-582d  24 V module at voltageDc 48, 2 kW → 200, candidates [],
 *            pruned.compat === evaluated.
 *   RA-582e  explicit ra-582-no-such-component → 400 validation_error,
 *            details.code unknown_component, details.componentIds contains the id.
 *   RA-582f  quantity 0 → 400 validation_error in the standard envelope.
 *   RA-582g  call 1 without a cookie, calls 2–4 replay its ebatt_anon_sid → 200
 *            (remaining 2, 1, 0) then 429 rate_limit_exceeded: the D1 UPSERT under
 *            the new scope.
 *   RA-582h  the RA-582a body with the role-'user' session of leg 0120 → 200, no
 *            X-Anon-Quota-Limit, no ebatt_anon_sid Set-Cookie.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE as EXPERT_REQ } from "./seed-admin-expert-requests-e2e";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { RackDataGap, RuSlottingResult } from "../src/lib/calculations/shared/ru-slotting-types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/v1/equipment-racks/optimize`;
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUOTA_LIMIT = "3";
const TOLERANCE = 0.05;
const PROFILE_ID = "wall-12u-600";
/** Spare modules for n+1 (engine-ru-demand.ts RU_DEMAND.REDUNDANCY_MODULES). */
const N_PLUS_1_SPARES = 1;
const ID = {
  module48: "eltek-flatpack-s-48-1800-he",
  module24: "eltek-flatpack-s-24-1000-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
const REVIEW_RANK: Record<string, number> = { verified: 0, unreviewed: 1, flagged: 2 };

type Row = PowerComponentInput;
interface Envelope {
  success?: boolean;
  result?: RuSlottingResult;
  error?: { type?: string; message?: string; details?: { code?: string; componentIds?: unknown; issues?: unknown } };
}
interface PostResponse { status: number; body: Envelope | null; headers: Headers }
interface Expected {
  moduleCount: number; subrackCount: number; rectifierKwInstalled: number; usedRu: number;
  totalWeightKg: number; totalHeatW: number; reviewStatus: string; dataGaps: RackDataGap[];
}

let failures = 0;
const rows = new Map<string, Row>();
let setupProblem: string | null = null;

/** `PASS  RA-582x` lines are what scripts/ra-floor-guard.sh counts. */
async function leg(name: string, run: () => Promise<string | null>, note?: () => string): Promise<void> {
  const problem = await run().catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`);
  if (problem === null) console.log(`PASS  ${name}${note ? ` (${note()})` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}: ${problem}`);
  }
}

async function post(payload: unknown, cookie?: string): Promise<PostResponse> {
  // No Origin header: the same-origin path of the session check. retries stays 0:
  // every anon POST spends quota, so a retry would skew RA-582g.
  const r = await probeFetch(ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(payload),
  }, { label: "dsc-p2-ru-slotting POST" });
  let body: Envelope | null = null;
  try {
    body = JSON.parse(r.text) as Envelope;
  } catch {
    body = null; // reported by the leg as a non-JSON status, never thrown out of main
  }
  return { status: r.status, body, headers: r.headers };
}

function derivedBody(kw: number, moduleId: string): unknown {
  return {
    profileIds: [PROFILE_ID],
    demand: {
      explicit: [{ componentId: ID.dist, quantity: 1 }],
      derived: { rectificationKw: kw, voltageDc: 48, redundancy: "n+1",
        moduleComponentId: moduleId, subrackComponentId: ID.shelf },
    },
  };
}
const RA_A_BODY = derivedBody(6, ID.module48);

async function loadRows(): Promise<void> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, {
    label: "dsc-p2-ru-slotting GET components",
  });
  if (r.status !== 200) {
    setupProblem = `setup: GET /api/v1/components status ${r.status}`;
    return;
  }
  const list = (JSON.parse(r.text) as { result?: { components?: Row[] } }).result?.components ?? [];
  for (const c of list) rows.set(c.id, c);
  const missing = Object.values(ID).filter((id) => !rows.has(id));
  if (missing.length > 0) setupProblem = `setup: row ${missing.join(", ")} missing`;
}

function row(id: string): Row {
  if (setupProblem) throw new Error(setupProblem);
  return rows.get(id) as Row;
}

function num(value: number | null, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`setup: ${what} is ${String(value)}`);
  return value;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const byteCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Gaps as engine-ru-demand.ts collectGaps: byte order, the module never reports heat. */
function expectedGaps(used: Row[], moduleId: string): RackDataGap[] {
  const gaps: RackDataGap[] = [];
  for (const c of [...used].sort((a, b) => byteCompare(a.id, b.id))) {
    if (c.weight_kg === null) gaps.push({ componentId: c.id, field: "weight_kg" });
    if (c.depth_mm === null) gaps.push({ componentId: c.id, field: "depth_mm" });
    if (c.heat_load_w === null && c.id !== moduleId) gaps.push({ componentId: c.id, field: "heat_load_w" });
  }
  return gaps;
}

/** The engine's derived-demand formulas over the returned rows (1 × distribution). */
function expected(kw: number, moduleId: string): Expected {
  const mod = row(moduleId);
  const shelf = row(ID.shelf);
  const dist = row(ID.dist);
  const powerW = num(mod.power_w, `${mod.id}.power_w`);
  const demandW = Math.round(kw * 1e6) / 1e3; // 1 mW resolution, as resolveDerivedDemand
  const moduleCount = Math.ceil(demandW / powerW) + N_PLUS_1_SPARES;
  const subrackCount = Math.ceil(moduleCount / num(shelf.module_slots, `${shelf.id}.module_slots`));
  const lossW = demandW * (100 / num(mod.efficiency_pct, `${mod.id}.efficiency_pct`) - 1); // loss at demand
  const used = [mod, shelf, dist];
  return {
    moduleCount, subrackCount,
    rectifierKwInstalled: round3((moduleCount * powerW) / 1000),
    usedRu: subrackCount * Math.ceil(num(shelf.u_height, `${shelf.id}.u_height`)) +
      Math.ceil(num(dist.u_height, `${dist.id}.u_height`)),
    totalWeightKg: round1((dist.weight_kg ?? 0) + subrackCount * (shelf.weight_kg ?? 0) + moduleCount * (mod.weight_kg ?? 0)),
    totalHeatW: round1((dist.heat_load_w ?? 0) + subrackCount * (shelf.heat_load_w ?? 0) + lossW),
    reviewStatus: used.reduce((w, c) => (REVIEW_RANK[c.review_status] > REVIEW_RANK[w] ? c.review_status : w), "verified"),
    dataGaps: expectedGaps(used, moduleId),
  };
}

function okResult(r: PostResponse): RuSlottingResult {
  if (r.status !== 200) throw new Error(`status ${r.status} (expected 200)${r.body ? `: ${r.body.error?.message}` : ", non-JSON body"}`);
  if (r.body?.success !== true || !r.body.result) throw new Error("success !== true or no result");
  return r.body.result;
}

function candidateProblem(res: RuSlottingResult, exp: Expected): string | null {
  for (const c of res.candidates) {
    const tag = `${c.id} (${c.templateId})`;
    if (c.slots.some((s, i) => i > 0 && s.startRu >= c.slots[i - 1].startRu)) return `${tag} slots not sorted by startRu desc`;
    if (c.usedRu !== exp.usedRu) return `${tag} usedRu ${c.usedRu} (expected ${exp.usedRu})`;
    if (c.reviewStatus !== exp.reviewStatus) return `${tag} reviewStatus ${c.reviewStatus} (expected ${exp.reviewStatus})`;
    if (JSON.stringify(c.dataGaps) !== JSON.stringify(exp.dataGaps)) return `${tag} dataGaps ${JSON.stringify(c.dataGaps)} (expected ${JSON.stringify(exp.dataGaps)})`;
    if (Math.abs(c.totalWeightKg - exp.totalWeightKg) > TOLERANCE) return `${tag} totalWeightKg ${c.totalWeightKg} (expected ${exp.totalWeightKg})`;
    if (Math.abs(c.totalHeatW - exp.totalHeatW) > TOLERANCE) return `${tag} totalHeatW ${c.totalHeatW} (expected ${exp.totalHeatW})`;
  }
  return null;
}

let raANote = "";
async function legA(): Promise<string | null> {
  const exp = expected(6, ID.module48);
  const r = await post(RA_A_BODY);
  const res = okResult(r);
  if (res.candidates.length < 1) return `0 candidates (stats ${JSON.stringify(res.stats)})`;
  const want = { moduleCount: exp.moduleCount, subrackCount: exp.subrackCount, rectifierKwInstalled: exp.rectifierKwInstalled };
  if (JSON.stringify(res.demandResolved) !== JSON.stringify(want)) {
    return `demandResolved ${JSON.stringify(res.demandResolved)} (expected ${JSON.stringify(want)})`;
  }
  const problem = candidateProblem(res, exp);
  if (problem) return problem;
  const limit = r.headers.get("x-anon-quota-limit");
  if (limit !== QUOTA_LIMIT) return `X-Anon-Quota-Limit ${String(limit)} (expected ${QUOTA_LIMIT})`;
  raANote = `${res.candidates.length} candidates; modules ${exp.moduleCount}, shelves ${exp.subrackCount}, ` +
    `${exp.rectifierKwInstalled} kW installed, usedRu ${exp.usedRu}, ${exp.totalWeightKg} kg, ${exp.totalHeatW} W, ` +
    `gaps ${exp.dataGaps.map((g) => `${g.componentId}.${g.field}`).join(" ") || "none"}`;
  return null;
}

async function legB(): Promise<string | null> {
  row(ID.module48);
  const first = okResult(await post(RA_A_BODY));
  const second = okResult(await post(RA_A_BODY));
  return JSON.stringify(first) === JSON.stringify(second) ? null : "result differs between two identical requests";
}

/** RA-582c / RA-582d: an all-pruned request is a 200 with every layout pruned by `reason`. */
async function allPruned(kw: number, moduleId: string, reason: "ru_overflow" | "compat"): Promise<string | null> {
  row(moduleId);
  const res = okResult(await post(derivedBody(kw, moduleId)));
  const { evaluated, feasible, pruned } = res.stats;
  if (res.candidates.length !== 0) return `${res.candidates.length} candidates (expected 0)`;
  if (feasible !== 0) return `stats.feasible ${feasible} (expected 0)`;
  if (evaluated < 1 || pruned[reason] !== evaluated) return `stats.pruned ${JSON.stringify(pruned)}, evaluated ${evaluated} (expected ${reason} === evaluated)`;
  return null;
}

let raCNote = "";
async function legC(): Promise<string | null> {
  const exp = expected(150, ID.module48);
  const usable = EQUIPMENT_RACK_PROFILES.find((p) => p.id === PROFILE_ID)?.usableRu ?? 0;
  if (exp.usedRu <= usable) return `premise: computed usedRu ${exp.usedRu} fits ${usable} RU (rows changed?)`;
  raCNote = `${exp.moduleCount} modules → ${exp.subrackCount} shelves → ${exp.usedRu} RU > ${usable}`;
  return allPruned(150, ID.module48, "ru_overflow");
}

async function validationLeg(payload: unknown, check: (b: Envelope) => string | null): Promise<string | null> {
  const r = await post(payload);
  if (r.status !== 400) return `status ${r.status} (expected 400)`;
  if (!r.body || r.body.success !== false) return "success !== false or non-JSON body";
  if (r.body.error?.type !== "validation_error") return `error.type ${String(r.body.error?.type)}`;
  return check(r.body);
}

function anonIdFrom(setCookie: string | null): string | null {
  const match = setCookie ? new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(setCookie) : null;
  return match && UUID_RE.test(match[1]) ? match[1] : null;
}

async function legG(): Promise<string | null> {
  row(ID.module48);
  const first = await post(RA_A_BODY);
  okResult(first);
  const anonId = anonIdFrom(first.headers.get("set-cookie"));
  if (!anonId) return `call 1: no ${ANON_COOKIE_NAME}=<uuid> in Set-Cookie`;
  if (first.headers.get("x-anon-quota-limit") !== QUOTA_LIMIT) return `call 1: X-Anon-Quota-Limit ${String(first.headers.get("x-anon-quota-limit"))}`;
  const remaining = [first.headers.get("x-anon-quota-remaining")];
  for (const call of [2, 3]) {
    const r = await post(RA_A_BODY, `${ANON_COOKIE_NAME}=${anonId}`);
    if (r.status !== 200) return `call ${call}: status ${r.status} (expected 200)`;
    remaining.push(r.headers.get("x-anon-quota-remaining"));
  }
  if (remaining.join(",") !== "2,1,0") return `X-Anon-Quota-Remaining ${remaining.join(",")} (expected 2,1,0)`;
  const fourth = await post(RA_A_BODY, `${ANON_COOKIE_NAME}=${anonId}`);
  if (fourth.status !== 429) return `call 4: status ${fourth.status} (expected 429)`;
  if (fourth.body?.success !== false || fourth.body.error?.type !== "rate_limit_exceeded") {
    return `call 4: error.type ${String(fourth.body?.error?.type)}`;
  }
  return null;
}

async function legH(): Promise<string | null> {
  row(ID.module48);
  const r = await post(RA_A_BODY, `${SESSION_CONFIG.COOKIE_NAME}=${EXPERT_REQ.userSessionId}`);
  okResult(r);
  if (r.headers.get("x-anon-quota-limit") !== null) return "X-Anon-Quota-Limit present on a session call";
  if ((r.headers.get("set-cookie") ?? "").includes(`${ANON_COOKIE_NAME}=`)) return `${ANON_COOKIE_NAME} Set-Cookie on a session call`;
  return null;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-582 RU-slotting route probe against ${BASE_URL}`);
  await loadRows().catch((e: unknown) => {
    setupProblem = `setup: ${e instanceof Error ? e.message : String(e)}`;
  });
  if (setupProblem) console.log(`[§8.A] ${setupProblem}`);
  await leg("RA-582a", legA, () => raANote);
  await leg("RA-582b", legB);
  await leg("RA-582c", legC, () => raCNote);
  await leg("RA-582d", () => allPruned(2, ID.module24, "compat"));
  const missingId = "ra-582-no-such-component";
  await leg("RA-582e", () => validationLeg({ demand: { explicit: [{ componentId: missingId, quantity: 1 }] } }, (b) => {
    const d = b.error?.details;
    if (d?.code !== "unknown_component") return `details.code ${String(d?.code)}`;
    return Array.isArray(d.componentIds) && d.componentIds.includes(missingId) ? null : `details.componentIds ${JSON.stringify(d.componentIds)}`;
  }));
  await leg("RA-582f", () => validationLeg({ demand: { explicit: [{ componentId: "x", quantity: 0 }] } },
    (b) => (typeof b.error?.message === "string" ? null : "error.message missing")));
  await leg("RA-582g", legG);
  await leg("RA-582h", legH);
  console.log(`[§8.A] EBATT-582: ${failures} failure(s)`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error(`[§8.A] EBATT-582 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
