/**
 * EBATT-462 §8.A runtime acceptance (Sprint 5b) — the DCSC sub-floor temperature
 * clamp and its disclosure, observed on a real Workers preview.
 *
 * EXTENDED by EBATT-489 Sprint 1 with RA-12..RA-20: the WARM side, held at 1.0
 * above 25 °C by the owner's ruling of 2026-09-12. Same shape, same two rules —
 * no engine constant imported, and the applied-not-merely-reported ratio leg.
 *
 * Sprints 1-5a corrected TEMPERATURE_CORRECTION_FACTORS (-5 → 1.3, 20 → 1.056),
 * added temperatureCorrectionNoticeFor, plumbed the notice onto the result's
 * `warnings` channel, and rendered it on screen and in the PDF — all pinned
 * only by vitest, which MOCKS the Workers runtime. `.claude/rules/quality-gates.md`
 * treats mock-green as not-done: the Design Studio drawings-500 (#304) passed
 * every mock and 500'd on the live Worker. This probe POSTs to a REAL preview
 * at five temperatures (-5, 20, 25, 30, 35 °C) and asserts what the deployed
 * edge returns.
 *
 * NO CONSTANT IS IMPORTED FROM THE ENGINE, deliberately twice over: tables.ts:8
 * carries `import "server-only"` (which throws outside a react-server
 * condition), AND a probe importing the constant it asserts proves only that
 * the constant equals itself, saying nothing about what the Worker computed. So
 * 1.3 and 1.056 are hardcoded below with their tables.ts citations. If the edge
 * disagrees, that is a FINDING — do NOT edit a literal to match the edge.
 * `SESSION_CONFIG` IS imported, but it is request plumbing (a cookie name),
 * never an asserted value.
 *
 * TRAP, recorded so it is not re-introduced: Sprint 3's unit case 8 asserts the
 * notice does not match /conform|complies|compliant/i. That described an EARLIER
 * DRAFT. The SHIPPED string (tables.ts:165-173) contains "is NOT an IEEE 485
 * conformant value", which matches that regex — porting it here would fail
 * against correct code. RA-5/RA-6/RA-7 assert positive content instead.
 *
 * AUTHENTICATION. Unlike the ieee485 probes (allow-anon route, deliberately
 * cookie-free), the DCSC calculate route is STRICT authenticateRequest with no
 * anon path (calculate/route.ts:9,38-44) — a cookie-free POST is always 401.
 * The cookie is threaded exactly as the executed EBATT-303 gate does against
 * this same route (verify-dc-calculate-runtime.ts:32,130):
 * `ebatt_session=<session id>` and NO Origin header — auth-middleware.ts:93-106
 * runs the CORS check only when Origin is present, and Node's fetch sends none.
 * Keep BASE_URL on `localhost`, not `127.0.0.1`: that check is a prefix match.
 * The id comes from E2E_SESSION_COOKIE, minted by the EBATT-340 seed step and
 * exported to $GITHUB_ENV (e2e-runtime-acceptance.yml:596-613); that step
 * hard-fails when the name is missing (#785), so an absent cookie here is a
 * BROKEN JOB, not a skip — RA-1 emits FAIL and exits rather than letting the
 * remaining legs report a misleading 401 cascade.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:dcsc-temperature
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`, a REQUIRED context carrying no failure suppressors) in
 * this same commit, after the EBATT-461 step — which already sits after the
 * preview start and after the EBATT-340 seed, this probe's two ordering
 * constraints. Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/dc-systems/calculate";
const SESSION = process.env.E2E_SESSION_COOKIE;

/** Sub-floor: below Table 1's coldest row (4.4 °C) — clamped, notice fires. */
const SUB_FLOOR_DEGREES_C = -5;
/** In-table: 20 °C is a printed row, so no notice. tables.ts:48. */
const IN_TABLE_DEGREES_C = 20;

/** tables.ts:43 — was 1.37 before EBATT-462. */
const SUB_FLOOR_FACTOR = 1.3;
/** tables.ts:48 — 1.056, NOT rounded to 1.06 (spec §5.0-E / D7(a)). */
const IN_TABLE_FACTOR = 1.056;

/**
 * EBATT-489. The two warm keys, HELD at 1.0 above 25 °C — tables.ts:50 and :51,
 * where they were 0.97 and 0.95. Owner ruling 2026-09-12 on IEEE 485-2020 §6.3.2
 * (IEEE485-SOURCES.md:141-145): above rated temperature it is "a conservative
 * practice to select a cell size to match the required capacity at the standard
 * temperature". A HOLD, not an alignment — Table 1 gives 0.956 (:92) and 0.930
 * (:97), a LARGER credit than the values replaced, so the warm side still diverges
 * from Table 1, conservatively instead of permissively.
 *
 * Hardcoded, like every other literal here: importing the constant would prove only
 * that it equals itself. If the edge disagrees, that is a FINDING — do NOT edit this
 * literal to match the edge.
 */
const HELD_FACTOR = 1.0;
/** tables.ts:50 (30 °C) and :51 (35 °C). */
const HELD_DEGREES_C = [30, 35] as const;
/** RA-18's anchor for RA-19/RA-20. 25 °C is a printed row at 1.0 — tables.ts:49. */
const ANCHOR_DEGREES_C = 25;

/** Tokens the sub-floor notice must carry (tables.ts:167-172). Positive
 *  assertions only — see the /conform/i trap in the header. */
const FLOOR_LIMIT_TOKEN = "4.4";
const TABLE_ATTRIBUTION_TOKEN = "IEEE 485-2020 Table 1";
const DEFERRAL_TOKEN = "manufacturer";

/** RA-11's tolerance: the ratio is a quotient of two JSON round-tripped doubles,
 *  so 1e-9 relative — far tighter than any regression (1.37/1.056 is 3 % away). */
const RATIO_RELATIVE_TOLERANCE = 1e-9;

/** The spec's production case in wire form — 500 W continuous for 480 min at
 *  48 V, 75 % DoD, no growth and no margin. Field names from
 *  dcSystemCalculateInputSchema (dc-system-schemas.ts:21-46); its :43-46 refine
 *  requires exactly one continuous load. Only the temperature differs between
 *  the two POSTs, which is what makes RA-11 sound. */
const BASE_BODY = {
  nominalBatteryVoltage: 48,
  futureGrowthContingencyPercent: 0,
  designMarginPercent: 0,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
} as const;

const bodyAt = (batteryTemperatureDegreesC: number): Record<string, unknown> => ({
  ...BASE_BODY,
  batteryTemperatureDegreesC,
});

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One authenticated POST. `retries` stays at the probeFetch default of 0 —
 *  the house convention for every probe in this job. */
async function post(body: unknown, cookie: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-462 DCSC temperature POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `requirement`: apiSuccess emits
 *  `{ success, result, metadata }` (response.ts:32-47) and the route passes the
 *  demand result straight through (calculate/route.ts:69-73). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  const result = (r.body as { result?: unknown })?.result;
  return result && typeof result === "object"
    ? (result as Record<string, unknown>)
    : {};
}

/** Returns null when `warnings` is not an array at all, so the length legs can
 *  report "channel absent" separately from "wrong length" — otherwise a 401
 *  reads as "expected 1 warning, got 0" and hides the real cause. */
function warningsOf(r: ProbeResult): string[] | null {
  const w = resultOf(r).warnings;
  return Array.isArray(w) ? (w as string[]) : null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** RA-19/RA-20's shared arithmetic. Returns null rather than NaN when either
 *  response carries no usable capacity, so the leg can say "not a number" instead
 *  of reporting a meaningless ratio. */
function capacityRatio(numerator: ProbeResult, denominator: ProbeResult): number | null {
  const ah = resultOf(numerator).optimumBatteryCapacityAh;
  const anchorAh = resultOf(denominator).optimumBatteryCapacityAh;
  if (typeof ah !== "number" || typeof anchorAh !== "number") return null;
  if (!Number.isFinite(ah) || !Number.isFinite(anchorAh) || anchorAh === 0) return null;
  return ah / anchorAh;
}

function bail(): never {
  console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
  process.exit(1);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-462 DCSC sub-floor clamp + disclosure and EBATT-489 warm-side hold ` +
      `against ${BASE_URL}`,
  );

  // ── RA-1: runs before any network call. Not a skip — the EBATT-340 seed step
  // guarantees this name or fails the job (#785), so an absence here is a
  // broken job. Both a FAIL line AND a hard exit, so no later leg can report a
  // misleading 401 cascade.
  const sessionPresent = typeof SESSION === "string" && SESSION.length > 0;
  check(
    "RA-1: E2E_SESSION_COOKIE present (seeded by EBATT-340, workflow :596-613)",
    sessionPresent,
    "absent — the DCSC calculate route is authenticateRequest with NO anon path " +
      "(calculate/route.ts:9,38-44), so every later leg would 401. This is a " +
      "broken seed step, not a legitimate skip.",
  );
  if (!sessionPresent) bail();
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

  // Exactly two POSTs, sequential. Every leg below re-reads one of them.
  const subFloor = await post(bodyAt(SUB_FLOOR_DEGREES_C), cookie);
  const inTable = await post(bodyAt(IN_TABLE_DEGREES_C), cookie);

  // ── RA-2: the authenticated call landed. A 401 means the cookie did not
  // authenticate; a 400 means the body drifted from the schema; a 500 is the
  // #304 class this whole gate exists to catch. Named separately so a CI log
  // reports the cause, not the symptom.
  const subFloorResult = resultOf(subFloor);
  check(
    `RA-2: ${SUB_FLOOR_DEGREES_C} °C POST → 2xx (not 401 cookie, not 400 schema, not 500)`,
    subFloor.status >= 200 && subFloor.status < 300,
    slice(subFloor),
  );

  // ── RA-3: the corrected sub-floor factor, live. 1.37 was the pre-spec value;
  // seeing it here means the deployed Worker never picked up the new table.
  check(
    `RA-3: ${SUB_FLOOR_DEGREES_C} °C → batteryTemperatureCorrectionFactor === ${SUB_FLOOR_FACTOR} (tables.ts:43; was 1.37)`,
    subFloorResult.batteryTemperatureCorrectionFactor === SUB_FLOOR_FACTOR,
    `got ${JSON.stringify(subFloorResult.batteryTemperatureCorrectionFactor)}; ${slice(subFloor)}`,
  );

  // ── RA-4..RA-7: the disclosure. `warnings` is ALWAYS an array (engine.ts:40,
  // the safety contract) — an absent channel and an empty one must not look
  // alike, so RA-4 separates "not an array" from "wrong length".
  const subFloorWarnings = warningsOf(subFloor);
  check(
    `RA-4: ${SUB_FLOOR_DEGREES_C} °C → result.warnings is an array of length exactly 1`,
    subFloorWarnings !== null && subFloorWarnings.length === 1,
    subFloorWarnings === null
      ? `result.warnings is not an array (channel absent, not merely empty); ${slice(subFloor)}`
      : `array present but length ${subFloorWarnings.length}: ${JSON.stringify(subFloorWarnings)}`,
  );
  const notice = subFloorWarnings?.[0] ?? "";
  check(
    `RA-5: sub-floor notice names the ${FLOOR_LIMIT_TOKEN} °C limit`,
    notice.includes(FLOOR_LIMIT_TOKEN),
    `got ${JSON.stringify(notice)}`,
  );
  check(
    `RA-6: sub-floor notice attributes the limit to "${TABLE_ATTRIBUTION_TOKEN}"`,
    notice.includes(TABLE_ATTRIBUTION_TOKEN),
    `got ${JSON.stringify(notice)}`,
  );
  check(
    `RA-7: sub-floor notice defers to the ${DEFERRAL_TOKEN}`,
    notice.includes(DEFERRAL_TOKEN),
    `got ${JSON.stringify(notice)}`,
  );

  // ── RA-8..RA-10: the in-table control. It is what stops RA-4..RA-7 passing
  // vacuously — a build that emitted the notice at EVERY temperature would
  // satisfy all four and still be wrong.
  const inTableResult = resultOf(inTable);
  check(
    `RA-8: ${IN_TABLE_DEGREES_C} °C POST → 2xx`,
    inTable.status >= 200 && inTable.status < 300,
    slice(inTable),
  );
  check(
    `RA-9: ${IN_TABLE_DEGREES_C} °C → batteryTemperatureCorrectionFactor === ${IN_TABLE_FACTOR} (tables.ts:48 — 1.056, never 1.06)`,
    inTableResult.batteryTemperatureCorrectionFactor === IN_TABLE_FACTOR,
    `got ${JSON.stringify(inTableResult.batteryTemperatureCorrectionFactor)}; ${slice(inTable)}`,
  );
  const inTableWarnings = warningsOf(inTable);
  check(
    `RA-10: ${IN_TABLE_DEGREES_C} °C → result.warnings is an array of length exactly 0 (in-table: no disclosure)`,
    inTableWarnings !== null && inTableWarnings.length === 0,
    inTableWarnings === null
      ? `result.warnings is not an array (channel absent, not merely empty); ${slice(inTable)}`
      : `array present but length ${inTableWarnings.length}: ${JSON.stringify(inTableWarnings)}`,
  );

  // ── RA-11: THE LEG THAT PROVES THE FACTOR WAS USED. RA-3/RA-9 prove the
  // Worker REPORTED the corrected constants; neither proves it multiplied them
  // through to the sizing. Every non-temperature input is identical between the
  // two POSTs, so optimumBatteryCapacityAh must scale exactly with the factor
  // (engine.ts:56-59) — and 1.3/1.056 = 1.2310606060… matches the spec's own
  // recomputed pins (SPEC.md:511,516). Deliberately a RATIO, not a transcribed
  // absolute: this leg cannot rot if an unrelated item changes the aging or
  // capacity-rating factor.
  const subFloorAh = subFloorResult.optimumBatteryCapacityAh;
  const inTableAh = inTableResult.optimumBatteryCapacityAh;
  const bothNumeric =
    typeof subFloorAh === "number" &&
    typeof inTableAh === "number" &&
    Number.isFinite(subFloorAh) &&
    Number.isFinite(inTableAh) &&
    inTableAh !== 0;
  const expectedRatio = SUB_FLOOR_FACTOR / IN_TABLE_FACTOR;
  const actualRatio = bothNumeric ? subFloorAh / inTableAh : NaN;
  check(
    `RA-11: optimumBatteryCapacityAh(${SUB_FLOOR_DEGREES_C} °C) / (${IN_TABLE_DEGREES_C} °C) === ${SUB_FLOOR_FACTOR}/${IN_TABLE_FACTOR} within ${RATIO_RELATIVE_TOLERANCE} relative (the factor was APPLIED, not merely reported)`,
    bothNumeric &&
      Math.abs(actualRatio - expectedRatio) / expectedRatio <=
        RATIO_RELATIVE_TOLERANCE,
    bothNumeric
      ? `ratio ${actualRatio} vs expected ${expectedRatio} (Ah ${subFloorAh} / ${inTableAh})`
      : `optimumBatteryCapacityAh not a usable number on one or both responses: ` +
        `${JSON.stringify(subFloorAh)} / ${JSON.stringify(inTableAh)}`,
  );

  // ── RA-12..RA-20 (EBATT-489): THE WARM SIDE, HELD AT 1.0 ABOVE 25 °C.
  // Three more POSTs, sequential, identical to the two above bar the temperature.
  // 30 °C and 35 °C are the keys the owner ruled on 2026-09-12; 25 °C is the anchor
  // RA-19/RA-20 divide by. Seeing 0.97 or 0.95 at the warm keys means the deployed
  // Worker never picked up the flip.
  const warm = new Map<number, ProbeResult>();
  for (const degreesC of HELD_DEGREES_C) {
    warm.set(degreesC, await post(bodyAt(degreesC), cookie));
  }
  const anchor = await post(bodyAt(ANCHOR_DEGREES_C), cookie);

  // RA-12..RA-14 (30 °C) and RA-15..RA-17 (35 °C). The leg numbers are explicit
  // rather than computed: scripts/ra-floor-guard.sh counts the literal "PASS  RA-"
  // per line, and a leg whose name is assembled wrongly contributes zero silently.
  const WARM_LEGS = [
    { degreesC: 30, status: "RA-12", factor: "RA-13", warnings: "RA-14", was: 0.97, table1: 0.956, line: 50 },
    { degreesC: 35, status: "RA-15", factor: "RA-16", warnings: "RA-17", was: 0.95, table1: 0.93, line: 51 },
  ] as const;

  for (const leg of WARM_LEGS) {
    const response = warm.get(leg.degreesC) as ProbeResult;
    const result = resultOf(response);
    check(
      `${leg.status}: ${leg.degreesC} °C POST → 2xx (not 401 cookie, not 400 schema, not 500)`,
      response.status >= 200 && response.status < 300,
      slice(response),
    );
    check(
      `${leg.factor}: ${leg.degreesC} °C → batteryTemperatureCorrectionFactor === ${HELD_FACTOR} ` +
        `(tables.ts:${leg.line}; was ${leg.was}, and NOT Table 1's ${leg.table1})`,
      result.batteryTemperatureCorrectionFactor === HELD_FACTOR,
      `got ${JSON.stringify(result.batteryTemperatureCorrectionFactor)}; ${slice(response)}`,
    );
    // Inside Table 1's range, so temperatureCorrectionNoticeFor returns null and the
    // channel is present-but-empty. Distinguished from "channel absent" for the RA-4
    // reason: a 401 must not read as a disclosure that merely failed to fire.
    const legWarnings = warningsOf(response);
    check(
      `${leg.warnings}: ${leg.degreesC} °C → result.warnings is an array of length exactly 0 ` +
        `(inside Table 1's range: no disclosure)`,
      legWarnings !== null && legWarnings.length === 0,
      legWarnings === null
        ? `result.warnings is not an array (channel absent, not merely empty); ${slice(response)}`
        : `array present but length ${legWarnings.length}: ${JSON.stringify(legWarnings)}`,
    );
  }

  // ── RA-18: the anchor landed. Named separately so a failed RA-19/RA-20 cannot be
  // misread as a sizing defect when the real cause is that the 25 °C POST never
  // returned.
  check(
    `RA-18: ${ANCHOR_DEGREES_C} °C POST → 2xx (the anchor RA-19/RA-20 divide by)`,
    anchor.status >= 200 && anchor.status < 300,
    slice(anchor),
  );

  // ── RA-19/RA-20: THE LEGS THAT PROVE THE HOLD WAS APPLIED. RA-13/RA-16 prove the
  // Worker REPORTED 1.0; neither proves it multiplied 1.0 through to the sizing. Every
  // non-temperature input is identical across the three POSTs, so the capacity must
  // scale exactly with the factor (engine.ts:88-91) — and the factor ratio against the
  // 25 °C anchor is 1.0/1.0 = 1 exactly. A Worker still shipping 0.97 lands on
  // 0.9699999…, three orders of magnitude outside the tolerance. A ratio, not a
  // transcribed absolute, so these cannot rot if an unrelated item moves the aging or
  // capacity-rating factor.
  const RATIO_LEGS = [
    { degreesC: 30, name: "RA-19" },
    { degreesC: 35, name: "RA-20" },
  ] as const;

  for (const leg of RATIO_LEGS) {
    const ratio = capacityRatio(warm.get(leg.degreesC) as ProbeResult, anchor);
    check(
      `${leg.name}: optimumBatteryCapacityAh(${leg.degreesC} °C) / (${ANCHOR_DEGREES_C} °C) === 1 ` +
        `within ${RATIO_RELATIVE_TOLERANCE} relative (the hold was APPLIED, not merely reported)`,
      ratio !== null && Math.abs(ratio - 1) <= RATIO_RELATIVE_TOLERANCE,
      ratio === null
        ? `optimumBatteryCapacityAh not a usable number on the ${leg.degreesC} °C or ` +
          `${ANCHOR_DEGREES_C} °C response; ${slice(anchor)}`
        : `ratio ${ratio} vs expected 1 (a Worker still applying the old warm-side credit ` +
          `would land near 0.97 or 0.95)`,
    );
  }

  if (failures.length > 0) bail();
  console.log(
    "\n[§8.A] all EBATT-462 + EBATT-489 DCSC temperature assertions passed.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
