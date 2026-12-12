/**
 * EBATT-917 §8.A Runtime Acceptance — the header rewrite is comment-only, so the
 * anonymous IEEE 485 and hybrid arithmetic on a real Workers preview is
 * byte-identical to the committed pre-change pins.
 *
 * WHAT THESE LEGS PROVE. RA-4920a posts one fixed IEEE 485 body with no cookie
 * twice; both results are 200 and their `result` payloads are byte-identical,
 * and the five characterization pins hold (120 / 5.8 / 24 / 1.25 / 83.333…).
 * RA-4920b posts the committed G1 hybrid body twice; both complete, both summaries
 * are byte-identical, and the summary matches the committed G1 golden at the
 * file's own 1e-6 relative tolerance. RA-4920c (local, no HTTP) proves the two
 * comparators reject a perturbed golden and a perturbed IEEE capacity, so a/b
 * cannot pass vacuously.
 *
 * WHY IT IS NOT VACUOUS. The IEEE pins are the values characterized on `main`
 * (src/__tests__/calculations/ieee485-characterization.test.ts); the hybrid
 * summary is the committed golden generated on `main`. A comment edit that moved
 * any arithmetic line would shift one of them.
 *
 * WRITES. Seeds the 'anonymous' users row (INSERT OR IGNORE, idempotent), then
 * writes 2 `hybrid_simulations` rows + 2 R2 objects in the ephemeral local D1/R2
 * and deletes exactly the two rows it created in a `finally`. It never deletes the
 * shared users row. A non-local BASE_URL is refused before any SQL or HTTP, so it
 * cannot write to production.
 *
 * Every leg prints `PASS  RA-4920<x>` / `FAIL  RA-4920<x>` with exactly two
 * spaces, because `scripts/ra-floor-guard.sh` counts them with
 * `grep -cE 'PASS  RA-'`.
 *
 * Usage:
 *   BASE_URL=http://localhost:8788 npm run verify -- header-truth
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/;
const POST_TIMEOUT_MS = 60_000;
const FIXTURES = join(process.cwd(), "src/__tests__/hybrid-calculator/fixtures");
const MONTHS = 12;
/** IEEE 485 characterization pin: 83.333… Ah uncorrected. */
const PIN_UNCORRECTED = 83.33333333333333;
const PIN_MATCH = 1e-9;

/** EBATT-407's pinned case, verbatim: 500 W / 8 h / 48 V VRLA. `power` is kW. */
const IEEE485_BODY = {
  loads: [{
    id: 1, type: "dc", power: 0.5, current: 10.416667,
    startTime: 0, endTime: 480, duration: 480,
    powerFactor: 1, inverterEfficiency: 1, description: "EBATT-917 baseline",
  }],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

interface GoldenCase {
  minSocPct?: number;
  lossOfLoadHours: number;
  monthlyUnmetKwh: number[];
  monthlyDemandKwh: number[];
  totalEnergyDemand: number;
  energyUnsupplied: number;
}

interface GoldenFile {
  relativeTolerance: number;
  cases: Record<string, GoldenCase>;
}

interface ProbeResult {
  status: number;
  text: string;
  json: Record<string, unknown> | undefined;
}

const probe = createProbe("EBATT-917 §8.A header truth");

/** Refuse a non-local origin before any SQL or HTTP, so a preview run cannot touch production. */
function isLocalOrigin(base: string): boolean {
  try {
    return LOCAL_ORIGIN.test(new URL(base).origin);
  } catch {
    return false;
  }
}

/** First 300 chars of a body — enough to see an error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The arithmetic payload: IEEE 485's whole `result`; the hybrid simulator's `result.summary`. */
function ieeePayload(json: unknown): string {
  return JSON.stringify((json as { result?: unknown }).result ?? null);
}
function hybridSummary(json: unknown): string {
  return JSON.stringify((json as { result?: { summary?: unknown } }).result?.summary ?? null);
}

/** Seed the anonymous POST's FK target; the row is shared and idempotent. */
function seedAnonymousUser(): void {
  runSqlite(`
INSERT OR IGNORE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit("anonymous")}, ${sqlLit("anonymous@ebatt.ai")}, 1, ${sqlLit("ebatt.ai")}, ${sqlLit("business")},
   ${sqlLit("Anonymous")}, NULL, ${sqlLit("active")}, ${sqlLit("ebatt")}, ${sqlLit("user")});`);
}

async function post(path: string, body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    { label, retries: 0, timeoutMs: POST_TIMEOUT_MS },
  );
  let json: Record<string, unknown> | undefined;
  try {
    json = asRecord(JSON.parse(res.text));
  } catch {
    // Not JSON — a Worker crash page. `json` stays undefined and the leg fails with the body slice.
  }
  return { status: res.status, text: res.text, json };
}

/** Spec §4.5 comparator: the six arithmetic keys, at the golden file's tolerance. */
function diffAgainstGolden(
  summary: Record<string, unknown>,
  golden: GoldenCase,
  relTol: number,
): string[] {
  const near = (actual: number, expected: number): boolean =>
    Math.abs(actual - expected) <= relTol * Math.max(1, Math.abs(expected));
  const out: string[] = [];
  if (summary.lossOfLoadHours !== golden.lossOfLoadHours) out.push("lossOfLoadHours");
  if (golden.minSocPct !== undefined
    && !(typeof summary.minSocPct === "number" && near(summary.minSocPct, golden.minSocPct))) {
    out.push("minSocPct");
  }
  for (const key of ["monthlyUnmetKwh", "monthlyDemandKwh"] as const) {
    const arr = summary[key];
    if (!Array.isArray(arr) || arr.length !== MONTHS
      || arr.some((v, m) => typeof v !== "number" || !near(v, golden[key][m]))) out.push(key);
  }
  for (const key of ["totalEnergyDemand", "energyUnsupplied"] as const) {
    const v = summary[key];
    if (typeof v !== "number" || !near(v, golden[key])) out.push(key);
  }
  return out;
}

/** The five IEEE 485 characterization pins, or '' when they all match. */
function ieeePinProblem(result: Record<string, unknown>): string {
  if (result.requiredCellCapacity !== 120) return `requiredCellCapacity=${String(result.requiredCellCapacity)} (need 120)`;
  if (result.energyCapacity !== 5.8) return `energyCapacity=${String(result.energyCapacity)} (need 5.8)`;
  if (result.cellsInSeries !== 24) return `cellsInSeries=${String(result.cellsInSeries)} (need 24)`;
  if (result.agingFactor !== 1.25) return `agingFactor=${String(result.agingFactor)} (need 1.25)`;
  const size = result.uncorrectedCellSize;
  if (typeof size !== "number" || Math.abs(size - PIN_UNCORRECTED) > PIN_MATCH) {
    return `uncorrectedCellSize=${String(size)} (need ${PIN_UNCORRECTED} ± ${PIN_MATCH})`;
  }
  return "";
}

function loadFixtures(): { caseBody: Record<string, unknown>; golden: GoldenCase; relTol: number } {
  try {
    const cases = JSON.parse(readFileSync(join(FIXTURES, "hybrid-verify-cases.json"), "utf8")) as
      Record<string, Record<string, unknown>>;
    const goldens = JSON.parse(readFileSync(join(FIXTURES, "hybrid-verify-goldens.json"), "utf8")) as GoldenFile;
    const caseBody = cases.G1;
    const golden = goldens.cases?.G1;
    if (!asRecord(caseBody) || !golden) throw new Error("G1 missing from a fixture file");
    if (golden.monthlyUnmetKwh?.length !== MONTHS || golden.monthlyDemandKwh?.length !== MONTHS) {
      throw new Error(`G1 golden monthly arrays are not length ${MONTHS}`);
    }
    return { caseBody, golden, relTol: goldens.relativeTolerance };
  } catch (err: unknown) {
    probe.fail("4920-env", `could not load the G1 fixtures: ${errorText(err)}`);
    probe.finish();
    throw err; // unreachable: finish() exits
  }
}

/** Delete exactly the hybrid_simulations rows this probe created; never the shared users row. */
function deleteCreatedRows(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const list = ids.map((id) => sqlLit(id)).join(", ");
  try {
    runSqlite(`DELETE FROM hybrid_simulations WHERE id IN (${list});`);
  } catch (err: unknown) {
    probe.fail("4920-cleanup", `could not delete the created rows: ${errorText(err)}`);
  }
}

async function main(): Promise<void> {
  if (!isLocalOrigin(BASE_URL)) {
    probe.fail(
      "4920-env",
      `refusing non-local BASE_URL ${BASE_URL} — this probe writes local D1/R2 and must run against ` +
        `http://localhost:<port> or http://127.0.0.1:<port>`,
    );
    probe.finish();
    return;
  }

  const { caseBody, golden, relTol } = loadFixtures();
  const createdIds: string[] = [];

  try {
    await probe.leg("4920a", async () => {
      const a = await post("/api/v1/calculate/ieee485", IEEE485_BODY, "RA-4920a IEEE a");
      const b = await post("/api/v1/calculate/ieee485", IEEE485_BODY, "RA-4920a IEEE b");
      if (a.status !== 200 || b.status !== 200) {
        return `status a=${a.status} b=${b.status} body=${slice(a.text)}`;
      }
      if (ieeePayload(a.json) !== ieeePayload(b.json)) return "IEEE 485 result payloads differ between the two runs";
      const result = asRecord(a.json?.result);
      if (!result) return `no result object: body=${slice(a.text)}`;
      const problem = ieeePinProblem(result);
      return problem === "" ? null : problem;
    });

    await probe.leg("4920b", async () => {
      seedAnonymousUser();
      const a = await post("/api/v1/hybrid/simulations", caseBody, "RA-4920b hybrid a");
      const b = await post("/api/v1/hybrid/simulations", caseBody, "RA-4920b hybrid b");
      for (const res of [a, b]) {
        const id = asRecord(res.json?.result)?.id;
        if (typeof id === "string") createdIds.push(id);
      }
      const resultA = asRecord(a.json?.result);
      const resultB = asRecord(b.json?.result);
      if (a.status !== 200 || b.status !== 200) {
        return `status a=${a.status} b=${b.status} body=${slice(a.text)}`;
      }
      if (resultA?.status !== "completed" || resultB?.status !== "completed") {
        return `status field a=${String(resultA?.status)} b=${String(resultB?.status)}`;
      }
      if (hybridSummary(a.json) !== hybridSummary(b.json)) return "hybrid summaries differ between the two runs";
      const summary = asRecord(resultA?.summary);
      if (!summary) return `no summary object: body=${slice(a.text)}`;
      const diff = diffAgainstGolden(summary, golden, relTol);
      return diff.length === 0 ? null : `golden diff=[${diff.join(",")}]`;
    });

    const goldenCase = golden;
    const perturbedGolden: GoldenCase = {
      ...goldenCase,
      lossOfLoadHours: goldenCase.lossOfLoadHours + 1,
    };
    const rejectsGolden = diffAgainstGolden({ ...goldenCase }, perturbedGolden, relTol).length > 0;
    const ieeeAccept = ieeePinProblem({
      requiredCellCapacity: 120, energyCapacity: 5.8, cellsInSeries: 24, agingFactor: 1.25,
      uncorrectedCellSize: PIN_UNCORRECTED,
    }) === "";
    const rejects121 = ieeePinProblem({
      requiredCellCapacity: 121, energyCapacity: 5.8, cellsInSeries: 24, agingFactor: 1.25,
      uncorrectedCellSize: PIN_UNCORRECTED,
    }) !== "";
    probe.check(
      "4920c",
      rejectsGolden && ieeeAccept && rejects121,
      `rejects perturbed golden=${rejectsGolden} accepts IEEE 120=${ieeeAccept} rejects IEEE 121=${rejects121}`,
    );
  } finally {
    deleteCreatedRows(createdIds);
    probe.finish();
  }
}

main().catch((err: unknown) => {
  probe.fail("4920-run", errorText(err));
  probe.finish();
});
