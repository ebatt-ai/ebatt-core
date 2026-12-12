/**
 * EBATT-386 §8.A runtime acceptance (Sprint 2) — browser-free gate.
 *
 * First end-to-end proof that POST /api/v1/spatial/optimize serves ANONYMOUS
 * callers on a real Workers runtime (it returned 401 before this spec), that
 * the durable D1 quota engages on the `spatial` scope, and that
 * POST /api/v1/racks/optimize is anon-allowed but UNMETERED — so one rack-mode
 * "Generate Layout" click, which issues both requests, spends exactly one unit.
 *
 * Modelled on scripts/verify-ebatt-363-anon-quota-runtime.ts: plain Node
 * `fetch`, MANUAL cookie capture and replay (no cookie jar, no Playwright, no
 * vitest). Node `fetch` sends no Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session-auth POSTs
 * (auth-middleware.ts only runs the CORS check when Origin is present). The
 * browser / pixel-evidence leg is EBATT-386 Sprint 4, deliberately not here.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0073
 *   npm run preview:local -- --port 8788     # or `npm run preview`; Origin-free
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:anon-optimize
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice). If R1-R4 fail with `no such table:
 * anon_calc_quota` the fix is applying migrations locally, not a code change.
 *
 * HONEST STATUS: see the handoff for this attempt for whether this script has
 * actually been executed against a preview, and with what result. A script that
 * has never run proves nothing.
 *
 * Sprint 4 (Phase 1): every countdown is derived from
 * ANON_CALC_FREE_USES_BY_SCOPE.spatial. Changing that one integer changes what
 * this probe expects, with no edit here.
 */

// Force module scope (no shared global with sibling scripts/ files). The import
// below already makes this a module; the marker is kept so the property does not
// silently depend on it.
export {};

// EBATT-386 Sprint 4 (Phase 1, closes attempt-1 review finding R-8): the
// allowance is READ, never restated. `spatial: 3` is an inherited placeholder
// the spec (ADDENDUM 1 CORRECTION B item 3) invites the operator to change, and
// a probe that hardcodes 3 turns that invited edit into a red gate. Relative
// import, not "@/": no script under scripts/ relies on the tsconfig path alias,
// and `anon-calc-quota.ts` has no `import "server-only"` (its only D1 reference
// is type-only), so it is safe to pull into a `tsx` node script.
import { ANON_CALC_FREE_USES_BY_SCOPE } from "../src/lib/quota/anon-calc-quota";
import { probeFetch } from "./lib/probe-fetch";

/** The `spatial` scope's allowance. Every countdown below is derived from it. */
const LIMIT = ANON_CALC_FREE_USES_BY_SCOPE.spatial;

/**
 * The allowance this spec SHIPPED (ADDENDUM 1 CORRECTION B item 3): an inherited
 * placeholder, not a derived number. Stated here so the repository says
 * somewhere what the value is MEANT to be — nothing else does. The literal `3`s
 * in src/__tests__/api/*-anon-quota.test.ts are vi.mock fixtures, which do not
 * fail when the real module changes; the unit tests in
 * src/__tests__/quota/anon-calc-quota.test.ts assert relationally, never a
 * literal.
 *
 * Deliberately NON-FATAL. Item 3 invites the operator to change the allowance,
 * and Sprint 4 Phase 1 exists so that edit does not redden this gate. Drift
 * prints a NOTICE; every assertion below still derives from LIMIT.
 */
const CONTRACT_LIMIT = 3;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const RACKS_PATH = "/api/v1/racks/optimize";
/** Control route — must stay gated (spec §"Must not": no other route loosened). */
const CONTROL_PATH = "/api/v1/h2-zones/calculate";
const ANON_COOKIE_NAME = "ebatt_anon_sid";

/** Satisfies optimizationInputSchema (src/lib/spatial/schemas.ts:62-84).
 *  Spelled out literally rather than derived from the Zod schema, so a schema
 *  change surfaces here as a 400 rather than being silently tracked. This file
 *  is NOT import-free, though: :48 deliberately imports
 *  ANON_CALC_FREE_USES_BY_SCOPE so the allowance is read, not restated — the
 *  only src/ import among the 29 scripts/verify-*runtime*.ts probes. */
const VALID_SPATIAL_BODY = {
  room: { length: 8, width: 6, height: 3, doors: [], obstacles: [] },
  batteryWidth: 0.6,
  batteryDepth: 0.8,
  batteryHeight: 2,
  batteryCount: 12,
  systemVoltage: 48,
} as const;

/** Satisfies rackOptimizeInputSchema
 *  (src/lib/calculations/shared/rack-config-schemas.ts:40-65). */
const VALID_RACK_BODY = {
  battery: { widthMm: 400, depthMm: 300, heightMm: 250, weightKg: 60, count: 24 },
  room: { lengthM: 8, widthM: 6, heightM: 3 },
  systemVoltage: 48,
} as const;

/** Zod-invalid: negative room length, missing battery fields. */
const INVALID_SPATIAL_BODY = {
  room: { length: -1, width: 6, height: 3 },
  systemVoltage: 48,
} as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ProbeResponse {
  status: number;
  body: unknown;
  setCookie: string | null;
  remaining: string | null;
  limit: string | null;
}

/** `rawBody` bypasses JSON.stringify so a call can send a malformed body. */
async function post(
  path: string,
  cookie: string | null,
  body: unknown,
  rawBody?: string,
): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: rawBody ?? JSON.stringify(body),
  });
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body: parsed,
    setCookie: res.headers.get("set-cookie"),
    remaining: res.headers.get("x-anon-quota-remaining"),
    limit: res.headers.get("x-anon-quota-limit"),
  };
}

/** Extract `ebatt_anon_sid=<uuid>` from a Set-Cookie header, or null. */
function anonIdFrom(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const match = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(setCookie);
  return match && UUID_RE.test(match[1]) ? match[1] : null;
}

function errorTypeOf(body: unknown): unknown {
  return (body as { error?: { type?: unknown } })?.error?.type;
}

function successOf(body: unknown): unknown {
  return (body as { success?: unknown })?.success;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} remaining=${String(r.remaining)} limit=${String(r.limit)} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-386 anonymous Design Studio optimizer runtime acceptance against ${BASE_URL}`,
  );
  console.log(
    `[§8.A] allowance under test: ANON_CALC_FREE_USES_BY_SCOPE.spatial = ${LIMIT} (read from src/lib/quota/anon-calc-quota.ts, not hardcoded here)`,
  );
  if (LIMIT !== CONTRACT_LIMIT) {
    console.log(
      `[§8.A] NOTICE: allowance is ${LIMIT}, not the ${CONTRACT_LIMIT} this spec shipped — ` +
        "an intentional operator change (ADDENDUM 1 CORRECTION B item 3) or an accidental " +
        "drift. NOT a failure; every assertion below derives from the live value.",
    );
  }
  if (!Number.isInteger(LIMIT) || LIMIT < 1) {
    console.error(
      `\n[§8.A] FAILED: ANON_CALC_FREE_USES_BY_SCOPE.spatial is ${String(LIMIT)} — not a positive integer, so no countdown below can be meaningful.`,
    );
    process.exit(1);
  }

  // R1 + R2: the bug. This call returned 401 before EBATT-386.
  const call1 = await post(SPATIAL_PATH, null, VALID_SPATIAL_BODY);
  const anonId = anonIdFrom(call1.setCookie);
  check(
    "R1: anonymous POST /api/v1/spatial/optimize (valid body, no cookie) → 200 + success (was 401 before EBATT-386)",
    call1.status === 200 && successOf(call1.body) === true,
    slice(call1),
  );
  check(
    `R2: that response carries Set-Cookie ebatt_anon_sid=<uuid> (HttpOnly, SameSite=Lax) + X-Anon-Quota-Limit ${LIMIT} / Remaining ${LIMIT - 1}`,
    anonId !== null &&
      /HttpOnly/i.test(call1.setCookie ?? "") &&
      /SameSite=Lax/i.test(call1.setCookie ?? "") &&
      call1.limit === String(LIMIT) &&
      call1.remaining === String(LIMIT - 1),
    `${slice(call1)}; set-cookie=${String(call1.setCookie)}`,
  );

  // Without a bound anon id nothing downstream can mean anything: every later
  // call would mint a fresh id and R3 could "pass" for the wrong reason.
  if (!anonId) {
    console.error(
      "\n[§8.A] FAILED: no anon cookie was issued — the quota can never bind. Remaining assertions skipped (they would be meaningless).",
    );
    process.exit(1);
  }
  const cookie = `${ANON_COOKIE_NAME}=${anonId}`;

  // R3: the budget counts down across replayed calls 2..LIMIT. Derived from
  // LIMIT rather than a fixed 1-then-0 pair, so changing the allowance changes
  // only the number of replays, not this file. At LIMIT === 1 there is nothing
  // to replay and the assertion is vacuous — reported as such, not as a pass
  // that means something.
  const replays: ProbeResponse[] = [];
  for (let call = 2; call <= LIMIT; call++) {
    replays.push(await post(SPATIAL_PATH, cookie, VALID_SPATIAL_BODY));
  }
  const expectedRemaining = replays.map((_, i) => String(LIMIT - 2 - i));
  check(
    LIMIT >= 2
      ? `R3: calls 2..${LIMIT} (replayed cookie) → 200 with X-Anon-Quota-Remaining ${expectedRemaining.join(" then ")}, no repeat Set-Cookie`
      : `R3: vacuous at LIMIT=${LIMIT} — no calls between the first and the refusal (nothing to replay)`,
    replays.every(
      (r, i) =>
        r.status === 200 &&
        successOf(r.body) === true &&
        r.remaining === expectedRemaining[i] &&
        anonIdFrom(r.setCookie) === null,
    ),
    replays
      .map((r, i) => `call${i + 2} ${slice(r)} (expected remaining ${expectedRemaining[i]})`)
      .join(" | "),
  );

  // R4: the quota engages. R1 + R4 together are this spec's whole point.
  const overLimitCall = await post(SPATIAL_PATH, cookie, VALID_SPATIAL_BODY);
  check(
    `R4: call ${LIMIT + 1} (same cookie) → 429 rate_limit_exceeded, X-Anon-Quota-Remaining 0`,
    overLimitCall.status === 429 &&
      errorTypeOf(overLimitCall.body) === "rate_limit_exceeded" &&
      overLimitCall.remaining === "0",
    slice(overLimitCall),
  );

  // R5: a cookie-less call still succeeds — proves session-keying, NOT IP-keying
  // (the constraint migration 0073 states in its own header).
  const call5 = await post(SPATIAL_PATH, null, VALID_SPATIAL_BODY);
  const secondAnonId = anonIdFrom(call5.setCookie);
  check(
    "R5: a second cookie-free session (same IP, after exhaustion) → 200 with its own fresh budget (session-keyed, not IP-keyed)",
    call5.status === 200 &&
      successOf(call5.body) === true &&
      secondAnonId !== null &&
      secondAnonId !== anonId &&
      call5.remaining === String(LIMIT - 1),
    `${slice(call5)}; set-cookie=${String(call5.setCookie)}`,
  );

  // R6: racks/optimize is anon-ALLOWED but anon-FREE. `candidates: []` for an
  // empty open-frame catalogue is a data condition, not an error (route
  // comment §4.4), so this asserts the envelope, not the candidate count.
  const rackCall = await post(RACKS_PATH, null, VALID_RACK_BODY);
  const rackAnonId = anonIdFrom(rackCall.setCookie);
  check(
    "R6: anonymous POST /api/v1/racks/optimize → 200 with Set-Cookie and NO X-Anon-Quota-* headers (anon-allowed, unmetered)",
    rackCall.status === 200 &&
      successOf(rackCall.body) === true &&
      rackAnonId !== null &&
      rackCall.limit === null &&
      rackCall.remaining === null,
    `${slice(rackCall)}; set-cookie=${String(rackCall.setCookie)}`,
  );

  // R7: THE headline acceptance, proven on the wire. One rack-mode click is
  // racks/optimize (which mints the cookie) then spatial/optimize on that same
  // cookie. If racks/optimize were also metered, remaining would come back 1.
  const rackFresh = await post(RACKS_PATH, null, VALID_RACK_BODY);
  const rackClickAnonId = anonIdFrom(rackFresh.setCookie);
  const rackClickCookie = rackClickAnonId
    ? `${ANON_COOKIE_NAME}=${rackClickAnonId}`
    : null;
  const rackPlacement = await post(
    SPATIAL_PATH,
    rackClickCookie,
    VALID_SPATIAL_BODY,
  );
  check(
    // The "not N-2" contrast is what a double-charge would have printed; at
    // LIMIT === 1 that value is -1, which no response can carry, so the clause
    // is dropped rather than shown as nonsense (the R3 treatment above).
    `R7: one rack-mode click (racks/optimize then spatial/optimize on the SAME fresh session) spends exactly ONE unit → remaining ${LIMIT - 1}` +
      (LIMIT >= 2 ? `, not ${LIMIT - 2}` : ""),
    rackFresh.status === 200 &&
      rackClickAnonId !== null &&
      rackPlacement.status === 200 &&
      successOf(rackPlacement.body) === true &&
      rackPlacement.remaining === String(LIMIT - 1) &&
      // The placement call must ride the cookie the rack call minted, not mint
      // a second id — otherwise the "one unit" reading is an accident.
      anonIdFrom(rackPlacement.setCookie) === null,
    `racks ${slice(rackFresh)} | spatial ${slice(rackPlacement)}; rackAnonId=${String(rackClickAnonId)}`,
  );

  // R8: the validation-error exits still carry cookie + quota headers. Sprint 4
  // switched this from replaying R5's session to a FRESH cookie-free one: R5's
  // session only has budget left while LIMIT >= 2, so at LIMIT === 1 the old
  // form would have met a 429 and R8 would fail for a reason it does not own.
  // A fresh session also proves the Set-Cookie survives the 400 — the orphaned-
  // row failure mode that unit case 6 pins (spatial-optimize-anon-quota.test.ts:241).
  const invalid = await post(SPATIAL_PATH, null, INVALID_SPATIAL_BODY);
  check(
    "R8: anonymous spatial/optimize with a Zod-invalid body → 400 validation_error still carrying Set-Cookie + X-Anon-Quota-* headers",
    invalid.status === 400 &&
      errorTypeOf(invalid.body) === "validation_error" &&
      invalid.limit === String(LIMIT) &&
      invalid.remaining === String(LIMIT - 1) &&
      anonIdFrom(invalid.setCookie) !== null,
    `${slice(invalid)}; set-cookie=${String(invalid.setCookie)}`,
  );

  // R9: nothing else was loosened. h2-zones/calculate uses the strict
  // authenticateRequest and must still reject an anonymous caller.
  const control = await post(CONTROL_PATH, null, {});
  check(
    "R9: control route POST /api/v1/h2-zones/calculate still returns 401 for an anonymous caller (no other route loosened)",
    control.status === 401,
    slice(control),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-386 anonymous-optimizer runtime acceptance assertions passed.",
  );
}

void main();
