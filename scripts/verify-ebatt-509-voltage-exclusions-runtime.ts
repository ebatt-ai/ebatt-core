/**
 * EBATT-509 §8.A runtime acceptance — `voltageExclusions` on a real Workers
 * preview.
 *
 * ============================================================================
 * WHAT THIS PROBE PROVES, AND WHAT IT DOES NOT
 * ============================================================================
 *
 * Before this spec, ADR-0008's voltage window dropped whole battery voltages
 * in memory and said nothing: a 30 V VRLA selection against a catalogue of
 * 12 V monoblocs (3 × 12 = 36 V, 20% off) returned `recommendation: null`,
 * `excluded: []` and no explanation. Sprint 2 makes `selectBatteries` emit an
 * aggregated `voltageExclusions` array on all three return paths (early return
 * A, early return B, main return). It is pinned by vitest only, and vitest
 * mocks the Workers runtime — `.claude/rules/quality-gates.md` treats
 * mock-green as not-done (the Design Studio drawings-500, #304, passed every
 * mock and 500'd on the live Worker). These legs are the live-edge evidence.
 *
 * The headline falsifier is RA-1: `result.voltageExclusions` does not exist on
 * the wire before this spec, so a pre-spec deploy fails it outright.
 *
 * NOT proven here: the selection UI (Sprint 3 — this probe is browser-free),
 * and the AI tools, which project explicit fields and do not carry the new
 * one until Sprint 4.
 *
 * ============================================================================
 * WHY THE GUARD LEGS ARE THE LOAD-BEARING HALF
 * ============================================================================
 *
 * RA-1..RA-4 prove the feature fires. RA-5 and RA-6 prove it does not fire
 * where it must not, which is the failure a careless aggregation produces:
 *
 *   - RA-5: at 48 V every known voltage is compatible (24/15/8/4 in series,
 *     all exact). `voltageExclusions` must be PRESENT and EMPTY. A builder that
 *     emitted compatible voltages too would pass RA-1..RA-4 and fail only here.
 *     The leg also fails when the key is ABSENT — it never reads `(v ?? [])`,
 *     which would pass against a pre-spec deploy.
 *   - RA-6: at 7 V nothing is compatible, so the engine returns before D1 is
 *     queried (early return A). It must still explain the window — four
 *     entries — while claiming nothing about a catalogue it never read: every
 *     `droppedCount` 0, every `ranges` empty.
 *
 * Both guards are pure engine output: they cannot be perturbed by what other
 * probes seed into the shared CI D1. Never delete a guard leg to "simplify"
 * this probe.
 *
 * ============================================================================
 * PREREQS — the fixture is load-bearing, and it is REUSED, never re-seeded
 * ============================================================================
 *
 * CI's local D1 has ZERO batteries. `scripts/seed-ebatt-443-eodv-e2e.ts` seeds
 * three 12.0 V / 100 Ah rows with `product_range 'EBATT-443 §8.A'` (two VRLA,
 * one LiFePO4). 12 V monoblocs are exactly what this spec must see DROPPED at
 * 30 V, so no new seed is needed. `FIXTURE` is imported READ-ONLY; the seed is
 * load-bearing for the EBATT-443 gate and must never be modified from here.
 *
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts     # tenant + user + session
 *   npx tsx scripts/seed-ebatt-443-eodv-e2e.ts    # the battery fixtures
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-509-voltage-exclusions-runtime.ts
 *
 * Why 34 V: 12 V must be OUT and something else IN, or early return A fires
 * and the catalogue is never read. At 34 V: 2 V → 17 × 2 = 34 (0%) and 3.2 V →
 * 11 × 3.2 = 35.2 (3.5%) are in; 6 V → 6 × 6 = 36 (5.9%) and 12 V → 3 × 12 =
 * 36 (5.9%) are out. The 2 V and 3.2 V rows are VLA and lithium, so a VRLA
 * request has no compatible candidate: `getBatteries` runs, the fixture's 12 V
 * rows are fetched, then dropped, and early return B fires.
 * `FIXTURE.request.requiredCapacityAh` is 100, which keeps the 100 Ah rows
 * inside the query's capacity band.
 *
 * `FIXTURE.request.systemVoltage` is 48, so every leg OVERRIDES it.
 *
 * Shared-D1 caveat (RA-2, RA-3): every battery-inserting CI seed inserts 12 V
 * rows only, so at 30 V all of them are voltage-dropped. RA-2 therefore asserts
 * a LOWER bound on `droppedCount`, and RA-3's `recommendation === null` holds
 * only while no 2/3.2 V VRLA row is seeded into the shared D1. On a developer
 * machine that has run `scripts/import-batteries.ts`, the real catalogue can
 * put the request on the main path and RA-3 can legitimately fail. EBATT-990
 * migration 0136 now seeds 6 V and 12 V VRLA rows, so the probe asks 34 V:
 * 2 V (17 x 2 = 34) and 3.2 V (11 x 3.2 = 35.2) are inside the window but have
 * no VRLA rows, while 6 V and 12 V (6 or 3 in series = 36 V, 5.9%) are dropped.
 * That keeps early return B under test with the real catalogue.
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts` runs the CORS check only
 * when `Origin` is present and 403s a disallowed one; with no Origin and no
 * cookie the answer is 401. RA-7 asserts 401-not-500, so an Origin header would
 * muddy exactly the status it reads. Node's `fetch` sends no Origin.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { FIXTURE } from "./seed-ebatt-443-eodv-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** Lowercase header name, per verify-candidate-cards-runtime.ts:38. */
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** 12 V is outside the window here; the inside voltages have no VRLA rows. */
const SYSTEM_VOLTAGE_DROPS_12V = 34;
/** Every known voltage is an exact fit (24/15/8/4 in series). */
const SYSTEM_VOLTAGE_ALL_COMPATIBLE = 48;
/** No known voltage fits — early return A, before the D1 query. */
const SYSTEM_VOLTAGE_NONE_COMPATIBLE = 7;
/** `DEFAULT_BATTERY_VOLTAGES` has four entries (2, 3.2, 6, 12). */
const KNOWN_VOLTAGE_COUNT = 4;

/** The fixture's battery voltage. All three seeded rows are 12.0 V monoblocs. */
const FIXTURE_VOLTAGE = 12;
/** 3 × 12 = 36 V at 34 V — outside the ±5% window. */
const SERIES_AT_DROP = 3;
const REALISED_AT_DROP = 36;
const DEVIATION_AT_DROP = (Math.abs(REALISED_AT_DROP - SYSTEM_VOLTAGE_DROPS_12V) / SYSTEM_VOLTAGE_DROPS_12V) * 100;
/** Two VRLA rows in the fixture; other CI seeds can only raise the count. */
const MIN_DROPPED_AT_30 = 2;
/** `product_range` of every fixture row (`seed-ebatt-443-eodv-e2e.ts:195-201`). */
const FIXTURE_RANGE = "EBATT-443 §8.A";

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One selection POST. Cookie omitted only by RA-7 (the 401 leg). */
async function post(
  body: Record<string, unknown>,
  label: string,
  opts?: { cookie?: false },
): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0 — selection is a
  // read, but a retry would double the log noise for no diagnostic gain.
  const res = await probeFetch(
    `${BASE_URL}${SELECT_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(opts?.cookie === false ? {} : { cookie: COOKIE }),
      },
      body: JSON.stringify(body),
    },
    { label },
  );
  return { status: res.status, body: parseJson(res.text) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-JSON body is itself an assertion failure surface below.
    return null;
  }
}

/** The selection body for one leg. `systemVoltage` is ALWAYS overridden —
 *  `FIXTURE.request.systemVoltage` is 48, which RA-5 uses deliberately and no
 *  other leg may inherit by accident. */
function selectionBody(systemVoltage: number): Record<string, unknown> {
  return {
    ...FIXTURE.request,
    systemVoltage,
    chemistry: "VRLA",
  };
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`
 *  (`src/lib/api/response.ts`). The SELECTION metadata is `result.metadata`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function metadataOf(r: ProbeResult): Record<string, unknown> {
  return ((resultOf(r) as { metadata?: Record<string, unknown> }).metadata ??
    {}) as Record<string, unknown>;
}

function candidatesEvaluated(r: ProbeResult): number {
  const n = metadataOf(r).candidatesEvaluated;
  return typeof n === "number" ? n : -1;
}

interface ExclusionEntry {
  batteryVoltage?: unknown;
  seriesCount?: unknown;
  realisedVoltage?: unknown;
  deviationPercent?: unknown;
  droppedCount?: unknown;
  ranges?: unknown;
  reason?: unknown;
}

/** `result.voltageExclusions` AS SENT — `undefined` when the key is absent.
 *  Deliberately not defaulted to `[]`: an absent key must fail RA-5. */
function exclusionsOf(r: ProbeResult): ExclusionEntry[] | undefined {
  const v = resultOf(r).voltageExclusions;
  return Array.isArray(v) ? (v as ExclusionEntry[]) : undefined;
}

/** JSON round-trips these exactly, but an epsilon costs nothing and removes the
 *  whole float-representation class of false reds. */
function near(value: unknown, expected: number): boolean {
  return typeof value === "number" && Math.abs(value - expected) < 1e-9;
}

/** The 12 V entry at 30 V, or `undefined` when the engine did not emit it. */
function twelveVoltEntry(r: ProbeResult): ExclusionEntry | undefined {
  return exclusionsOf(r)?.find(
    (e) =>
      near(e.batteryVoltage, FIXTURE_VOLTAGE) &&
      e.seriesCount === SERIES_AT_DROP &&
      near(e.realisedVoltage, REALISED_AT_DROP) &&
      near(e.deviationPercent, DEVIATION_AT_DROP),
  );
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 500)}`;
}

/** The one failure mode a green run must never hide. */
const NOT_SEEDED =
  "the EBATT-443 battery fixture is not in the local D1 — run " +
  "`npm run seed:ebatt-443-eodv` (CI's D1 has NO batteries until it does, and " +
  "the dropped-count assertions below would pass vacuously against an empty catalogue)";

/** RA-0..RA-4: one 30 V POST, the feature firing on early return B. */
async function checkDropsTwelveVolt(): Promise<void> {
  const at30 = await post(
    selectionBody(SYSTEM_VOLTAGE_DROPS_12V),
    `§8.A EBATT-509 RA-0..RA-4 (VRLA at ${SYSTEM_VOLTAGE_DROPS_12V} V) POST`,
  );

  check(
    `RA-0 status === 200 and metadata.candidatesEvaluated > 0 at ${SYSTEM_VOLTAGE_DROPS_12V} V (the non-vacuity precondition: without the fixture the catalogue legs below are empty)`,
    at30.status === 200 && candidatesEvaluated(at30) > 0,
    `metadata.candidatesEvaluated === ${candidatesEvaluated(at30)} — ${NOT_SEEDED}; ${slice(at30)}`,
  );

  const entry = twelveVoltEntry(at30);
  check(
    `RA-1 result.voltageExclusions has the ${FIXTURE_VOLTAGE} V entry: ${SERIES_AT_DROP} in series, ${REALISED_AT_DROP} V realised, ${DEVIATION_AT_DROP}% off — THE FALSIFIER: this field does not exist before EBATT-509`,
    entry !== undefined,
    `voltageExclusions = ${JSON.stringify(resultOf(at30).voltageExclusions)}; ${slice(at30)}`,
  );

  const dropped = entry?.droppedCount;
  const ranges = Array.isArray(entry?.ranges) ? (entry.ranges as unknown[]) : [];
  check(
    `RA-2 that entry's droppedCount >= ${MIN_DROPPED_AT_30} and ranges includes '${FIXTURE_RANGE}' (a lower bound: other probes' 12 V seeds share CI's D1 and can only raise it)`,
    typeof dropped === "number" &&
      dropped >= MIN_DROPPED_AT_30 &&
      ranges.includes(FIXTURE_RANGE),
    `droppedCount = ${JSON.stringify(dropped)}, ranges = ${JSON.stringify(ranges)}. If droppedCount is 0, ${NOT_SEEDED}`,
  );

  const exclusions = exclusionsOf(at30);
  const recommendation = resultOf(at30).recommendation;
  check(
    `RA-3 recommendation === null and voltageExclusions is non-empty at ${SYSTEM_VOLTAGE_DROPS_12V} V — the early-return-B regression: an empty answer that now explains itself`,
    recommendation === null && exclusions !== undefined && exclusions.length > 0,
    `recommendation = ${JSON.stringify(recommendation)?.slice(0, 200)}, voltageExclusions.length = ${exclusions?.length}. ` +
      "A non-null recommendation means a 2/3.2 V VRLA row is seeded into this D1 (shared-D1 risk R4) and the request took the main path",
  );

  const reason = entry?.reason;
  check(
    `RA-4 that entry's reason is a non-empty string naming "${FIXTURE_VOLTAGE}", "${SERIES_AT_DROP}" and "${REALISED_AT_DROP}" — the prose the UI renders verbatim carries the arithmetic`,
    typeof reason === "string" &&
      reason.length > 0 &&
      reason.includes(String(FIXTURE_VOLTAGE)) &&
      reason.includes(String(SERIES_AT_DROP)) &&
      reason.includes(String(REALISED_AT_DROP)),
    `reason = ${JSON.stringify(reason)}`,
  );
}

/** RA-5: the guard — nothing is excluded where every voltage fits. */
async function checkAllCompatible(): Promise<void> {
  const at48 = await post(
    selectionBody(SYSTEM_VOLTAGE_ALL_COMPATIBLE),
    `§8.A EBATT-509 RA-5 (VRLA at ${SYSTEM_VOLTAGE_ALL_COMPATIBLE} V — the guard) POST`,
  );
  const exclusions = exclusionsOf(at48);
  check(
    `RA-5 status === 200 and result.voltageExclusions is PRESENT and EMPTY at ${SYSTEM_VOLTAGE_ALL_COMPATIBLE} V — THE GUARD: every known voltage fits, so an entry here means compatible voltages leak into the list (an absent key fails too)`,
    at48.status === 200 && exclusions !== undefined && exclusions.length === 0,
    `voltageExclusions = ${JSON.stringify(resultOf(at48).voltageExclusions)}; ${slice(at48)}`,
  );
}

/** RA-6: the guard — early return A explains the window, claims no catalogue. */
async function checkNoneCompatible(): Promise<void> {
  const at7 = await post(
    selectionBody(SYSTEM_VOLTAGE_NONE_COMPATIBLE),
    `§8.A EBATT-509 RA-6 (VRLA at ${SYSTEM_VOLTAGE_NONE_COMPATIBLE} V — early return A) POST`,
  );
  const exclusions = exclusionsOf(at7) ?? [];
  const considered = metadataOf(at7).voltageConfigurationsConsidered;
  check(
    `RA-6 status === 200, ${KNOWN_VOLTAGE_COUNT} voltageExclusions entries at ${SYSTEM_VOLTAGE_NONE_COMPATIBLE} V, every one droppedCount 0 and ranges [], and voltageConfigurationsConsidered is [] — THE GUARD: D1 was never queried, so no entry may claim a catalogue fact`,
    at7.status === 200 &&
      exclusions.length === KNOWN_VOLTAGE_COUNT &&
      exclusions.every(
        (e) => e.droppedCount === 0 && Array.isArray(e.ranges) && e.ranges.length === 0,
      ) &&
      Array.isArray(considered) &&
      considered.length === 0,
    `voltageExclusions = ${JSON.stringify(resultOf(at7).voltageExclusions)}, ` +
      `voltageConfigurationsConsidered = ${JSON.stringify(considered)}; ${slice(at7)}`,
  );
}

/** RA-7: the public edge stays a 401. No cookie AND no Origin. */
async function checkUnauthenticated(): Promise<void> {
  const unauth = await post(
    selectionBody(SYSTEM_VOLTAGE_DROPS_12V),
    "§8.A EBATT-509 RA-7 (no cookie, no Origin) POST",
    { cookie: false },
  );
  check(
    "RA-7 status === 401, NOT 500 — authentication rejects before selectBatteries runs, so the new field can never surface as a 500 on the public edge",
    unauth.status === 401,
    slice(unauth),
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-509 voltage exclusions against ${BASE_URL}`);
  console.log(
    "[§8.A] SCOPE: result.voltageExclusions on the wire at 30 V (12 V dropped), " +
      "48 V (nothing dropped) and 7 V (early return A). NOT proven here: the " +
      "selection UI (Sprint 3) or the AI tools (Sprint 4).",
  );

  await checkDropsTwelveVolt();
  await checkAllCompatible();
  await checkNoneCompatible();
  await checkUnauthenticated();

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    `\n[§8.A] all EBATT-509 assertions passed: at ${SYSTEM_VOLTAGE_DROPS_12V} V the ${FIXTURE_VOLTAGE} V fixture rows are ` +
      `reported as dropped (${SERIES_AT_DROP} in series, ${REALISED_AT_DROP} V, ${DEVIATION_AT_DROP}%) with their range; ` +
      `${SYSTEM_VOLTAGE_ALL_COMPATIBLE} V reports nothing; ${SYSTEM_VOLTAGE_NONE_COMPATIBLE} V explains all four voltages ` +
      "without claiming catalogue facts; an unauthenticated POST is 401, not 500.",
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
