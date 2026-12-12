/**
 * EBATT-298 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * First end-to-end proof of POST /api/v1/racks/optimize on a real Workers
 * runtime: the authenticated 200 path with ranked multi-tier candidates, the
 * anonymous-access and 400 contract paths never degrading to 500
 * (drawings-500/#304 class),
 * the live seismic filter, and end-to-end latency. This script's Node fetch
 * sends NO Origin header, so it is immune to the wrangler-route Host/Origin
 * simulation that 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46;
 * the wrangler.jsonc `routes` binding makes `wrangler dev` present Host/Origin
 * as `http://ebatt.ai`, defeating the `http://localhost:` escape hatch —
 * `npm run preview:local` avoids it for browser-driven runs; see
 * scripts/verify-design-studio-runtime.ts header). auth-middleware.ts:91-104
 * explicitly allows Origin-free requests.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   npm run preview                                   # real Workers runtime
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-rack-optimize-runtime.ts
 *
 * EBATT-BUGFIX-600 updates case C to the post-EBATT-386 contract. Note the
 * route class: URL_PATH is /api/v1/racks/optimize, which EBATT-386 Sprint 2
 * made anon-allowed but **UNMETERED** — a cookie-free POST answers 200 and
 * still mints `Set-Cookie: ebatt_anon_sid`, but carries NO `X-Anon-Quota-*`
 * headers (unlike /api/v1/spatial/optimize, which is metered). That absence is
 * the substantive claim: it is what proves one "Generate Layout" click spends
 * exactly one quota unit rather than two (R6/R7 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts). Only the expected
 * *status* moved — the anti-500 intent of the gate is unchanged. Case G is
 * added as the blast-radius guard C used to provide: a control route that was
 * NOT loosened must still reject anonymous callers (modelled on R9 of the same
 * reference script). C is unmetered, so it writes no anon_calc_quota row.
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending
 * status + body slice; the rack_optimize_error log line is in the preview
 * output).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/racks/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §8.A end-to-end latency budget, ms (deliberately loose — preview timing
 *  is noisy; the engine's own budget is unit-tested at 250 ms). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** The §8.A J1-shaped payload — 55 × 2 V cells × 2 strings = count 110,
 *  indicative battery 210 × 175 × 260 mm @ 25 kg, room 8 × 6 × 3 m. */
const J1_BODY = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
} as const;

/** J1 minus battery.weightKg — assertion D (the null-weight refuse rule). */
const MISSING_WEIGHT_BODY = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
} as const;

/** Rank-≥4 ratings for assertion E — hardcoded per the P01 probe convention
 *  (no src/ imports; mirrors SEISMIC_RANK in rack-config-schemas.ts). */
const RANK_GE_4_RATINGS = new Set(["UBC Zone 4", "IEEE 693 High"]);

interface CandidateProbe {
  tierCount?: unknown;
  seismicRating?: unknown;
  reviewStatus?: unknown;
  scores?: { composite?: unknown };
}

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  limit: string | null;
  remaining: string | null;
}

async function post(
  payload: unknown,
  cookie?: string,
  path: string = URL_PATH,
): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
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

function candidatesOf(body: unknown): CandidateProbe[] {
  const rows = (body as { result?: { candidates?: unknown } })?.result?.candidates;
  return Array.isArray(rows) ? (rows as CandidateProbe[]) : [];
}

function errorOf(body: unknown): { type?: unknown; details?: { issues?: unknown } } {
  return (body as { error?: { type?: unknown; details?: { issues?: unknown } } })
    ?.error ?? {};
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-298 rack-optimize runtime acceptance against ${BASE_URL}`);

  // A: the plan's runtime gate — seeded session → 2xx with ≥2 candidates
  // spanning ≥2 distinct tierCount values (the seeded catalog spans 2/3/4
  // tiers, so distinct-tier feasibility is a real assertion, not a tautology).
  const happy = await post(J1_BODY, COOKIE);
  const candidates = candidatesOf(happy.body);
  const tierCounts = new Set(candidates.map((c) => c.tierCount));
  check(
    "A: seeded session → 2xx, ≥2 candidates, ≥2 distinct tierCount values",
    happy.status >= 200 &&
      happy.status < 300 &&
      candidates.length >= 2 &&
      tierCounts.size >= 2,
    `${slice(happy)}; candidates=${candidates.length}; tierCounts=${JSON.stringify([...tierCounts])}`,
  );

  // B: ranking + envelope contract — composite desc, every composite ∈ (0, 1],
  // every candidate carries reviewStatus (the PRD §5 badge data survives).
  const composites = candidates.map((c) => Number(c.scores?.composite));
  const sortedDesc = composites.every((v, i) => i === 0 || composites[i - 1] >= v);
  const inRange = composites.every((v) => v > 0 && v <= 1);
  const badged = candidates.every(
    (c) => typeof c.reviewStatus === "string" && c.reviewStatus.length > 0,
  );
  check(
    "B: candidates sorted composite desc, composite ∈ (0, 1], reviewStatus on every candidate",
    candidates.length > 0 && sortedDesc && inRange && badged,
    `composites=${JSON.stringify(composites)}; badged=${badged}`,
  );

  // C: anonymous (no cookie) → 200, cookie minted, and NO quota headers.
  //    racks/optimize is anon-allowed but UNMETERED (EBATT-386 Sprint 2; it
  //    401'd before that). The null-ness of limit/remaining is the point — a
  //    metered racks route would double-charge one "Generate Layout" click.
  //    Still the #304 drawings-500 class guard: the contract status, never a
  //    500. Mirrors verify-rack-mode-runtime.ts assertion A, retargeted with
  //    it in the same sprint.
  const unauth = await post(J1_BODY);
  check(
    "C: no cookie → 200 + Set-Cookie ebatt_anon_sid and NO X-Anon-Quota-* headers (anon-allowed, unmetered; never a 500)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === null &&
      unauth.remaining === null,
    `${slice(unauth)}; set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)}`,
  );

  // D: validation gate (null-weight rule) — missing battery.weightKg → 400
  // validation_error whose issues name battery.weightKg, never a 500.
  const noWeight = await post(MISSING_WEIGHT_BODY, COOKIE);
  const noWeightError = errorOf(noWeight.body);
  const issues = Array.isArray(noWeightError.details?.issues)
    ? (noWeightError.details.issues as { path?: unknown }[])
    : [];
  check(
    "D: missing battery.weightKg → 400 validation_error naming battery.weightKg",
    noWeight.status === 400 &&
      noWeightError.type === "validation_error" &&
      issues.some((i) => i.path === "battery.weightKg"),
    slice(noWeight),
  );

  // E: seismic filter live — UBC Zone 4 requirement → 2xx, ≥1 candidate,
  // every seismicRating in the rank-≥4 set.
  const seismic = await post({ ...J1_BODY, seismicRequirement: "UBC Zone 4" }, COOKIE);
  const seismicCandidates = candidatesOf(seismic.body);
  check(
    "E: seismicRequirement 'UBC Zone 4' → 2xx, ≥1 candidate, all ratings rank-≥4",
    seismic.status >= 200 &&
      seismic.status < 300 &&
      seismicCandidates.length >= 1 &&
      seismicCandidates.every(
        (c) => typeof c.seismicRating === "string" && RANK_GE_4_RATINGS.has(c.seismicRating),
      ),
    `${slice(seismic)}; ratings=${JSON.stringify(seismicCandidates.map((c) => c.seismicRating))}`,
  );

  // F: perf smoke — end-to-end responseTimeMs under the loose preview budget.
  const responseTimeMs = (
    happy.body as { metadata?: { responseTimeMs?: unknown } }
  )?.metadata?.responseTimeMs;
  check(
    "F: metadata.responseTimeMs < 5000",
    typeof responseTimeMs === "number" && responseTimeMs < RESPONSE_TIME_BUDGET_MS,
    `responseTimeMs=${String(responseTimeMs)}`,
  );

  // G (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  const control = await post({}, undefined, CONTROL_PATH);
  check(
    "G: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    slice(control),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all rack-optimize runtime acceptance assertions passed.");
}

void main();
