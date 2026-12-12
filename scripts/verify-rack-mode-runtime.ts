/**
 * EBATT-301 §8.A runtime acceptance (Sprint 6) — reliable, browser-free gate.
 *
 * End-to-end proof of the full rack-mode data chain on a real Workers runtime,
 * authenticated for the chain (B–F) and anonymous for the access probe (A):
 * enumerate (POST /api/v1/racks/optimize) → catalog
 * frame lookup (GET /api/v1/cabinets?is_open_frame=true) → place
 * (POST /api/v1/spatial/optimize) → distribute (replay of the client's
 * bottom-up tier fill). Sprints 1–5 shipped this chain green under vitest
 * mocks; this probe is the PRD §9 P2 phase gate against workerd + local D1
 * (green CI ≠ working edge — the drawings-500/#304 class). This script's Node
 * fetch sends NO Origin header, so it is immune to the wrangler-route
 * Host/Origin simulation that 403s in-browser session-auth POSTs
 * (No-Smoke/iwo-dbos-stack#46; the wrangler.jsonc `routes` binding makes
 * `wrangler dev` present Host/Origin as `http://ebatt.ai`, defeating the
 * `http://localhost:` escape hatch — `npm run preview:local` avoids it for
 * browser-driven runs; see scripts/verify-design-studio-runtime.ts header).
 * auth-middleware.ts:91-104 explicitly allows Origin-free requests.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   npm run preview                                   # real Workers runtime
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-rack-mode-runtime.ts
 *
 * EBATT-BUGFIX-600 updates case A to the post-EBATT-386 contract. Note the
 * route class: A probes RACKS_PATH, and EBATT-386 Sprint 2 made
 * /api/v1/racks/optimize anon-allowed but **UNMETERED** — a cookie-free POST
 * answers 200 and still mints `Set-Cookie: ebatt_anon_sid`, but carries NO
 * `X-Anon-Quota-*` headers (unlike /api/v1/spatial/optimize, which is metered).
 * That absence is the substantive claim: it is what proves one "Generate
 * Layout" click spends exactly one quota unit rather than two (R7 of
 * scripts/verify-ebatt-386-anon-optimize-runtime.ts). Only the expected
 * *status* moved — the anti-500 intent of the gate is unchanged. Case G is
 * added as the blast-radius guard A used to provide: a control route that was
 * NOT loosened must still reject anonymous callers (modelled on R9 of the same
 * reference script). A is unmetered, so it writes no anon_calc_quota row.
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending
 * status + body slice).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const RACKS_PATH = "/api/v1/racks/optimize";
const CABINETS_PATH = "/api/v1/cabinets?is_open_frame=true";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
/** Control route — was NOT loosened by EBATT-386 and must stay gated. */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §8.A per-POST latency budget, ms (deliberately loose — preview timing is
 *  noisy; the rack engine's own budget is unit-tested at 250 ms). */
const RESPONSE_TIME_BUDGET_MS = 5000;

/** The §8.A J1 payload — 55 × 2 V cells × 2 strings = count 110, indicative
 *  battery 210 × 175 × 260 mm @ 25 kg, room 8 × 6 × 3 m. */
const J1_BODY = {
  battery: { widthMm: 210, depthMm: 175, heightMm: 260, weightKg: 25, count: 110 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 110,
} as const;
const J1_COUNT = 110;
const J1_UNIT_WEIGHT_KG = 25;

interface RackCandidateProbe {
  frameId?: unknown;
  tierCount?: unknown;
  perTierCapacity?: unknown;
  rackCapacity?: unknown;
  racksNeeded?: unknown;
  footprint?: { rackWidthM?: unknown; rackDepthM?: unknown };
}

interface CabinetRowProbe {
  id?: unknown;
  height_mm?: unknown;
  frame_weight_kg?: unknown;
  tier_count?: unknown;
}

interface ProbeResponse {
  status: number;
  body: unknown;
  /** Wall-clock round-trip, ms — assertion F measures performance.now()
   *  around the fetch uniformly (the spatial route's metadata is not
   *  guaranteed to carry responseTimeMs). */
  elapsedMs: number;
  setCookie: string | null;
  limit: string | null;
  remaining: string | null;
}

async function request(
  path: string,
  init?: { method?: string; payload?: unknown; cookie?: string },
): Promise<ProbeResponse> {
  const started = performance.now();
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      ...(init?.payload !== undefined ? { "content-type": "application/json" } : {}),
      ...(init?.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init?.payload !== undefined ? { body: JSON.stringify(init.payload) } : {}),
  });
  const elapsedMs = performance.now() - started;
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body,
    elapsedMs,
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

function is2xx(status: number): boolean {
  return status >= 200 && status < 300;
}

function candidatesOf(body: unknown): RackCandidateProbe[] {
  const rows = (body as { result?: { candidates?: unknown } })?.result?.candidates;
  return Array.isArray(rows) ? (rows as RackCandidateProbe[]) : [];
}

function cabinetsOf(body: unknown): CabinetRowProbe[] {
  const rows = (body as { result?: { cabinets?: unknown } })?.result?.cabinets;
  return Array.isArray(rows) ? (rows as CabinetRowProbe[]) : [];
}

function bestCandidateOf(body: unknown): { positions?: unknown; floorLoadingKgM2?: unknown } {
  return (
    (body as { result?: { bestCandidate?: { positions?: unknown; floorLoadingKgM2?: unknown } } })
      ?.result?.bestCandidate ?? {}
  );
}

// Mirrors distributeRackBatteries bottom-up fill — no src/ imports in probes
// (verify-rack-optimize-runtime.ts precedent: hardcode + comment).
function replayDistribution(total: number, racksNeeded: number, perTier: number[]): number[][] {
  const rackCap = perTier.reduce((a, b) => a + b, 0);
  const placed = Math.min(total, racksNeeded * rackCap);
  const base = Math.min(Math.floor(placed / racksNeeded), rackCap);
  let rem = placed - base * racksNeeded;
  return Array.from({ length: racksNeeded }, () => {
    const extra = rem > 0 ? Math.min(1, rackCap - base) : 0;
    rem -= extra;
    let toSeat = base + extra;
    return perTier.map((cap) => { const s = Math.min(cap, toSeat); toSeat -= s; return s; });
  });
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

function finish(): never {
  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all rack-mode runtime acceptance assertions passed.");
  process.exit(0);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-301 rack-mode runtime acceptance against ${BASE_URL}`);

  // A: anonymous (no cookie) → 200, cookie minted, and NO quota headers.
  //    racks/optimize is anon-allowed but UNMETERED (EBATT-386 Sprint 2; it
  //    401'd before that). The null-ness of limit/remaining is the point — a
  //    metered racks route would double-charge one "Generate Layout" click.
  //    Still the #304 drawings-500 class guard: the contract status, never a
  //    500. Mirrors verify-rack-optimize-runtime.ts assertion C, retargeted
  //    with it in the same sprint.
  const unauth = await request(RACKS_PATH, { method: "POST", payload: J1_BODY });
  check(
    "A: no cookie → 200 + Set-Cookie ebatt_anon_sid and NO X-Anon-Quota-* headers (anon-allowed, unmetered; never a 500)",
    unauth.status === 200 &&
      successOf(unauth.body) === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      unauth.limit === null &&
      unauth.remaining === null,
    `${slice(unauth)}; set-cookie=${String(unauth.setCookie)} limit=${String(unauth.limit)} remaining=${String(unauth.remaining)}`,
  );

  // B: authenticated J1 enumerate → 2xx with ≥1 candidate at tierCount ≥ 2.
  //    C = the FIRST such candidate in the (composite-desc) ranked order (D4).
  const enumerate = await request(RACKS_PATH, { method: "POST", payload: J1_BODY, cookie: COOKIE });
  const candidates = candidatesOf(enumerate.body);
  const chosen = candidates.find((c) => typeof c.tierCount === "number" && c.tierCount >= 2);
  check(
    "B: seeded session J1 → 2xx, ≥1 candidate with tierCount ≥ 2",
    is2xx(enumerate.status) && chosen !== undefined,
    `${slice(enumerate)}; candidates=${candidates.length}; tierCounts=${JSON.stringify(candidates.map((c) => c.tierCount))}`,
  );

  // The chain inputs C–F derive from. Extraction failing is itself a B-class
  // contract failure — fail loudly, never crash into an unlabeled stack trace.
  const frameId = typeof chosen?.frameId === "string" ? chosen.frameId : null;
  const racksNeeded = typeof chosen?.racksNeeded === "number" ? chosen.racksNeeded : null;
  const rackCapacity = typeof chosen?.rackCapacity === "number" ? chosen.rackCapacity : null;
  const perTier =
    Array.isArray(chosen?.perTierCapacity) &&
    chosen.perTierCapacity.every((n) => typeof n === "number")
      ? (chosen.perTierCapacity as number[])
      : null;
  const rackWidthM = typeof chosen?.footprint?.rackWidthM === "number" ? chosen.footprint.rackWidthM : null;
  const rackDepthM = typeof chosen?.footprint?.rackDepthM === "number" ? chosen.footprint.rackDepthM : null;
  if (frameId === null || racksNeeded === null || rackCapacity === null ||
      perTier === null || rackWidthM === null || rackDepthM === null) {
    check(
      "B: candidate C carries frameId/racksNeeded/rackCapacity/perTierCapacity/footprint",
      false,
      `C=${JSON.stringify(chosen)?.slice(0, 400)}`,
    );
    for (const name of ["C", "D", "E", "F"]) {
      check(`${name}: not run`, false, "chain inputs unavailable (B failed)");
    }
    finish();
  }

  // C: the exact client data source — the authenticated open-frame catalog GET
  //    contains C.frameId with positive height/weight/tier data.
  const catalog = await request(CABINETS_PATH, { cookie: COOKIE });
  const frame = cabinetsOf(catalog.body).find((r) => r.id === frameId);
  const frameHeightMm = typeof frame?.height_mm === "number" ? frame.height_mm : null;
  const frameWeightKg = typeof frame?.frame_weight_kg === "number" ? frame.frame_weight_kg : null;
  const frameTierCount = typeof frame?.tier_count === "number" ? frame.tier_count : null;
  const frameOk =
    frameHeightMm !== null && frameHeightMm > 0 &&
    frameWeightKg !== null && frameWeightKg > 0 &&
    frameTierCount !== null && frameTierCount > 0;
  check(
    "C: GET /api/v1/cabinets?is_open_frame=true → 2xx, contains C.frameId with positive height_mm/frame_weight_kg/tier_count",
    is2xx(catalog.status) && frameOk,
    `status=${catalog.status}; frameId=${frameId}; row=${JSON.stringify(frame)?.slice(0, 300) ?? "ABSENT"}`,
  );

  // D: place the racks — the derived spatial body (footprint dims, count =
  //    racksNeeded, unitWeightKg = min(rackCapacity, J1 count)·25 + frame
  //    steel; `weights` omitted — optional, engine defaults 0.4/0.3/0.3).
  let placeElapsedMs: number | null = null;
  if (frameOk && frameHeightMm !== null && frameWeightKg !== null) {
    const unitWeightKg = Math.min(rackCapacity, J1_COUNT) * J1_UNIT_WEIGHT_KG + frameWeightKg;
    if (!(unitWeightKg > 0 && unitWeightKg <= 50_000)) {
      // D5: out-of-range means catalog/engine drift — surface it, never
      // silently omit the key (J1 arithmetic keeps it ≤ ~3,500 kg).
      check(
        "D: derived unitWeightKg within the schema's (0, 50000] bound",
        false,
        `computed unitWeightKg=${unitWeightKg}`,
      );
    } else {
      const place = await request(SPATIAL_PATH, {
        method: "POST",
        payload: {
          room: { length: 8, width: 6, height: 3 },
          batteryWidth: rackWidthM,
          batteryDepth: rackDepthM,
          batteryHeight: frameHeightMm / 1000,
          batteryCount: racksNeeded,
          systemVoltage: 110,
          unitWeightKg,
        },
        cookie: COOKIE,
      });
      placeElapsedMs = place.elapsedMs;
      const best = bestCandidateOf(place.body);
      const positions = Array.isArray(best.positions) ? best.positions : null;
      check(
        "D: derived POST /api/v1/spatial/optimize → 2xx, bestCandidate.positions.length === racksNeeded, floorLoadingKgM2 is a number",
        is2xx(place.status) &&
          positions !== null && positions.length === racksNeeded &&
          typeof best.floorLoadingKgM2 === "number",
        `${slice(place)}; racksNeeded=${racksNeeded}; positions=${positions?.length ?? "ABSENT"}; floorLoadingKgM2=${String(best.floorLoadingKgM2)}`,
      );
    }
  } else {
    check("D: not run", false, "assertion C failed — no frame row to derive the spatial body from");
  }

  // E: distribution replay — the PRD §9 "renders ≥2 tiers with correct
  //    per-tier battery counts" gate at the data layer that feeds the meshes
  //    1:1. Σ === 110 exactly because racksNeeded = ceil(110 / rackCapacity)
  //    guarantees total capacity ≥ count.
  const seated = replayDistribution(J1_COUNT, racksNeeded, perTier);
  const totalSeated = seated.flat().reduce((a, b) => a + b, 0);
  const withinCaps = seated.every((rack) => rack.every((n, t) => n <= perTier[t]));
  const maxOccupiedTiers = Math.max(...seated.map((rack) => rack.filter((n) => n > 0).length));
  check(
    "E: replay Σ seated === 110, every tier ≤ its capacity, ≥2 tiers carry a non-zero count",
    totalSeated === J1_COUNT && withinCaps && maxOccupiedTiers >= 2,
    `Σ=${totalSeated}; withinCaps=${withinCaps}; maxOccupiedTiers=${maxOccupiedTiers}; perTier=${JSON.stringify(perTier)}; seated=${JSON.stringify(seated)}`,
  );

  // F: both POST round-trips under the loose preview budget — wall-clock
  //    performance.now() around each fetch (D3; uniform across both routes).
  check(
    "F: both POST round-trips (B enumerate, D place) < 5000 ms",
    enumerate.elapsedMs < RESPONSE_TIME_BUDGET_MS &&
      placeElapsedMs !== null && placeElapsedMs < RESPONSE_TIME_BUDGET_MS,
    `enumerateMs=${Math.round(enumerate.elapsedMs)}; placeMs=${placeElapsedMs === null ? "not run" : Math.round(placeElapsedMs)}`,
  );

  // G (EBATT-BUGFIX-600 §8.A): the blast-radius guard. EBATT-386 loosened
  // spatial/optimize and racks/optimize and NOTHING else — h2-zones/calculate
  // uses the strict authenticateRequest and must still reject an anonymous
  // caller. Modelled on R9 of verify-ebatt-386-anon-optimize-runtime.ts.
  const control = await request(CONTROL_PATH, { method: "POST", payload: {} });
  check(
    "G: control route POST /api/v1/h2-zones/calculate still 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    slice(control),
  );

  finish();
}

void main();
