/**
 * EBATT-640 (mt-bf item BF-3) §8.A Runtime Acceptance — hybrid cost-analysis and
 * optimize are owner-scoped, proven on a REAL Workers preview.
 *
 * WHAT THESE LEGS PROVE. RA-640a/d/h are the no-over-block legs: the owner can
 * still cost-analyse and optimize their own simulation, and the signed-out
 * results page still cost-analyses an 'anonymous' run. RA-640b/c/e/f/g are the
 * closure legs: a non-owner or signed-out caller gets a uniform 404 (or, for
 * optimize, a 401) and the denial is indistinguishable from an absent id. On
 * the unfixed baseline b, c, e, f and g return 200, so no leg can pass
 * vacuously.
 *
 * FIXTURE. `E2E_SESSION_COOKIE` (owner) and `E2E_NONOWNER_SESSION` (a
 * same-tenant non-owner) come from the shared seed leg
 * `.github/ra-legs/0300-seed-shared-runtime-acceptance-identity-export-env-ebatt-340.sh`.
 * A missing variable is a FAIL, never a skip: an absent fixture means the CI
 * wiring broke, not that there is nothing to assert. The `'anonymous'` users
 * row that S2's FK needs is seeded by this probe into the local D1
 * (`seedAnonymousUser`), so it works from migrations+seed alone.
 *
 * WRITES. Two `hybrid_simulations` rows, two R2 objects (one owner, one
 * anonymous) and one `'anonymous'` users row in the job's ephemeral local
 * D1/R2. The anonymous POST counts against the in-memory 10/hour bucket. NEVER
 * run against production.
 *
 * Read the leg table in SPEC §8.A. Exit 0 = every leg passed; exit 1 = at least
 * one failed. Every leg prints `PASS  RA-640<x>` / `FAIL  RA-640<x>` with
 * exactly two spaces after PASS/FAIL, because `scripts/ra-floor-guard.sh`
 * counts them with `grep -cE 'PASS  RA-'`.
 *
 * Usage:
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identity fixture
 *   BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *     E2E_NONOWNER_SESSION=<token> \
 *     npx tsx scripts/verify-mt-bf3-hybrid-ownership.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const OWNER_SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER_SESSION = process.env.E2E_NONOWNER_SESSION ?? "";

/** One never-created id, reused by RA-640b and RA-640g. */
const NEVER_CREATED_ID = crypto.randomUUID();

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see a D1 error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * The signed-out POST stores its row under `user_id = 'anonymous'`
 * (`src/app/api/v1/hybrid/simulations/route.ts:81-82`), and
 * `hybrid_simulations.user_id` carries a FOREIGN KEY to `users(id)`
 * (`migrations/0024_hybrid-simulations.sql:18`). No migration or seed creates
 * that principals row, so local workerd rejects S2 with
 * "FOREIGN KEY constraint failed". Seeding it here keeps the probe runnable
 * from migrations+seed alone (CI starts from exactly that). Idempotent, so a
 * local D1 that already has the row (or a re-run) is unharmed.
 */
function seedAnonymousUser(): void {
  try {
    runSqlite(`
INSERT OR IGNORE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('anonymous', 'anonymous@ebatt.ai', 1, 'ebatt.ai', 'business',
   'Anonymous', NULL, 'active', 'ebatt', 'user');`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `FAIL  RA-640-seed — could not seed the 'anonymous' users row in the local D1: ${message}`,
    );
    process.exit(1);
  }
}

interface ProbeResult {
  status: number;
  text: string;
  json: Record<string, unknown> | undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Structural equality over JSON-shaped values (order-insensitive for objects). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (typeof a !== "object") return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).sort();
  const bk = Object.keys(bo).sort();
  if (!deepEqual(ak, bk)) return false;
  return ak.every((k) => deepEqual(ao[k], bo[k]));
}

/** A body with the per-response `metadata.requestId` removed, for equality legs. */
function withoutRequestId(json: Record<string, unknown> | undefined): unknown {
  const copy = JSON.parse(JSON.stringify(json ?? null)) as unknown;
  const record = asRecord(copy);
  const metadata = asRecord(record?.metadata);
  if (metadata) delete metadata.requestId;
  return copy;
}

async function request(
  path: string,
  init: {
    method?: string;
    cookie?: string | null;
    body?: unknown;
    timeoutMs?: number;
  },
  label: string,
): Promise<ProbeResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.cookie) {
    headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${init.cookie}`;
  }
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: init.method ?? "GET",
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    },
    { label, retries: 0, timeoutMs: init.timeoutMs },
  );
  let json: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(res.text);
    if (parsed !== null && typeof parsed === "object") {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON — a Worker crash page or an HTML error. `json` stays undefined
    // and the leg's assertion fails with the body slice in its detail.
  }
  return { status: res.status, text: res.text, json };
}

const COST_ANALYSIS_PATH = (simulationId: string): string =>
  `/api/v1/hybrid/cost-analysis?simulationId=${encodeURIComponent(simulationId)}&regionId=global`;

const OPTIMIZE_PATH = "/api/v1/hybrid/optimize";

/**
 * A literal PV-Battery input (topology 3) that satisfies `createSimulationSchema`
 * (`src/lib/hybrid-calculator/schemas.ts:8-55`). The load/PV values come from
 * the optimizer pipeline fixture
 * (`src/__tests__/hybrid-calculator/optimizer/pipeline.test.ts:74-110`), with
 * `system` flattened into the top-level `topology`/`controlMode`/`latitude`
 * the POST schema expects — but NOT its battery currents/times.
 *
 * That fixture is safe only because that test mocks `runSimulation`
 * (`pipeline.test.ts:19-22`), so its battery data never reaches the KiBaM
 * estimator. Here it does: `initBatteryState` multiplies each current by
 * `nBatt` (`src/lib/hybrid-calculator/engine/sim-helpers.ts:104-110`), so the
 * fixture's `[10,20,40]` × 4 at `[20,10,5]` gives qSol = [800,800,800] — a
 * degenerate fit that throws "Battery constant estimation failed:
 * error=1385.64". These currents/times give qSol ≈ [411.5,494.0,557.3] and a
 * converged fit (unsuppliedPercent ≈ 84.54), verified by calling
 * `runSimulation` directly. Do not copy the pipeline fixture's battery block
 * into a probe that runs the real engine.
 */
const SIMULATION_BODY = {
  topology: 3,
  controlMode: 1,
  latitude: -26.2,
  seed: 42,
  load: {
    summerLoad: Array(24).fill(5),
    winterLoad: Array(24).fill(4),
    summerSigma: 0.5,
    winterSigma: 0.4,
    hemisphere: "south",
  },
  pv: {
    pStc: 5000,
    pInv: 5000,
    kE: 0.9,
    kM: 0.95,
    gamma: -0.004,
    effPv: 0.85,
    pvCoupling: "AC",
    tilt: 25,
    azimuth: 0,
    albedo: 0.2,
    monthlyKtm: Array(12).fill(0.5),
    ambientTemp: [25, 25, 25, 25, 20, 18, 17, 18, 20, 22, 24, 25],
  },
  battery: {
    nBatt: 4,
    vDc: 48,
    currents: [20.573844, 12.351031, 6.966682],
    times: [5, 10, 20],
    socMin: 0.3,
    socCyc: 0.8,
    soc0: 0.5,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
  },
};

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-640 runtime acceptance against ${BASE_URL}`);

  const missing = [
    OWNER_SESSION ? "" : "E2E_SESSION_COOKIE",
    NONOWNER_SESSION ? "" : "E2E_NONOWNER_SESSION",
  ].filter(Boolean);

  if (missing.length > 0) {
    console.error(
      `FAIL  RA-640-env — ${missing.join(", ")} unset. Run ` +
        "scripts/seed-runtime-acceptance-e2e.ts and export what it prints. " +
        "This probe never skips (SPEC §8.A).",
    );
    process.exit(1);
  }

  // ── Seeding over HTTP, positive controls first ──────────────────────────

  const ownerSeed = await request(
    "/api/v1/hybrid/simulations",
    { method: "POST", cookie: OWNER_SESSION, body: SIMULATION_BODY, timeoutMs: 60_000 },
    "§8.A EBATT-640 S1 owner simulation",
  );
  const ownerResult = asRecord(ownerSeed.json?.result);
  const idA = typeof ownerResult?.id === "string" ? ownerResult.id : "";
  if (
    ownerSeed.status !== 200 ||
    !idA ||
    ownerResult?.status !== "completed"
  ) {
    console.error(
      `FAIL  RA-640-seed — owner simulation POST returned ${ownerSeed.status}, ` +
        `status=${String(ownerResult?.status)} — ${slice(ownerSeed.text)}`,
    );
    process.exit(1);
  }

  // S2 stores its row under 'anonymous', so that users row must exist first:
  // the FK from hybrid_simulations.user_id is enforced by local workerd.
  seedAnonymousUser();

  const anonSeed = await request(
    "/api/v1/hybrid/simulations",
    { method: "POST", cookie: null, body: SIMULATION_BODY, timeoutMs: 60_000 },
    "§8.A EBATT-640 S2 anonymous simulation",
  );
  const anonResult = asRecord(anonSeed.json?.result);
  const idB = typeof anonResult?.id === "string" ? anonResult.id : "";
  if (anonSeed.status !== 200 || !idB || anonResult?.status !== "completed") {
    console.error(
      `FAIL  RA-640-seed — anonymous simulation POST returned ${anonSeed.status}, ` +
        `status=${String(anonResult?.status)} — ${slice(anonSeed.text)}`,
    );
    process.exit(1);
  }

  // S3 — the positive control that A truly belongs to the owner. Without it,
  // RA-640b/e/g could pass because A belongs to nobody the non-owner can name.
  const ownerList = await request(
    "/api/v1/hybrid/simulations",
    { cookie: OWNER_SESSION },
    "§8.A EBATT-640 S3 owner list",
  );
  const nonownerList = await request(
    "/api/v1/hybrid/simulations",
    { cookie: NONOWNER_SESSION },
    "§8.A EBATT-640 S3 non-owner list",
  );
  const idsOf = (result: ProbeResult): string[] => {
    const simulations = asRecord(result.json?.result)?.simulations;
    if (!Array.isArray(simulations)) return [];
    return simulations
      .map((row) => asRecord(row)?.id)
      .filter((id): id is string => typeof id === "string");
  };
  const ownerSeesA = idsOf(ownerList).includes(idA);
  const nonOwnerSeesA = idsOf(nonownerList).includes(idA);
  if (!ownerSeesA || nonOwnerSeesA) {
    console.error(
      `FAIL  RA-640-seed — positive control failed: owner lists A=${ownerSeesA} ` +
        `(status ${ownerList.status}), non-owner lists A=${nonOwnerSeesA} ` +
        `(status ${nonownerList.status}) — ${slice(nonownerList.text)}`,
    );
    process.exit(1);
  }

  // ── RA-640a–h ──────────────────────────────────────────────────────────

  const ownerCost = await request(
    COST_ANALYSIS_PATH(idA),
    { cookie: OWNER_SESSION },
    "§8.A EBATT-640 RA-640a owner cost-analysis",
  );
  const ownerCostResult = asRecord(ownerCost.json?.result);
  check(
    "RA-640a",
    ownerCost.status === 200 && ownerCostResult?.simulationId === idA,
    `got ${ownerCost.status}, result.simulationId=${String(ownerCostResult?.simulationId)} — ${slice(ownerCost.text)}`,
  );

  const nonOwnerCost = await request(
    COST_ANALYSIS_PATH(idA),
    { cookie: NONOWNER_SESSION },
    "§8.A EBATT-640 RA-640b non-owner cost-analysis",
  );
  const nonOwnerUnknownCost = await request(
    COST_ANALYSIS_PATH(NEVER_CREATED_ID),
    { cookie: NONOWNER_SESSION },
    "§8.A EBATT-640 RA-640b non-owner unknown id",
  );
  const nonOwnerCostError = asRecord(nonOwnerCost.json?.error);
  check(
    "RA-640b",
    nonOwnerCost.status === 404 &&
      nonOwnerCostError?.message === "Simulation not found" &&
      deepEqual(withoutRequestId(nonOwnerCost.json), withoutRequestId(nonOwnerUnknownCost.json)),
    `unowned=${nonOwnerCost.status} unknown=${nonOwnerUnknownCost.status}, ` +
      `message=${String(nonOwnerCostError?.message)}, bodies equal minus requestId: ` +
      `${deepEqual(withoutRequestId(nonOwnerCost.json), withoutRequestId(nonOwnerUnknownCost.json))} — ` +
      `${slice(nonOwnerCost.text)} vs ${slice(nonOwnerUnknownCost.text)}`,
  );

  const anonCostOnA = await request(
    COST_ANALYSIS_PATH(idA),
    { cookie: null },
    "§8.A EBATT-640 RA-640c signed-out cost-analysis on A",
  );
  const anonCostOnAError = asRecord(anonCostOnA.json?.error);
  check(
    "RA-640c",
    anonCostOnA.status === 404 && anonCostOnAError?.message === "Simulation not found",
    `got ${anonCostOnA.status}, message=${String(anonCostOnAError?.message)} — ${slice(anonCostOnA.text)}`,
  );

  const anonCostOnB = await request(
    COST_ANALYSIS_PATH(idB),
    { cookie: null },
    "§8.A EBATT-640 RA-640d signed-out cost-analysis on B",
  );
  const anonCostOnBResult = asRecord(anonCostOnB.json?.result);
  check(
    "RA-640d",
    anonCostOnB.status === 200 && anonCostOnBResult?.simulationId === idB,
    `got ${anonCostOnB.status}, result.simulationId=${String(anonCostOnBResult?.simulationId)} — ${slice(anonCostOnB.text)}`,
  );

  const nonOwnerCostPost = await request(
    "/api/v1/hybrid/cost-analysis",
    { method: "POST", cookie: NONOWNER_SESSION, body: { simulationId: idA } },
    "§8.A EBATT-640 RA-640e non-owner cost-analysis POST",
  );
  const nonOwnerCostPostError = asRecord(nonOwnerCostPost.json?.error);
  check(
    "RA-640e",
    nonOwnerCostPost.status === 404 && nonOwnerCostPostError?.message === "Simulation not found",
    `got ${nonOwnerCostPost.status}, message=${String(nonOwnerCostPostError?.message)} — ${slice(nonOwnerCostPost.text)}`,
  );

  const anonOptimize = await request(
    OPTIMIZE_PATH,
    { method: "POST", cookie: null, body: { simulationId: idB, preset: "economy" } },
    "§8.A EBATT-640 RA-640f signed-out optimize",
  );
  const anonOptimizeError = asRecord(anonOptimize.json?.error);
  check(
    "RA-640f",
    anonOptimize.status === 401 && anonOptimizeError?.type === "authentication_error",
    `got ${anonOptimize.status}, error.type=${String(anonOptimizeError?.type)} — ${slice(anonOptimize.text)}`,
  );

  const nonOwnerOptimize = await request(
    OPTIMIZE_PATH,
    {
      method: "POST",
      cookie: NONOWNER_SESSION,
      body: { simulationId: idA, preset: "economy" },
    },
    "§8.A EBATT-640 RA-640g non-owner optimize",
  );
  const nonOwnerUnknownOptimize = await request(
    OPTIMIZE_PATH,
    {
      method: "POST",
      cookie: NONOWNER_SESSION,
      body: { simulationId: NEVER_CREATED_ID, preset: "economy" },
    },
    "§8.A EBATT-640 RA-640g non-owner optimize unknown id",
  );
  const nonOwnerOptimizeError = asRecord(nonOwnerOptimize.json?.error);
  check(
    "RA-640g",
    nonOwnerOptimize.status === 404 &&
      nonOwnerOptimizeError?.message === "Simulation not found" &&
      deepEqual(withoutRequestId(nonOwnerOptimize.json), withoutRequestId(nonOwnerUnknownOptimize.json)),
    `unowned=${nonOwnerOptimize.status} unknown=${nonOwnerUnknownOptimize.status}, ` +
      `message=${String(nonOwnerOptimizeError?.message)}, bodies equal minus requestId: ` +
      `${deepEqual(withoutRequestId(nonOwnerOptimize.json), withoutRequestId(nonOwnerUnknownOptimize.json))} — ` +
      `${slice(nonOwnerOptimize.text)} vs ${slice(nonOwnerUnknownOptimize.text)}`,
  );

  // RA-640h — the positive control that optimize does not over-block. The
  // economy preset runs 60×12 NSGA-II evaluations plus sampling and validation,
  // so the 120 s ceiling from SPEC §8.A applies (FB-2 raises it to 240 s if the
  // preview is slow; the leg's own 5-minute budget covers that).
  const ownerOptimize = await request(
    OPTIMIZE_PATH,
    {
      method: "POST",
      cookie: OWNER_SESSION,
      body: { simulationId: idA, preset: "economy" },
      timeoutMs: 120_000,
    },
    "§8.A EBATT-640 RA-640h owner optimize",
  );
  const ownerOptimizeResult = asRecord(ownerOptimize.json?.result);
  check(
    "RA-640h",
    ownerOptimize.status === 200 &&
      ownerOptimizeResult?.simulationId === idA &&
      ownerOptimizeResult?.preset === "economy",
    `got ${ownerOptimize.status}, result.simulationId=${String(ownerOptimizeResult?.simulationId)}, ` +
      `result.preset=${String(ownerOptimizeResult?.preset)} — ${slice(ownerOptimize.text)}`,
  );

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-640 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
