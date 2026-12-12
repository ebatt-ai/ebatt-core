/**
 * EBATT-725 §8.A Runtime Acceptance — rating basis on dc_systems (OD-39).
 * Browser-free, against a Workers preview whose local D1 is migrated through 0105 and seeded:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- dc-rating-basis-columns
 *
 * Legs RA-725a–e: a publisher row without the three basis fields is refused naming them and
 * accepted with them (a); the recommend payload carries ratingBasis for a fixture that states it
 * and null for one that does not (b) and for seeded rows (c); dc_systems is in the reviewer queue
 * (e); the reviewer action verifies a fixture, and a basis edit lapses row and product with a
 * higher row_version (d). The SQL fixture, seed, cleanup and leg bodies live in
 * scripts/lib/ebatt-725-rating-basis-legs.ts; this file owns the bounded HTTP layer (A7/FB-5).
 *
 * Local-only: a non-local BASE_URL is one FAIL before any seed, because the probe writes the local
 * D1 file directly. The probe seeds its own operator user, publisher organisation with a C1 grant,
 * users and sessions plus two dc_systems rows; everything but the append-only catalogue_reviews
 * rows is deleted in `finally`. `--seed-only` seeds, reads the fixture rows back, cleans up and
 * exits without contacting the preview.
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  createRatingBasisFixture,
  FIXTURE_VOLTAGE,
  type Json,
  type ProbeClient,
  type Requirement,
  type Resp,
} from "./lib/ebatt-725-rating-basis-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
const OPERATOR_SESSION = `725s-${RUN}-op`;

/** Bounded same-origin requests plus the response accessors the leg bodies read (FB-5). */
function createClient(baseUrl: string, timeoutMs: number, session: string): ProbeClient {
  async function request(
    path: string,
    init: { method?: string; body?: string; contentType?: string; cookie?: string | null } = {},
  ): Promise<Resp> {
    const headers: Record<string, string> = {};
    if (init.contentType) headers["content-type"] = init.contentType;
    const cookie = init.cookie === undefined ? session : init.cookie;
    if (cookie !== null) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${cookie}`;
    const method = init.method ?? "GET";
    const response = await probeFetch(`${baseUrl}${path}`, { method, body: init.body, headers }, {
      timeoutMs, label: `EBATT-725 ${method} ${path}`,
    });
    let json: Json | null = null;
    try { json = JSON.parse(response.text) as Json; } catch { json = null; }
    return { status: response.status, raw: response.text, json };
  }
  const clip = (value: unknown): string => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text === undefined ? "undefined" : text.length > 300 ? `${text.slice(0, 300)}…` : text;
  };
  const asObject = (value: unknown): Json | null =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
  const errorOf = (response: Resp): Json => (response.json?.error ?? {}) as Json;
  const errorMessage = (response: Resp): string => {
    const message = errorOf(response).message;
    return typeof message === "string" ? message : "";
  };
  const idOf = (entry: Json | null): number | null => {
    const id = asObject(entry?.system)?.id;
    return typeof id === "number" ? id : null;
  };
  return { request, clip, asObject, resultOf, errorOf, errorMessage, idOf };
}

const client = createClient(BASE_URL, TIMEOUT_MS, OPERATOR_SESSION);
const probe = createProbe("EBATT-725");
const fixture = createRatingBasisFixture({
  run: RUN,
  operator: { id: `op-725-${RUN}`, email: `ra725-${RUN}-op@example.test`, session: OPERATOR_SESSION },
  publisher: {
    userId: `pb-725-${RUN}`, email: `ra725-${RUN}-pb@example.test`,
    session: `725s-${RUN}-pb`, orgId: `org_725p_${RUN}`,
  },
  quietOrgId: `org_725q-${RUN}`,
}, client);
let seeded = false;

/** The recommend body of the route test, at `voltage` (one continuous 1000 W load). */
function recommendBody(voltage: number): string {
  return JSON.stringify({
    calculation: {
      nominalBatteryVoltage: voltage, futureGrowthContingencyPercent: 10, designMarginPercent: 10,
      batteryTemperatureDegreesC: 25, depthOfDischargePercent: 85, rechargeRatePercent: 10,
      loads: [{ isContinuous: true, powerWatts: 1000, durationMinutes: 60 }, { isContinuous: false, powerWatts: 500, durationMinutes: 10 }],
    },
    landedCostCurrency: "USD",
  });
}

/** The baseline at FIXTURE_VOLTAGE as the operator sees it: no candidate, and the route's requirement. */
async function baselineRequirement(): Promise<Requirement> {
  const response = await client.request("/api/v1/dc-systems/recommend", {
    method: "POST", contentType: "application/json", body: recommendBody(FIXTURE_VOLTAGE),
  });
  const result = client.resultOf(response);
  const candidateCount = client.asObject(result.recommendation)?.candidateCount;
  const requirement = client.asObject(result.requirement);
  if (response.status !== 200 || candidateCount !== 0 ||
    typeof requirement?.optimumBatteryCapacityAh !== "number" ||
    typeof requirement?.optimumChargerContinuousRatingA !== "number") {
    throw new Error(`baseline recommend at ${FIXTURE_VOLTAGE} V answered ${response.status}, candidateCount=${String(candidateCount)}`);
  }
  return {
    optimumBatteryCapacityAh: requirement.optimumBatteryCapacityAh,
    optimumChargerContinuousRatingA: requirement.optimumChargerContinuousRatingA,
  };
}

/** S40: seed, read the fixture rows and their products back, clean up; records no leg. */
function seedOnly(): number {
  try {
    fixture.assertMigration();
    fixture.seed();
    fixture.seedFixtureRows({ optimumBatteryCapacityAh: 100, optimumChargerContinuousRatingA: 20 });
    const read = fixture.readBack();
    if (read.rows !== 2 || read.basis !== 1 || read.products !== 2 || read.sessions !== 2) {
      console.error(`seed-only failed: read back rows=${read.rows} basis=${read.basis} products=${read.products} sessions=${read.sessions}`);
      return 1;
    }
    console.log(`seed-only: fixture read back (rows=${read.rows} basis=${read.basis} products=${read.products} sessions=${read.sessions})`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    fixture.cleanup();
  }
}

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("725-setup", `refusing non-local target ${host}: this probe seeds the local D1`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS, label: "EBATT-725 preview liveness",
    });
    fixture.assertMigration();
    fixture.cleanup();
    fixture.seed();
    seeded = true;
    const occupied = fixture.countAtVoltage();
    if (occupied !== 0) throw new Error(`${occupied} row(s) already live at ${FIXTURE_VOLTAGE} V; pick another voltage`);
    const requirement = await baselineRequirement();
    fixture.seedFixtureRows(requirement);
    const baseline = fixture.baselineCounts();
    await probe.leg("725a", fixture.legs.a);
    await probe.leg("725b", () => fixture.legs.b(requirement, recommendBody(FIXTURE_VOLTAGE)));
    await probe.leg("725c", () => fixture.legs.c(baseline, recommendBody(48)));
    await probe.leg("725e", fixture.legs.e);
    await probe.leg("725d", fixture.legs.d);
  } catch (error) {
    probe.fail("725-setup", errorText(error));
  } finally {
    if (seeded) fixture.cleanup();
  }
  console.log(`EBATT-725 left ${fixture.leftBehind()} probe dc_systems row(s).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-725 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
