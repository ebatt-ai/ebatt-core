/**
 * EBATT-299 §8.A runtime acceptance — floor loading, browser-free gate.
 *
 * End-to-end proof against a real Workers preview that both optimize
 * responses carry the floor-loading figure (real D1 → engine → response),
 * the spatial strict-null rule holds when no unit weight is sent, and the
 * contract paths (400 validation, anonymous-metered access) never degrade to
 * 500 (drawings-500/#304 class). Node fetch sends NO Origin header — immune to
 * the wrangler-route Host/Origin simulation that 403s in-browser session-auth
 * POSTs (No-Smoke/iwo-dbos-stack#46; the wrangler.jsonc `routes` binding makes
 * `wrangler dev` present Host/Origin as `http://ebatt.ai`, defeating the
 * `http://localhost:` escape hatch — `npm run preview:local` avoids it for
 * browser-driven runs; see verify-design-studio-runtime.ts header).
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   npm run preview &          # binds 8787 in this lineage (spec example says 8788)
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-floor-loading-runtime.ts
 *
 * EBATT-BUGFIX-600 updates case D2 to the post-EBATT-386 contract: the spatial
 * optimize route no longer 401s an anonymous caller. It serves them behind a
 * per-scope D1 quota, so a cookie-free POST answers 200 + `Set-Cookie:
 * ebatt_anon_sid` + `X-Anon-Quota-Limit: 3` / `X-Anon-Quota-Remaining: 2`. Only
 * the expected *status* moved — the anti-500 intent of the gate is unchanged.
 * Case F is added as the blast-radius guard D2 used to provide: a control route
 * that was NOT loosened must still reject anonymous callers (modelled on R9 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts).
 * NOTE: D2 is now a metered anonymous call — it writes one `anon_calc_quota`
 * row per run against whatever D1 the probed BASE_URL is bound to.
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints status + body slice).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const RACK_PATH = "/api/v1/racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §8.A latency budget, ms (loose — preview timing is noisy; engine unit budget 250 ms). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** §8.A assertion B/C spatial unit weight (kg) and match tolerance (kg/m²). */
const SPATIAL_UNIT_WEIGHT_KG = 680;
const FLOOR_LOADING_TOLERANCE_KG_M2 = 0.1;

/** §8.A assertion A rack consistency: J1 battery weight/count and the 1%
 *  lower-bound tolerance (frame steel makes the true figure strictly larger). */
const RACK_BATTERY_WEIGHT_KG = 25;
const RACK_BATTERY_COUNT = 110;
const RACK_LOWER_BOUND_FACTOR = 0.99;

/** The §8.A J1-shaped rack payload — battery 210 × 175 × 260 mm @ 25 kg, count 110. */
const RACK_J1_BODY = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
} as const;

/** The §8.A spatial payload WITHOUT unitWeightKg (assertion C's null rule);
 *  assertions B/D spread unitWeightKg on top. */
const SPATIAL_BASE_BODY = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.8, batteryDepth: 0.6, batteryHeight: 2.0,
  batteryCount: 6, systemVoltage: 110,
} as const;

interface RackCandidateProbe {
  floorLoadingKgM2?: unknown;
  rackCapacity?: unknown;
  footprint?: { rackWidthM?: unknown; rackDepthM?: unknown };
}

interface SpatialCandidateProbe {
  floorLoadingKgM2?: unknown;
  effectiveRackWidth?: unknown;
  effectiveRackDepth?: unknown;
}

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  limit: string | null;
  remaining: string | null;
}

/** Sprint 3's rounding, duplicated per the probe convention (no src/ imports). */
const round1 = (value: number): number => Math.round(value * 10) / 10;

async function post(path: string, payload: unknown, cookie?: string): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(payload),
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body,
    setCookie: res.headers.get("set-cookie"),
    limit: res.headers.get("x-anon-quota-limit"),
    remaining: res.headers.get("x-anon-quota-remaining"),
  };
}

/** Extract `ebatt_anon_sid=<uuid>` from a Set-Cookie header, or null.
 *  Copied from verify-ebatt-386-anon-optimize-runtime.ts per the probe
 *  convention (no shared module, no src/ imports). */
function anonIdFrom(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const match = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(setCookie);
  return match && UUID_RE.test(match[1]) ? match[1] : null;
}

function successOf(body: unknown): unknown {
  return (body as { success?: unknown })?.success;
}

function candidatesOf(body: unknown): unknown[] {
  const rows = (body as { result?: { candidates?: unknown } })?.result?.candidates;
  return Array.isArray(rows) ? rows : [];
}

const errorOf = (body: unknown): { type?: unknown; details?: { issues?: unknown } } =>
  (body as { error?: { type?: unknown; details?: { issues?: unknown } } })?.error ?? {};

const responseTimeOf = (r: ProbeResponse): unknown =>
  (r.body as { metadata?: { responseTimeMs?: unknown } })?.metadata?.responseTimeMs;

const is2xx = (r: ProbeResponse): boolean => r.status >= 200 && r.status < 300;

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

const slice = (r: ProbeResponse): string =>
  `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-299 floor-loading runtime acceptance against ${BASE_URL}`);

  // A: rack J1 body → 2xx, ≥2 candidates, every floorLoadingKgM2 > 0, internally
  // consistent: loading × footprint ≥ min(rackCapacity, 110) × 25 kg × 0.99.
  const rack = await post(RACK_PATH, RACK_J1_BODY, COOKIE);
  const rackCandidates = candidatesOf(rack.body) as RackCandidateProbe[];
  const rackOk = rackCandidates.every((c) => {
    const loading = c.floorLoadingKgM2;
    if (typeof loading !== "number" || loading <= 0) return false;
    const [widthM, depthM, capacity] = [
      Number(c.footprint?.rackWidthM), Number(c.footprint?.rackDepthM), Number(c.rackCapacity),
    ];
    return [widthM, depthM, capacity].every(Number.isFinite) &&
      loading * widthM * depthM >=
        Math.min(capacity, RACK_BATTERY_COUNT) * RACK_BATTERY_WEIGHT_KG * RACK_LOWER_BOUND_FACTOR;
  });
  check(
    "A: rack J1 → 2xx, ≥2 candidates, every floorLoadingKgM2 > 0 and ≥ battery-only bound",
    is2xx(rack) && rackCandidates.length >= 2 && rackOk,
    `${slice(rack)}; candidates=${rackCandidates.length}; rackOk=${rackOk}`,
  );

  // B: spatial unitWeightKg 680 → 2xx and every candidate's floorLoadingKgM2
  // matches round1(680 / (effW × effD)) from the response's own dims, ± 0.1 kg/m².
  const withWeight =
    await post(SPATIAL_PATH, { ...SPATIAL_BASE_BODY, unitWeightKg: SPATIAL_UNIT_WEIGHT_KG }, COOKIE);
  const weighted = candidatesOf(withWeight.body) as SpatialCandidateProbe[];
  const weightedOk = weighted.every((c) => {
    const [loading, effW, effD] = [
      Number(c.floorLoadingKgM2), Number(c.effectiveRackWidth), Number(c.effectiveRackDepth),
    ];
    return [loading, effW, effD].every(Number.isFinite) &&
      Math.abs(loading - round1(SPATIAL_UNIT_WEIGHT_KG / (effW * effD))) <=
        FLOOR_LOADING_TOLERANCE_KG_M2;
  });
  check(
    "B: spatial unitWeightKg=680 → 2xx, every floorLoadingKgM2 = round1(680/(effW×effD)) ± 0.1",
    is2xx(withWeight) && weighted.length >= 1 && weightedOk,
    `${slice(withWeight)}; candidates=${weighted.length}`,
  );

  // C: strict-null rule (Sprint 3's pinned semantics: null, not absent).
  const withoutWeight = await post(SPATIAL_PATH, SPATIAL_BASE_BODY, COOKIE);
  const unweighted = candidatesOf(withoutWeight.body) as SpatialCandidateProbe[];
  const allNull = unweighted.every((c) => c.floorLoadingKgM2 === null);
  check(
    "C: spatial without unitWeightKg → 2xx, every floorLoadingKgM2 === null (strict)",
    is2xx(withoutWeight) && unweighted.length >= 1 && allNull,
    `${slice(withoutWeight)}; candidates=${unweighted.length}; allNull=${allNull}`,
  );

  // D1: unitWeightKg -5 → 400 validation_error naming unitWeightKg, never a 500.
  const negative = await post(SPATIAL_PATH, { ...SPATIAL_BASE_BODY, unitWeightKg: -5 }, COOKIE);
  const negativeError = errorOf(negative.body);
  const negativeIssues = Array.isArray(negativeError.details?.issues)
    ? (negativeError.details.issues as { path?: unknown }[])
    : [];
  check(
    "D1: unitWeightKg=-5 → 400 validation_error naming unitWeightKg (never a 500)",
    negative.status === 400 &&
      negativeError.type === "validation_error" &&
      negativeIssues.some((i) => typeof i.path === "string" && i.path.includes("unitWeightKg")),
    slice(negative),
  );

  // D2: anonymous (no cookie) → 200 + a freshly minted metered anon session
  // (EBATT-386 Sprint 2 deliberately opened this route; it 401'd before that).
  // Still the drawings-500 guard: the contract status, NOT a 500/503.
  const unauth = await post(SPATIAL_PATH, { ...SPATIAL_BASE_BODY, unitWeightKg: SPATIAL_UNIT_WEIGHT_KG });
  check(
    "D2: no cookie → 200 + Set-Cookie ebatt_anon_sid + X-Anon-Quota-Limit 3 / Remaining 2 (never a 500; EBATT-386 anon-metered)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === "3" &&
      unauth.remaining === "2",
    `${slice(unauth)}; set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)}`,
  );

  // E: perf smoke — every 2xx response's metadata.responseTimeMs under budget.
  const timings = [rack, withWeight, withoutWeight].map(responseTimeOf);
  check(
    "E: every 2xx metadata.responseTimeMs < 5000",
    timings.every((t) => typeof t === "number" && t < RESPONSE_TIME_BUDGET_MS),
    `responseTimesMs=${JSON.stringify(timings)}`,
  );

  // F (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  const control = await post(CONTROL_PATH, {});
  check(
    "F: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    slice(control),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all floor-loading runtime acceptance assertions passed.");
}

void main();
