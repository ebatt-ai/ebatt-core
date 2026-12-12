/**
 * EBATT-363 §8.A runtime acceptance (Sprint 2) — browser-free gate.
 *
 * First end-to-end proof that POST /api/v1/calculate/ieee485 serves ANONYMOUS
 * callers on a real Workers runtime and that the durable D1 quota engages at
 * three free uses. Until this runs, the whole feature is mock-green only: the
 * UPSERT ... RETURNING in consumeAnonCalcQuota has been exercised on stdlib
 * SQLite and via raw `wrangler d1 execute`, but NEVER through the D1 JS binding
 * (db.prepare().bind().first()) that the route actually uses.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session-auth POSTs
 * (auth-middleware.ts:91-105 only runs the CORS check when Origin is present).
 * That is why the gate can be browser-free and still meaningful; the browser /
 * SaveChip leg is Sprint 3 + CI, deliberately not here.
 *
 * Cookies are handled MANUALLY (capture `set-cookie`, replay
 * `Cookie: ebatt_anon_sid=<uuid>`) — no cookie jar, no Playwright, no vitest.
 *
 * EBATT-371 extends this probe with R7a/R7b (the anonymous-compute surface is
 * already this file's subject — SPEC D-2). R1-R6 above prove the quota engine
 * and that a MALFORMED body 400s; neither they nor any other step in
 * e2e-runtime-acceptance.yml has ever proven that a VALID compute returns 200
 * with a result body. Registry rows 15/16/26 assert exactly that, and they fail
 * at ~61 s on a locator behind `{ieee485Result && (` — indistinguishable, from
 * the outside, from a slow server. R7a/R7b make the difference machine-checked.
 * The wiring is guarded by
 * src/__tests__/scripts/ieee485-ui-body-contract-guard.test.ts.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0073
 *   npm run preview:local -- --port 8788     # or `npm run preview`; Origin-free
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:anon-quota
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-363-anon-quota-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice). If R1-R3 fail with `no such table:
 * anon_calc_quota` the fix is applying migrations locally, not a code change.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const ANON_COOKIE_NAME = "ebatt_anon_sid";

/** Satisfies ieee485InputSchema (src/lib/calculations/shared/schemas.ts:24-36).
 *  Literal per the probe convention — no src/ imports. */
const VALID_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48, // kW convention: power is 500 kW (EBATT-488 / #769)
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Runtime probe load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** EBATT-371 §2.3: the body the browser suite actually POSTs today.
 *
 *  Rows 15/16/26 click `+ Add Load`, then `.first()`-fill the PRE-SEEDED row —
 *  so the appended row keeps `addLoad`'s defaults, `power: 0`, and
 *  `loadStepSchema.power` is `.positive()`. Reconstructed from
 *  src/hooks/useIEEE485CalculatorState.ts: pre-seeded row `:133-146`
 *  (power 10, current 208.33, 0→60), `addLoad` `:502-516` (power 0, current 0,
 *  0→60), `updateLoad:539` deriving `duration` from the endTime fill (180), and
 *  the top-level defaults at `:110` / `:118` (schema/config.json
 *  `ui.calculator.ieee485`). Literal per this file's convention — no src/ imports. */
const UI_BODY_AS_TESTS_DRIVE_IT = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 10,
      current: 208.33,
      startTime: 0,
      endTime: 180,
      duration: 180,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Main DC Load",
    },
    {
      id: 2,
      type: "dc",
      power: 0,
      current: 0,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The same two-row duty cycle with the appended row's power filled.
 *  Derived by SPREAD rather than retyped so the two literals cannot drift and
 *  the only difference between R7a and R7b stays `loads[1].power`. */
const UI_BODY_WITH_BOTH_ROWS_FILLED = {
  ...UI_BODY_AS_TESTS_DRIVE_IT,
  loads: [
    UI_BODY_AS_TESTS_DRIVE_IT.loads[0],
    { ...UI_BODY_AS_TESTS_DRIVE_IT.loads[1], power: 10 },
  ],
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
  cookie: string | null,
  rawBody?: string,
): Promise<ProbeResponse> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: rawBody ?? JSON.stringify(VALID_BODY),
    },
    // #557: bounded, non-retrying. This POST CONSUMES anon quota per request, so a
    // retry would burn a free use and can invert the quota-exhaustion legs below —
    // it stays at the default retries: 0 deliberately (SPEC §4.3). Do not "fix".
    { label: "§8.A anon quota POST" },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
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

function successOf(body: unknown): unknown {
  return (body as { success?: unknown })?.success;
}

/** The Zod issue paths from a 400 body, as STRINGS.
 *
 *  COUPLING, and it is not local to this file: a Zod `issue.path` is an ARRAY
 *  (`["loads", 1, "power"]`), and `String(["loads",1,"power"])` is
 *  `"loads,1,power"` — comma-joined — which would never `.includes("loads.1.power")`.
 *  This helper is correct only because
 *  src/app/api/v1/calculate/ieee485/route.ts:97-109 maps `path: i.path.join(".")`
 *  before serialising, so the wire shape is already a dotted string. If that
 *  route ever emits the raw array, R7a below goes red and the cause is in the
 *  route, not here — do not "fix" it by loosening R7a to a status-only check. */
function issuePathsOf(body: unknown): string[] {
  const issues = (
    body as { error?: { details?: { issues?: { path?: unknown }[] } } }
  )?.error?.details?.issues;
  return Array.isArray(issues) ? issues.map((i) => String(i?.path ?? "")) : [];
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }`. */
function capacityOf(body: unknown): unknown {
  return (body as { result?: { requiredCellCapacity?: unknown } })?.result
    ?.requiredCellCapacity;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} remaining=${String(r.remaining)} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-363 anonymous IEEE 485 quota runtime acceptance against ${BASE_URL}`,
  );

  // R1: first anonymous call — the assertion that fails today with 401.
  const call1 = await post(null);
  const anonId = anonIdFrom(call1.setCookie);
  check(
    "R1: call 1 (no cookie) → 200 + success, Set-Cookie ebatt_anon_sid=<uuid> with HttpOnly/SameSite=Lax, X-Anon-Quota-Remaining: 2",
    call1.status === 200 &&
      successOf(call1.body) === true &&
      anonId !== null &&
      /HttpOnly/i.test(call1.setCookie ?? "") &&
      /SameSite=Lax/i.test(call1.setCookie ?? "") &&
      call1.remaining === "2" &&
      call1.limit === "3",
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

  // R2: calls 2 and 3 replay the cookie — remaining counts down, no new cookie.
  const call2 = await post(cookie);
  check(
    "R2a: call 2 (replayed cookie) → 200, remaining 1, no repeat Set-Cookie",
    call2.status === 200 &&
      successOf(call2.body) === true &&
      call2.remaining === "1" &&
      anonIdFrom(call2.setCookie) === null,
    `${slice(call2)}; set-cookie=${String(call2.setCookie)}`,
  );

  const call3 = await post(cookie);
  check(
    "R2b: call 3 (replayed cookie) → 200, remaining 0, no repeat Set-Cookie",
    call3.status === 200 &&
      successOf(call3.body) === true &&
      call3.remaining === "0" &&
      anonIdFrom(call3.setCookie) === null,
    `${slice(call3)}; set-cookie=${String(call3.setCookie)}`,
  );

  // R3: the quota engages. R1 + R3 together are the item's whole point.
  const call4 = await post(cookie);
  check(
    "R3: call 4 (same cookie) → 429 rate_limit_exceeded, X-Anon-Quota-Remaining: 0",
    call4.status === 429 &&
      errorTypeOf(call4.body) === "rate_limit_exceeded" &&
      call4.remaining === "0",
    slice(call4),
  );

  // R4: a cookie-less call still succeeds — proves session-keying, NOT IP-keying.
  // If this fails an IP key shipped and it will turn registry rows 21/22/26 red.
  const call5 = await post(null);
  const secondAnonId = anonIdFrom(call5.setCookie);
  check(
    "R4: call 5 (no cookie, same IP, after exhaustion) → 200 with its own fresh budget (quota is session-keyed, not IP-keyed)",
    call5.status === 200 &&
      successOf(call5.body) === true &&
      secondAnonId !== null &&
      secondAnonId !== anonId &&
      call5.remaining === "2",
    `${slice(call5)}; set-cookie=${String(call5.setCookie)}`,
  );

  // R5: quota precedes body parse — an exhausted caller gets 429, not 400.
  const call6 = await post(cookie, "{not json");
  check(
    "R5: call 6 (exhausted cookie, malformed body) → 429 not 400 (quota precedes parse)",
    call6.status === 429 && errorTypeOf(call6.body) === "rate_limit_exceeded",
    slice(call6),
  );

  // R6: the validation-error exits still carry the quota headers (plan §2.6).
  // Uses R4's still-live session, which has budget left.
  const secondCookie = secondAnonId
    ? `${ANON_COOKIE_NAME}=${secondAnonId}`
    : cookie;
  const call7 = await post(secondCookie, "{not json");
  check(
    "R6: call 7 (live cookie, malformed body) → 400 validation_error carrying X-Anon-Quota-* headers",
    call7.status === 400 &&
      errorTypeOf(call7.body) === "validation_error" &&
      call7.limit === "3" &&
      call7.remaining !== null,
    `${slice(call7)}; limit=${String(call7.limit)}`,
  );

  // R7: the UI-shaped body. THE POINT OF THIS ASSERTION: no step in this
  // workflow has ever proven that a *valid* compute returns 200 with a result
  // body. R6 above proves a malformed body 400s; the §8.A posture probe
  // (scripts/verify-preview-origin-posture.ts) proves CORS and the anonymous
  // path. Neither proves a successful sizing, which is what registry rows
  // 15/16/26 actually assert.
  //
  // BOTH calls pass `null` for the cookie ON PURPOSE. Quota is consumed BEFORE
  // body parse (route.ts, by design), so a call on the exhausted cookie would
  // return 429 and never reach validation. Cookie-less => fresh anon id =>
  // fresh budget => the request reaches safeParse. R4 above already proves a
  // cookie-less call gets its own budget.
  const uiShaped = await post(null, JSON.stringify(UI_BODY_AS_TESTS_DRIVE_IT));
  check(
    "R7a: the UI-shaped body (appended load row left at power 0) → 400 validation_error naming loads.1.power",
    uiShaped.status === 400 &&
      errorTypeOf(uiShaped.body) === "validation_error" &&
      issuePathsOf(uiShaped.body).includes("loads.1.power"),
    `${slice(uiShaped)}; issues=${JSON.stringify(issuePathsOf(uiShaped.body))}`,
  );

  const uiFixed = await post(
    null,
    JSON.stringify(UI_BODY_WITH_BOTH_ROWS_FILLED),
  );
  check(
    "R7b: the same two-row duty cycle with both powers filled → 200 + success + a non-zero requiredCellCapacity",
    uiFixed.status === 200 &&
      successOf(uiFixed.body) === true &&
      typeof capacityOf(uiFixed.body) === "number" &&
      (capacityOf(uiFixed.body) as number) > 0,
    slice(uiFixed),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-363 anonymous-quota runtime acceptance assertions passed.",
  );
}

void main();
