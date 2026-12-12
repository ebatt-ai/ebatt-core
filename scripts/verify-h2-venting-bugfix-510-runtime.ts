/**
 * EBATT-BUGFIX-510 §8.A runtime acceptance — browser-free, same-origin probe.
 *
 * Proves the EN 50272-2 H2 venting divisor/double-dilution fix against a REAL
 * Workers preview (not a vitest mock): POST /api/v1/calculate/h2-venting with
 * the customer repro (VLA/Boost, n=104, Igas=20 mA/Ah, C10=1360 Ah) and assert
 * the compliance ventilation flow (result.ventilationFlow) is ~= 141.44 m3/h
 * and the standard aperture (result.apertureAreaStandard) is ~= 3960.32 cm2 —
 * the spec §5 golden values, computed by hand from Q = 0.05*n*Igas*C10/1000
 * and A = 28*Q, never derived by calling the engine under test.
 *
 * Also runs the two other spec §5 golden fixtures for full coverage, plus the
 * true-generation Qh2 (result.hydrogenProduction) which must NOT equal Q.
 *
 * The final leg is a no-cookie POST. Since EBATT-478 Sprint 1 this route serves
 * anonymous callers (`authenticateRequestAllowAnon` + the `h2venting`
 * AnonCalcScope), so that leg asserts the anon-allowed shape — 200, a fresh
 * `ebatt_anon_sid`, quota headers — rather than the pre-478 401. Either way it
 * proves the route's server-only import graph loads on a real Worker.
 *
 * Usage:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview:local -- --port 8787
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-h2-venting-bugfix-510-runtime.ts
 */
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const URL_PATH = "/api/v1/calculate/h2-venting";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

const ANON_COOKIE_NAME = "ebatt_anon_sid";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ProbeResult {
  status: number;
  body: unknown;
  setCookie: string | null;
  remaining: string | null;
  limit: string | null;
}

async function post(payload: unknown, cookie?: string): Promise<ProbeResult> {
  // #557/EBATT-397: bounded, never Node's unbounded fetch — a stalled preview
  // would otherwise hang this ~300 s and red the whole 45-minute job instead of
  // this one step. `retries` stays at the default 0: this route is a pure
  // calculation, but the acceptance job's fixtures are order-dependent and
  // SPEC §4.3 makes 0 the standing default for probes.
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(payload),
    },
    { label: "§8.A h2-venting calculate" },
  );
  let body: unknown = null;
  try {
    // probeFetch buffers the body inside the timeout window, so this parses a
    // string rather than re-reading a stream.
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return {
    status: res.status,
    body,
    setCookie: res.headers.get("set-cookie"),
    remaining: res.headers.get("x-anon-quota-remaining"),
    limit: res.headers.get("x-anon-quota-limit"),
  };
}

/** Extract `ebatt_anon_sid=<uuid>` from a Set-Cookie header, or null.
 *  Mirrors scripts/verify-ebatt-363-anon-quota-runtime.ts:175-179. */
function anonIdFrom(setCookie: string | null): string | null {
  if (!setCookie) return null;
  const match = new RegExp(`${ANON_COOKIE_NAME}=([^;,\\s]+)`).exec(setCookie);
  return match && UUID_RE.test(match[1]) ? match[1] : null;
}

function resultOf(body: unknown): Record<string, unknown> {
  const result = (body as { result?: unknown })?.result;
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function closeTo(actual: unknown, expected: number, tolerance: number): boolean {
  return typeof actual === "number" && Math.abs(actual - expected) <= tolerance;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-510 h2-venting runtime acceptance against ${BASE_URL}`);

  // Primary customer repro: VLA/Boost, n=104, Igas=20, C10=1360.
  // Q = 0.05*104*20*1360/1000 = 141.44 m3/h; A = 28*141.44 = 3960.32 cm2.
  const repro = await post(
    {
      batteryType: "VLA",
      chargingMethod: "Boost",
      numCells: 104,
      capacityC10: 1360,
    },
    COOKIE,
  );
  const reproResult = resultOf(repro.body);
  check(
    "customer repro (n=104,Igas=20,C10=1360) -> 2xx",
    repro.status >= 200 && repro.status < 300,
    slice(repro),
  );
  check(
    "customer repro -> ventilationFlow ~= 141.44 m3/h (+-0.01)",
    closeTo(reproResult.ventilationFlow, 141.44, 0.01),
    `ventilationFlow=${String(reproResult.ventilationFlow)}`,
  );
  check(
    "customer repro -> apertureAreaStandard ~= 3960.32 cm2 (+-0.1)",
    closeTo(reproResult.apertureAreaStandard, 3960.32, 0.1),
    `apertureAreaStandard=${String(reproResult.apertureAreaStandard)}`,
  );
  check(
    "customer repro -> hydrogenProduction (Qh2, true generation) != ventilationFlow (no double-dilution)",
    typeof reproResult.hydrogenProduction === "number" &&
      typeof reproResult.ventilationFlow === "number" &&
      Math.abs((reproResult.hydrogenProduction as number) - (reproResult.ventilationFlow as number)) > 1,
    `hydrogenProduction=${String(reproResult.hydrogenProduction)} ventilationFlow=${String(reproResult.ventilationFlow)}`,
  );
  // Qh2 = 0.42e-3*104*20*1360/1000 = 1.188096 m3/h (spec golden fixture 2).
  check(
    "customer repro -> hydrogenProduction ~= 1.188096 m3/h (+-0.0001, true-generation formula)",
    closeTo(reproResult.hydrogenProduction, 1.188096, 0.0001),
    `hydrogenProduction=${String(reproResult.hydrogenProduction)}`,
  );

  // Golden fixture 1: VRLA/Float, n=24, Igas=1, C10=100 -> Q=0.12, A=100 (floor).
  const g1 = await post(
    { batteryType: "VRLA", chargingMethod: "Float", numCells: 24, capacityC10: 100 },
    COOKIE,
  );
  const g1Result = resultOf(g1.body);
  check(
    "golden VRLA/Float n=24,Igas=1,C10=100 -> ventilationFlow ~= 0.12 (+-0.001)",
    closeTo(g1Result.ventilationFlow, 0.12, 0.001),
    `ventilationFlow=${String(g1Result.ventilationFlow)}`,
  );
  check(
    "golden VRLA/Float n=24,Igas=1,C10=100 -> apertureAreaStandard ~= 100 (floor, +-0.1)",
    closeTo(g1Result.apertureAreaStandard, 100, 0.1),
    `apertureAreaStandard=${String(g1Result.apertureAreaStandard)}`,
  );

  // Golden fixture 3: VRLA/Boost, n=240, Igas=8, C10=500 -> Q=48.0, A=1344.
  const g3 = await post(
    { batteryType: "VRLA", chargingMethod: "Boost", numCells: 240, capacityC10: 500 },
    COOKIE,
  );
  const g3Result = resultOf(g3.body);
  check(
    "golden VRLA/Boost n=240,Igas=8,C10=500 -> ventilationFlow ~= 48.0 (+-0.01)",
    closeTo(g3Result.ventilationFlow, 48.0, 0.01),
    `ventilationFlow=${String(g3Result.ventilationFlow)}`,
  );
  check(
    "golden VRLA/Boost n=240,Igas=8,C10=500 -> apertureAreaStandard ~= 1344 (+-0.1)",
    closeTo(g3Result.apertureAreaStandard, 1344, 0.1),
    `apertureAreaStandard=${String(g3Result.apertureAreaStandard)}`,
  );

  // No cookie -> served ANONYMOUSLY, never a 500 (still proves the route's
  // server-only import graph loads on the real Worker, which is all this leg
  // was ever for).
  //
  // This asserted `401` until EBATT-478 Sprint 1, which swapped the route from
  // `authenticateRequest` to `authenticateRequestAllowAnon` under the new
  // `h2venting` AnonCalcScope (limit 3, anon-calc-quota.ts:52) — exactly the
  // change EBATT-363 made to ieee485. A no-cookie caller is now legitimately
  // served its first free use, so the old expectation was stale by design, not
  // a regression. Shape mirrors verify-ebatt-363-anon-quota-runtime.ts's R1
  // (:228-241): fresh `ebatt_anon_sid` uuid, HttpOnly/SameSite=Lax, and the
  // quota headers counting down from the scope's own limit.
  //
  // `remaining === "1"` would be the tell that the id did NOT come back fresh.
  const unauth = await post(
    { batteryType: "VLA", chargingMethod: "Boost", numCells: 104, capacityC10: 1360 },
  );
  check(
    "no cookie -> 200 + success, Set-Cookie ebatt_anon_sid=<uuid> with HttpOnly/SameSite=Lax, X-Anon-Quota-Remaining: 2 (never a 500)",
    unauth.status === 200 &&
      (unauth.body as { success?: unknown })?.success === true &&
      anonIdFrom(unauth.setCookie) !== null &&
      /HttpOnly/i.test(unauth.setCookie ?? "") &&
      /SameSite=Lax/i.test(unauth.setCookie ?? "") &&
      unauth.remaining === "2" &&
      unauth.limit === "3",
    `${slice(unauth)}; set-cookie=${String(unauth.setCookie)}; remaining=${String(unauth.remaining)} limit=${String(unauth.limit)}`,
  );

  console.log("");
  if (failures.length > 0) {
    console.log(`RESULT: FAIL (${failures.length} failing assertion(s))`);
    process.exitCode = 1;
  } else {
    console.log("RESULT: PASS (all assertions)");
    process.exitCode = 0;
  }
}

main().catch((err) => {
  console.error("PROBE CRASHED:", err);
  process.exitCode = 1;
});
