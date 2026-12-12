/**
 * EBATT-478 §8.A runtime acceptance (Sprint 3, FINAL) — browser-free gate.
 *
 * WHAT THIS DISPROVES. Before EBATT-478 Sprint 1, an anonymous
 * POST /api/v1/calculate/h2-venting returned 401 on the FIRST of the three free
 * calculations the page promises. Sprint 1 swapped the route to
 * `authenticateRequestAllowAnon` under the `h2venting` AnonCalcScope.
 *
 * WHY A NEW PROBE RATHER THAN EXTENDING AN EXISTING ONE.
 * `scripts/verify-h2-venting-bugfix-510-runtime.ts` makes exactly ONE anonymous
 * call (its final leg) and asserts 200 + Remaining: 2. It never makes a 2nd, 3rd
 * or 4th anonymous call, so SPEC §8.A legs 3, 4 and 5 have no runtime coverage
 * at all — including the load-bearing one: the 4th call must return the QUOTA
 * verdict (429 rate_limit_exceeded), not a bare 401. That probe is a different
 * spec's gate, driven by a seeded session cookie against golden numbers; this
 * one is deliberately anonymous and consumes no fixture.
 *
 * QUOTA IS CONSUMED BEFORE BODY VALIDATION (route.ts, spec §9.3) — so an
 * invalid-body call still burns one of the three free uses. That is why the
 * legs below use TWO independent server-minted anon identities: Session A drives
 * the 3×200-then-429 exhaustion sequence, Session B drives the validation leg.
 * Collapsing them onto one cookie would mis-count and land A4 on the wrong
 * state. This is a correctness constraint, not a style choice.
 *
 * Cookies are handled MANUALLY (capture `set-cookie`, replay
 * `Cookie: ebatt_anon_sid=<uuid>`) — no cookie jar, no Playwright, no vitest.
 * Node `fetch` sends no Origin header, so the anonymous POST is not subject to
 * the wrangler-route Origin simulation; that is what lets this gate be
 * browser-free and still meaningful.
 *
 * FAIL LOUD, NEVER SKIP. There is no skip path in this file: an unreachable
 * preview throws out of `probeFetch` and the crash handler exits non-zero. A
 * gate that goes green when it did not run is worse than no gate (EBATT-468).
 * The run always ends with a terminal `RESULT: PASS` / `RESULT: FAIL` line.
 *
 * Prereqs:
 *   npm run preview            # binds http://localhost:8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:h2-anon
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-478-h2-anon-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed or the probe
 * could not run.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const H2_PATH = "/api/v1/calculate/h2-venting";
const IEEE485_PATH = "/api/v1/calculate/ieee485";
const ANON_COOKIE_NAME = "ebatt_anon_sid";
const QUOTA_LIMIT = "3";

/** Satisfies h2VentingInputSchema (src/lib/calculations/shared/schemas.ts:104-114).
 *  Byte-identical to the payload verify-h2-venting-bugfix-510-runtime.ts drives,
 *  so a divergence between the two probes is a real signal, not a fixture
 *  difference. Literal per the probe convention — no src/ imports. */
const VALID_BODY = {
  batteryType: "VLA",
  chargingMethod: "Boost",
  numCells: 104,
  capacityC10: 1360,
} as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ProbeResult {
  status: number;
  body: unknown;
  setCookie: string | null;
  remaining: string | null;
  limit: string | null;
}

/** Every status this run observed, for the aggregate no-5xx assertion (D1). */
const observedStatuses: { leg: string; status: number }[] = [];

async function post(
  path: string,
  cookie: string | null,
  payload: unknown,
  leg: string,
): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(payload),
    },
    // #557: bounded, non-retrying. This POST CONSUMES anon quota per request, so
    // a retry would burn a free use and can invert the quota-exhaustion legs
    // below — it stays at the default retries: 0 deliberately (SPEC §4.3). Do
    // not "fix".
    { label: `§8.A EBATT-478 ${leg}` },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  observedStatuses.push({ leg, status: res.status });
  return {
    status: res.status,
    body,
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

function errorMessageOf(body: unknown): string {
  return String((body as { error?: { message?: unknown } })?.error?.message ?? "");
}

function successOf(body: unknown): unknown {
  return (body as { success?: unknown })?.success;
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }`. */
function ventilationFlowOf(body: unknown): unknown {
  return (body as { result?: { ventilationFlow?: unknown } })?.result
    ?.ventilationFlow;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} remaining=${String(r.remaining)} limit=${String(r.limit)} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-478 anonymous h2-venting free-use quota runtime acceptance against ${BASE_URL}`,
  );

  // ---- Session A: the exhaustion sequence -------------------------------
  const a1 = await post(H2_PATH, null, VALID_BODY, "A1");
  const anonA = anonIdFrom(a1.setCookie);
  check(
    "A1: call 1 (no cookie, valid body) → 200 + success + a positive ventilationFlow, Set-Cookie ebatt_anon_sid=<uuid> HttpOnly/SameSite=Lax, X-Anon-Quota-Remaining: 2",
    a1.status === 200 &&
      successOf(a1.body) === true &&
      typeof ventilationFlowOf(a1.body) === "number" &&
      (ventilationFlowOf(a1.body) as number) > 0 &&
      anonA !== null &&
      /HttpOnly/i.test(a1.setCookie ?? "") &&
      /SameSite=Lax/i.test(a1.setCookie ?? "") &&
      a1.limit === QUOTA_LIMIT &&
      a1.remaining === "2",
    `${slice(a1)}; set-cookie=${String(a1.setCookie)}`,
  );

  // Without a bound anon id nothing downstream can mean anything: every later
  // call would mint a fresh id and A4 could "pass" for the wrong reason.
  if (!anonA) {
    console.error(
      "\n[§8.A] no anon cookie was issued — the quota can never bind; remaining assertions would be meaningless.",
    );
    console.log("");
    console.log("RESULT: FAIL (no anon cookie minted on A1)");
    process.exit(1);
  }

  const cookieA = `${ANON_COOKIE_NAME}=${anonA}`;

  const a2 = await post(H2_PATH, cookieA, VALID_BODY, "A2");
  check(
    "A2: call 2 (replayed cookie) → 200 + success, X-Anon-Quota-Remaining: 1",
    a2.status === 200 && successOf(a2.body) === true && a2.remaining === "1",
    slice(a2),
  );

  const a3 = await post(H2_PATH, cookieA, VALID_BODY, "A3");
  check(
    "A3: call 3 (replayed cookie) → 200 + success, X-Anon-Quota-Remaining: 0",
    a3.status === 200 && successOf(a3.body) === true && a3.remaining === "0",
    slice(a3),
  );

  // A4 is the assertion the whole spec turns on: the 4th call must return the
  // QUOTA verdict, not "you are not logged in" (the pre-Sprint-1 behaviour).
  // `Remaining === "0"` is the falsifiability control — a 429 arriving from some
  // OTHER limiter would carry neither that header nor `rate_limit_exceeded`, so
  // this leg cannot pass by coincidence.
  const a4 = await post(H2_PATH, cookieA, VALID_BODY, "A4");
  // Computed OUTSIDE the `&&` chain on purpose: inside it, `a4.status === 429`
  // narrows the type to the literal 429 and `!== 401` becomes a compile error
  // (TS2367) rather than the runtime discrimination SPEC §8.A leg 4 asks for.
  const isNotAuthVerdict =
    a4.status !== 401 && errorTypeOf(a4.body) !== "authentication_error";
  check(
    "A4: call 4 (same cookie) → 429 rate_limit_exceeded with the quota message and X-Anon-Quota-Remaining: 0 — NOT 401 authentication_error",
    a4.status === 429 &&
      errorTypeOf(a4.body) === "rate_limit_exceeded" &&
      errorMessageOf(a4.body).includes("Free calculator limit reached") &&
      a4.remaining === "0" &&
      isNotAuthVerdict,
    `${slice(a4)}`,
  );

  // ---- Session B: validation still runs on the anonymous path -----------
  // A FRESH identity: quota is consumed before body parse, so running this on
  // cookieA would 429 and never reach safeParse.
  const b1 = await post(H2_PATH, null, {}, "B1");
  check(
    "B1: empty body, no cookie → 400 validation_error (not 401, not 5xx) with the quota headers still attached",
    b1.status === 400 &&
      errorTypeOf(b1.body) === "validation_error" &&
      errorMessageOf(b1.body) === "Input validation failed" &&
      b1.limit === QUOTA_LIMIT,
    slice(b1),
  );

  // ---- Parity control and per-scope independence ------------------------
  // C1 proves the probe's ANONYMOUS transport works against a sibling route, so
  // a 401 on A1 would have been a real finding rather than a broken probe.
  const c1 = await post(IEEE485_PATH, null, {}, "C1");
  check(
    "C1: ieee485 parity — empty body, no cookie → 400 validation_error (proves the anonymous transport, not just this route)",
    c1.status === 400 && errorTypeOf(c1.body) === "validation_error",
    slice(c1),
  );

  // C2 proves SPEC §4.1: the quota is keyed (anon_id, scope), so exhausting
  // h2venting does NOT exhaust ieee485 for the same visitor. If this returns 429
  // the shipped behaviour contradicts §4.1 — that is a PRODUCT finding to
  // escalate, not a leg to delete.
  const c2 = await post(IEEE485_PATH, cookieA, {}, "C2");
  check(
    "C2: per-scope independence — the h2venting-exhausted anonId on ieee485 → 400 validation_error with Remaining: 2, NOT 429",
    c2.status === 400 &&
      errorTypeOf(c2.body) === "validation_error" &&
      c2.remaining === "2",
    slice(c2),
  );

  // ---- Global: no 5xx anywhere in the run -------------------------------
  const serverErrors = observedStatuses.filter((o) => o.status >= 500);
  check(
    `D1: no leg returned a 5xx (${observedStatuses.length} calls observed)`,
    serverErrors.length === 0,
    serverErrors.map((o) => `${o.leg}=${o.status}`).join(", "),
  );

  console.log("");
  if (failures.length > 0) {
    console.log(`RESULT: FAIL (${failures.length} failing assertion(s))`);
    console.error(`[§8.A] FAILED: ${failures.join(" | ")}`);
    process.exit(1);
  }
  console.log("RESULT: PASS (all assertions)");
}

main().catch((err) => {
  console.error("PROBE CRASHED:", err);
  console.log("");
  console.log("RESULT: FAIL (probe crashed before completing every leg)");
  process.exit(1);
});
