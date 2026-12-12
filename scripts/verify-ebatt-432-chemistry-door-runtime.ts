/**
 * EBATT-432 §8.A runtime acceptance (Sprint 5) — IEEE 485 chemistry-door gate.
 *
 * WHAT THIS PROVES, AND WHAT IT MUST NEVER BE REPORTED AS PROVING.
 * Sprints 2-4 retyped the IEEE 485 engine, its three lookup tables and
 * `applySubHourFloor` from `string` to the `IEEE485BatteryType` union, and made
 * `getTableKtFactor` throw a named error instead of returning a silent `1.0`.
 * Every one of those changes sits on the live sizing path, and vitest MOCKS the
 * Workers runtime — `.claude/rules/quality-gates.md` treats mock-green as
 * not-done (the Design Studio drawings-500, #304, passed every mock and 500'd on
 * the deployed Worker). So this probe asserts, against a REAL Workers preview,
 * that the customer-visible surface is UNCHANGED.
 *
 * NO LEG BELOW EXERCISES THE DEFECT. #715 is LATENT: no production path can
 * deliver an unknown chemistry to `getTableKtFactor`, so there is nothing here
 * that reaches its fallback. This probe does NOT exercise `getTableKtFactor`'s
 * throw, does NOT exercise `buildDutyCyclePeriods` (zero production callers) and
 * does NOT demonstrate the compile-time fence — those are Sprint 4 artefacts,
 * proven by vitest and `tsc --noEmit`. Reporting RA-1..RA-6 as coverage of #715
 * would be a misreport (spec §8.A closing paragraph).
 *
 *   RA-1..RA-4 — invariance. One 60-minute duty cycle per chemistry, asserting
 *     the same `worstCaseKt` and `requiredCellCapacity` the shipped, green pins
 *     assert. A VRLA-only probe would not prove the table retype left the other
 *     three chemistries alone.
 *   RA-5 — the public door. `batteryType: "VRLA"` (uppercase drift) must be
 *     rejected by Zod at route.ts:97-98 with a 400 `validation_error`, before
 *     the engine is entered. This is the leg that proves #715's LATENT
 *     classification against the deployed edge rather than by source-reading.
 *   RA-6 — the customer-visible half of §2.4. Sprint 3 retyped
 *     `applySubHourFloor`; this leg proves the EBATT-419 disclosure still fires
 *     on a 30-minute VRLA cycle.
 *
 * EXPECTED VALUES ARE NOT RE-DERIVED HERE. Every Kt and Ah literal below is the
 * same literal the green `src/__tests__/calculations/ieee485-characterization-
 * matrix.test.ts` MATRIX asserts. If the edge disagrees with one of them, that
 * is a FINDING — the pins and the deployed Worker have diverged, which is
 * exactly what this gate exists to catch. Do NOT edit an expected literal to
 * match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:98-107)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`. Do
 * NOT copy the `power: 500` literal from
 * scripts/verify-ebatt-363-anon-quota-runtime.ts:57 — that probe asserts status
 * codes only, so a 1000x-inflated load costs it nothing and would invalidate
 * every Ah assertion here (spec §5 Sprint 5).
 *
 * `agingFactor` is deliberately OMITTED from every body. The MATRIX rows carry
 * the CHEMISTRY-DEFAULT aging factors (vrla 1.25, vla 1.25, nicad 1.2 —
 * matrix.test.ts:112-113), so sending an override would change those expected Ah
 * values. Lithium now sizes through LFP-1, which uses its own end-of-life
 * fraction rather than `agingFactor`. Do not "enrich" these bodies.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts:93-106 runs the CORS check only when Origin is present).
 * The route is authenticateRequestAllowAnon (route.ts:39), so a cookie-free POST
 * is served and metered rather than 401'd.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, appended immediately after the
 * EBATT-418 step — which already sits after the preview start and the local D1
 * migration, this probe's only ordering constraint.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-chemistry-door
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-432-chemistry-door-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/**
 * One continuous 500 W DC load held for `durationMinutes`, in wire form, plus
 * the §8.A envelope. `current` is display-only; the engine recomputes it from
 * `power`, and it is kept only for fidelity with the merged fixtures.
 *
 * `batteryType` is typed `string`, NOT `IEEE485BatteryType`: RA-5 sends "VRLA"
 * on purpose to prove the wire-level door still rejects it, and narrowing this
 * parameter to the union would make that leg unwritable. This is a wire payload
 * being handed to `JSON.stringify`, not a typed call into the engine.
 */
function makeBody(
  batteryType: string,
  durationMinutes: number,
  description: string,
) {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 10.416667,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description,
      },
    ],
    batteryType,
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
}

const SIXTY_MIN = "Continuous 60 min load";

/** matrix.test.ts:109 — EBATT-448: ["vrla", 60, 25, 1.15, 0.4879, 31] (was 0.822/19) */
const EXPECTED_VRLA_KT = 0.4879;
const EXPECTED_VRLA_AH = 31;
/**
 * matrix.test.ts:114 — EBATT-804 Sprint 4: ["vla", 60, 25, 1.15, 0.3468333, 44]
 * (was 0.833/18 before `vla` joined `FLOORED_CHEMISTRIES` and took its own OPzS
 * envelope).
 */
const EXPECTED_VLA_KT = 0.3468333;
const EXPECTED_VLA_AH = 44;
/**
 * EBATT-912 Sprint 3 — lithium is sized by LFP-1, so its 60-min neutral Kt is 1
 * and 10.4167 x 1.15 / 0.76 = 15.76 -> 16 Ah (was 0.96 / 14).
 */
const EXPECTED_LITHIUM_KT = 1.0;
const EXPECTED_LITHIUM_AH = 16;
/** matrix.test.ts:118 — ["nicad", 60, 25, 1.15, 0.88, 17] */
const EXPECTED_NICAD_KT = 0.88;
const EXPECTED_NICAD_AH = 17;
/** matrix.test.ts:108 — ["vrla", 30, 25, 1.15, 0.2955, 26], floored; was 11 Ah. */
const EXPECTED_SUB_HOUR_AH = 26;

/**
 * Absolute tolerance for `worstCaseKt`, because §8.A specifies "≈".
 *
 * This is NOT the `toBeCloseTo(expectedKt, 6)` the MATRIX uses — that is a
 * decimal-places check on a different comparison. 1e-4 is a deliberately loose
 * absolute bound chosen so JSON round-tripping and any future 7th-decimal
 * refinement cannot turn this gate red, while still separating every expected
 * value here from its neighbours by three orders of magnitude. It is a
 * float-noise guard, not a precision claim.
 */
const KT_TOLERANCE = 1e-4;

/**
 * Byte-identical to `SUB_HOUR_FLOOR_NOTE`
 * (search: `export const SUB_HOUR_FLOOR_NOTE` in
 * src/lib/calculations/server/tables/kt-floor-lead-acid.ts). It cannot
 * be imported: that module is `import "server-only"`, whose default export
 * condition throws outside a react-server condition, and a plain tsx process has
 * no `vi.mock("server-only")` equivalent. Spec §8.A asks for the import; that
 * instruction is not implementable, so drift is pinned instead by
 * `src/__tests__/scripts/ieee485-floor-notice-surface-guard.test.ts`, which
 * compares this file's text against the imported constant — keep this literal on
 * ONE line or that pin goes red.
 */
const EXPECTED_FLOOR_NOTE =
  "Conservative envelope bound applied: for VRLA duty cycle periods keyed under 480 minutes from the end of the governing section this battery was sized on (the t-to-section-end column of the duty cycle table, not the end of your duty cycle), the capacity rating factor has been capped at a bound read from a conservative envelope over the measured manufacturer catalogue discharge series, which raises or lowers the required capacity depending on the shape of the duty cycle. That bound is at or below the shipped catalogue factor at every point under 480 minutes, and the two agree exactly at 480 minutes, so periods keyed under that anchor are no longer capped at the same values as before. The shipped sub-hour factors are not supported by that catalogue data. This bound is an interim conservative bound ratified by ADR-016 (ruling l.i); it is not a cell-specific manufacturer value.";

interface ProbeResult {
  status: number;
  body: unknown;
}

/**
 * One cookie-free POST. No leg sends a Cookie header and none threads another's
 * Set-Cookie, so each of the six mints its OWN anon id and consumes 1 of that
 * id's own 3 free uses (anon-calc-quota.ts:44, `ieee485: 3`) — six fresh ids,
 * one use each. That is why six legs cannot 429 one another or starve the
 * sibling anon-quota step, and why a 429 here would mean the probe is misbuilt
 * rather than the quota being tight.
 */
async function post(body: unknown): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    // Stays at the default retries: 0. This POST consumes anon quota, so a
    // retry would burn a second free use of the same id and could turn a 200
    // into a 429 — the one status the RA-1..RA-4/RA-6 legs must never see.
    { label: "§8.A EBATT-432 chemistry-door POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }` (route.ts:137-144). */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

/** `complianceNotes` as a string array, or [] when the field is absent/malformed. */
function notesOf(result: Record<string, unknown>): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
}

/** `error.type` off the apiError envelope (response.ts:83-89), or "" if absent. */
function errorTypeOf(r: ProbeResult): string {
  const err = (r.body as { error?: { type?: unknown } })?.error;
  return typeof err?.type === "string" ? err.type : "";
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** `worstCaseKt` within KT_TOLERANCE of the pinned value, and actually a number. */
function ktClose(actual: unknown, expected: number): boolean {
  return typeof actual === "number" && Math.abs(actual - expected) < KT_TOLERANCE;
}

/**
 * One invariance leg (RA-1..RA-4). If the edge disagrees with `expectedKt` or
 * `expectedAh`, that is a FINDING — the green MATRIX pins and the deployed
 * Worker have diverged. Do NOT edit an expected literal to match the edge; the
 * one probe-side cause worth checking first is `agingFactor` having leaked into
 * `makeBody`, which would move every Ah value.
 */
async function invarianceLeg(
  label: string,
  chemistry: string,
  expectedKt: number,
  expectedAh: number,
): Promise<Record<string, unknown>> {
  const res = await post(makeBody(chemistry, 60, SIXTY_MIN));
  const result = resultOf(res);

  // Strict equality with 200, NOT "2xx" and NOT "< 500". A 429 means the anon
  // quota engaged and the sizing arithmetic never ran, so a loose check would
  // pass while proving nothing about the numbers below.
  check(
    `${label} ${chemistry} @ 60 min status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    res.status === 200,
    slice(res),
  );
  check(
    `${label} ${chemistry} result.worstCaseKt ≈ ${expectedKt} (matrix pin; a miss is a FINDING, not a wrong expectation)`,
    ktClose(result.worstCaseKt, expectedKt),
    `got ${JSON.stringify(result.worstCaseKt)}; ${slice(res)}`,
  );
  check(
    `${label} ${chemistry} result.requiredCellCapacity === ${expectedAh} (matrix pin; a miss is a FINDING)`,
    result.requiredCellCapacity === expectedAh,
    `got ${JSON.stringify(result.requiredCellCapacity)}; ${slice(res)}`,
  );
  return result;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-432 IEEE 485 chemistry-door invariance against ${BASE_URL}`,
  );

  // ---- RA-1..RA-4: the four shipped chemistries are untouched. ----
  const vrla = await invarianceLeg(
    "RA-1",
    "vrla",
    EXPECTED_VRLA_KT,
    EXPECTED_VRLA_AH,
  );
  // Only RA-1 asserts this: post-flip, the widened `[5,480]` envelope band
  // now governs at 60 minutes too (SPEC §3.1 — envelope 0.4879 < shipped
  // table 0.8220000 at t=60), so `capNotLift` fires and the floor is applied
  // for a single-period 60-minute VRLA cycle.
  check(
    `RA-1 vrla @ 60 min result.subHourFloorApplied === true (widened [5,480] envelope band floors 60 min)`,
    vrla.subHourFloorApplied === true,
    `got ${JSON.stringify(vrla.subHourFloorApplied)}`,
  );

  const vla = await invarianceLeg(
    "RA-2",
    "vla",
    EXPECTED_VLA_KT,
    EXPECTED_VLA_AH,
  );
  // EBATT-804: the chemistry gate now discriminates the VLA curve from the
  // VRLA one. If `vla` were still (or again) resolving the VRLA-derived
  // aggregate, the @60 Kt would be 0.4879, not the OPzS cell 0.3468333.
  check(
    "RA-2 vla @ 60 min Kt is NOT the VRLA aggregate 0.4879 (EBATT-804: vla resolves its own OPzS envelope)",
    typeof vla.worstCaseKt === "number" &&
      Math.abs(vla.worstCaseKt - 0.4879) > 1e-6,
    `got ${JSON.stringify(vla.worstCaseKt)}`,
  );
  await invarianceLeg(
    "RA-3",
    "lithium",
    EXPECTED_LITHIUM_KT,
    EXPECTED_LITHIUM_AH,
  );
  await invarianceLeg("RA-4", "nicad", EXPECTED_NICAD_KT, EXPECTED_NICAD_AH);

  // ---- RA-5: the public door still rejects a drifted key. ----
  // This leg is a FINDING-DETECTOR, not a happy-path check. #715 is classified
  // LATENT precisely because Zod rejects an unknown chemistry at route.ts:97-98
  // before the engine is entered. A 500 here means the door stopped validating
  // and the drifted key reached the engine — the severity assessment would be
  // wrong. STOP and escalate with the response body; do NOT weaken these
  // assertions to make the gate green.
  const drift = await post(makeBody("VRLA", 60, SIXTY_MIN));
  check(
    `RA-5 uppercase-drift "VRLA" status === 400 (Zod rejects at the door, before the engine)`,
    drift.status === 400,
    slice(drift),
  );
  // Asserted separately from the === 400 above so a regression is NAMED rather
  // than reported only as "400 !== 500". §8.A requires both explicitly.
  check(
    `RA-5 uppercase-drift status !== 500 (a 500 means the door stopped validating — #715's LATENT classification would be WRONG)`,
    drift.status !== 500,
    slice(drift),
  );
  check(
    `RA-5 uppercase-drift status !== 200 (a 200 means the drifted key was ACCEPTED and sized)`,
    drift.status !== 200,
    slice(drift),
  );
  check(
    `RA-5 uppercase-drift error.type === "validation_error" (response.ts:71-96 maps it to 400)`,
    errorTypeOf(drift) === "validation_error",
    `got ${JSON.stringify(errorTypeOf(drift))}; ${slice(drift)}`,
  );

  // ---- RA-6: the sub-hour floor disclosure still reaches the wire. ----
  const subHour = await post(
    makeBody("vrla", 30, "Continuous 30 min load"),
  );
  const subHourResult = resultOf(subHour);
  const subHourNotes = notesOf(subHourResult);

  check(
    `RA-6 vrla @ 30 min status === 200 (not 500, and not 429 — a 429 means the arithmetic never ran)`,
    subHour.status === 200,
    slice(subHour),
  );
  check(
    `RA-6 sub-hour result.subHourFloorApplied === true`,
    subHourResult.subHourFloorApplied === true,
    `got ${JSON.stringify(subHourResult.subHourFloorApplied)}`,
  );
  check(
    `RA-6 sub-hour result.requiredCellCapacity === ${EXPECTED_SUB_HOUR_AH} (floored; matrix pin, was 11 Ah pre-floor)`,
    subHourResult.requiredCellCapacity === EXPECTED_SUB_HOUR_AH,
    `got ${JSON.stringify(subHourResult.requiredCellCapacity)}; ${slice(subHour)}`,
  );
  // Exact string equality against SOME element, not a substring match on the
  // joined array: a truncated or reworded note must fail, and a note that is
  // merely a prefix of the shipped one must not pass.
  check(
    `RA-6 sub-hour result.complianceNotes contains the floor disclosure verbatim as an array element`,
    subHourNotes.includes(EXPECTED_FLOOR_NOTE),
    `notes=${JSON.stringify(subHourNotes).slice(0, 400)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-432 chemistry-door invariance assertions passed.",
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
