/**
 * EBATT-457 §8.A runtime acceptance (Sprint 5, FINAL) — the maxDOD warning
 * (ADR-018 (b.11)) on a real Workers preview: it fires on a deep duty cycle
 * (RA-1), the pinned production case still does not warn (RA-2), the warning
 * makes no IEEE 485 claim (RA-3), `maxDOD` stays OUT of the sizing arithmetic
 * (RA-4), and the §3.11 clause correction reached the live taxonomy (RA-5).
 *
 * `result` is TOP-LEVEL, NOT under `data`. `power` is KILOWATTS (500 W ->
 * `power: 0.5`). The route allows anonymous callers — no auth setup needed.
 *
 * RA-4 MUST run at exactly 480 minutes. It is the ONLY tabulated duration
 * where `CAPACITY_RATING_FACTORS.vrla[480] === CAPACITY_RATING_FACTORS.vla[480]`
 * (both 1.0 — `tables/kt-factors.ts:12-15`); every other tabulated duration has
 * vrla/vla Kt values that differ, which would fail requiredCellCapacity
 * equality for reasons that have nothing to do with maxDOD. Do NOT change this
 * duration to "simplify" the leg — see plan §2.1 (docs/plans/EBATT-457-Sprint5-
 * implementation-plan.md). This is the one leg that catches a builder who
 * wired maxDOD into the sizing arithmetic; it must never be weakened.
 *
 * RA-1/RA-2's expected values (115 Ah/72.5% warning, 120 Ah/no warning) were
 * observed directly off `calculateIEEE485BatterySize` this dispatch (scoped
 * vitest run against the source, margin 1.10 vs 1.15, vrla, 480 min, 25°C) —
 * not merely hand-derived. They are re-asserted here against the live HTTP
 * surface, not re-derived.
 *
 * RA-5 asserts Sprint 4's AS-BUILT taxonomy, which differs from what §8.A
 * anticipated: End-of-Discharge Voltage's `ieeeRef` was dropped entirely
 * (rather than recited under §6.2.2), and Temperature Coefficient cites
 * §6.3.2 (not §6.2.2) — see plan §2.2 (`src/lib/batteries/taxonomy.ts:518-528,
 * 555`). RA-5 is a positive-and-negative pair: both terms must be PRESENT
 * (non-vacuity) before their ieeeRef values are asserted, mirroring
 * `verify-ebatt-418-clause-citation-runtime.ts:294-312`.
 *
 * `MAX_DOD_WARNING_PREFIX` is held here as a local string literal — a runtime
 * probe must not import the server-only depth-of-discharge module.
 *
 * Prereqs:
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-maxdod-warning
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed (each failure
 * prints the status + a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_URL_PATH = "/api/v1/calculate/ieee485";
const TAXONOMY_URL_PATH = "/api/v1/taxonomy";

/** Local literal — a runtime probe must not import the server-only module. */
const MAX_DOD_WARNING_PREFIX = "Depth of discharge exceeds the rated maximum";

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST/GET. Retries stay at the default 0. */
async function call(
  path: string,
  init: RequestInit,
  label: string,
): Promise<ProbeResult> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    label: `§8.A EBATT-457 maxDOD warning ${label}`,
  });
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body: parsed };
}

/** 480 min, 500 W (0.5 kW), 48 V, 25°C — varying only battery type + margin. */
function makeCalcBody(
  batteryType: "vrla" | "vla",
  designMargin: number,
): unknown {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 500 / 48,
        startTime: 0,
        endTime: 480,
        duration: 480,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "Continuous 480 min load",
      },
    ],
    batteryType,
    temperature: 25,
    designMargin,
    systemVoltage: 48,
  };
}

async function postCalc(
  batteryType: "vrla" | "vla",
  designMargin: number,
  label: string,
): Promise<ProbeResult> {
  return call(
    CALC_URL_PATH,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeCalcBody(batteryType, designMargin)),
    },
    label,
  );
}

/** `result` is TOP-LEVEL, not nested under `data`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<
    string,
    unknown
  >;
}

function warningsOf(result: Record<string, unknown>): string[] {
  const warnings = result.warnings;
  return Array.isArray(warnings) ? warnings.map((w) => String(w)) : [];
}

interface TaxonomyTerm {
  canonical?: unknown;
  ieeeRef?: unknown;
}
function taxonomyTermsOf(r: ProbeResult): TaxonomyTerm[] {
  const result = (r.body as { result?: { terms?: unknown } })?.result;
  return Array.isArray(result?.terms) ? (result!.terms as TaxonomyTerm[]) : [];
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-457 maxDOD warning fires on a deep duty cycle, stays out of sizing, and the §3.11 clause fix reached the live taxonomy, against ${BASE_URL}`,
  );

  // ---- RA-0: production body sane before any absence check depends on it ----
  console.log("\n--- RA-0: non-vacuity stop signal (production body, vrla, 480 min, margin 1.15) ---");
  const ra0 = await postCalc("vrla", 1.15, "RA-0 production body");
  const ra0Result = resultOf(ra0);
  const ra0StatusOk = ra0.status === 200;
  const ra0CapacityOk = typeof ra0Result.requiredCellCapacity === "number" && Number.isFinite(ra0Result.requiredCellCapacity);
  const ra0WarningsOk = Array.isArray(ra0Result.warnings);
  check("RA-0a status === 200", ra0StatusOk, slice(ra0));
  check(
    "RA-0b requiredCellCapacity is a finite number",
    ra0CapacityOk,
    `got ${JSON.stringify(ra0Result.requiredCellCapacity)}; ${slice(ra0)}`,
  );
  check("RA-0c warnings is an array", ra0WarningsOk, `got ${JSON.stringify(ra0Result.warnings)}; ${slice(ra0)}`);
  if (!ra0StatusOk || !ra0CapacityOk || !ra0WarningsOk) {
    console.error(
      "\n[§8.A] FAILED: RA-0 non-vacuity stop signal did not hold — every later leg reads `warnings`/`requiredCellCapacity` off this same route, so a 500 or a missing key must not be allowed to satisfy a later absence/equality check. Aborting the remaining legs.",
    );
    console.error(`[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }

  // ---- RA-1: deep duty cycle (margin 1.10) warns ----
  console.log("\n--- RA-1: margin 1.10, vrla, 480 min — the maxDOD warning fires ---");
  const ra1 = await postCalc("vrla", 1.1, "RA-1 margin 1.10");
  const ra1Result = resultOf(ra1);
  const ra1Warnings = warningsOf(ra1Result);
  const ra1Matches = ra1Warnings.filter((w) => w.startsWith(MAX_DOD_WARNING_PREFIX));
  check("RA-1a status === 200", ra1.status === 200, slice(ra1));
  check(
    "RA-1b exactly one warning starts with MAX_DOD_WARNING_PREFIX",
    ra1Matches.length === 1,
    `warnings=${JSON.stringify(ra1Warnings)}; ${slice(ra1)}`,
  );
  const ra1Warning = ra1Matches[0] ?? "";
  const ra1PctMatch = ra1Warning.match(/achieved ([\d.]+)%, rated ([\d.]+)%/);
  check(
    "RA-1c warning names achieved and rated percentages that parse",
    ra1PctMatch !== null &&
      Number.isFinite(Number(ra1PctMatch[1])) &&
      Number.isFinite(Number(ra1PctMatch[2])),
    `warning=${JSON.stringify(ra1Warning)}`,
  );
  check(
    "RA-1d rated reads 70.0%",
    ra1PctMatch !== null && ra1PctMatch[2] === "70.0",
    `warning=${JSON.stringify(ra1Warning)}`,
  );

  // ---- RA-2: pinned production case (margin 1.15) does not warn ----
  console.log("\n--- RA-2: margin 1.15, vrla, 480 min — the pinned production case does not warn ---");
  const ra2 = await postCalc("vrla", 1.15, "RA-2 margin 1.15 (production)");
  const ra2Result = resultOf(ra2);
  const ra2Warnings = warningsOf(ra2Result);
  check("RA-2a status === 200", ra2.status === 200, slice(ra2));
  check(
    "RA-2b requiredCellCapacity === 120 (69.4% vs 70% rated — plan §2.4)",
    ra2Result.requiredCellCapacity === 120,
    `got ${JSON.stringify(ra2Result.requiredCellCapacity)}; ${slice(ra2)}`,
  );
  check(
    "RA-2c no warning starts with MAX_DOD_WARNING_PREFIX",
    !ra2Warnings.some((w) => w.startsWith(MAX_DOD_WARNING_PREFIX)),
    `warnings=${JSON.stringify(ra2Warnings)}; ${slice(ra2)}`,
  );

  // ---- RA-3: the warning makes no IEEE 485 claim ----
  console.log("\n--- RA-3: RA-1's captured warning names no standard/clause/method ---");
  const forbidden = ["IEEE 485", "Section", "§"];
  for (const token of forbidden) {
    check(
      `RA-3 warning does not contain ${JSON.stringify(token)}`,
      !ra1Warning.includes(token),
      `warning=${JSON.stringify(ra1Warning)}`,
    );
  }
  check(
    "RA-3 warning does not contain 'Peukert' (case-insensitive)",
    !/peukert/i.test(ra1Warning),
    `warning=${JSON.stringify(ra1Warning)}`,
  );

  // ---- RA-4: maxDOD stays OUT of the sizing arithmetic ----
  // MUST run at 480 min — the ONLY tabulated duration where
  // CAPACITY_RATING_FACTORS.vrla[480] === CAPACITY_RATING_FACTORS.vla[480]
  // (both 1.0, tables/kt-factors.ts:12-15). vrla/vla maxDOD differ (0.7 vs
  // 0.8) but neither reaches requiredCellCapacity (ADR-018 (b.11)); every
  // OTHER tabulated duration has vrla/vla Kt values that differ, which would
  // fail this equality for reasons unrelated to maxDOD. Do not retune this
  // duration — see plan §2.1 / §5 (anti-squeeze rule, this leg may never be
  // touched).
  console.log(
    "\n--- RA-4: vrla vs vla, 480 min, margin 1.15 — maxDOD (0.7 vs 0.8) does not move requiredCellCapacity ---",
  );
  const ra4Vrla = await postCalc("vrla", 1.15, "RA-4 vrla 480 min");
  const ra4Vla = await postCalc("vla", 1.15, "RA-4 vla 480 min");
  const ra4VrlaResult = resultOf(ra4Vrla);
  const ra4VlaResult = resultOf(ra4Vla);
  const ra4VrlaCapacity = ra4VrlaResult.requiredCellCapacity;
  const ra4VlaCapacity = ra4VlaResult.requiredCellCapacity;
  const ra4VrlaFinite = typeof ra4VrlaCapacity === "number" && Number.isFinite(ra4VrlaCapacity) && ra4VrlaCapacity > 0;
  const ra4VlaFinite = typeof ra4VlaCapacity === "number" && Number.isFinite(ra4VlaCapacity) && ra4VlaCapacity > 0;
  check("RA-4a status === 200 (vrla)", ra4Vrla.status === 200, slice(ra4Vrla));
  check("RA-4b status === 200 (vla)", ra4Vla.status === 200, slice(ra4Vla));
  check(
    "RA-4c vrla requiredCellCapacity is a finite number > 0",
    ra4VrlaFinite,
    `got ${JSON.stringify(ra4VrlaCapacity)}; ${slice(ra4Vrla)}`,
  );
  check(
    "RA-4d vla requiredCellCapacity is a finite number > 0",
    ra4VlaFinite,
    `got ${JSON.stringify(ra4VlaCapacity)}; ${slice(ra4Vla)}`,
  );
  check(
    "RA-4e vrla and vla requiredCellCapacity are equal (maxDOD not wired into sizing)",
    ra4VrlaFinite && ra4VlaFinite && ra4VrlaCapacity === ra4VlaCapacity,
    `vrla=${JSON.stringify(ra4VrlaCapacity)} vla=${JSON.stringify(ra4VlaCapacity)}`,
  );

  // ---- RA-5: the §3.11 clause correction reached the live taxonomy ----
  console.log("\n--- RA-5: GET /api/v1/taxonomy — EODV/Temperature Coefficient as-built (Sprint 4) ---");
  const ra5 = await call(TAXONOMY_URL_PATH, { method: "GET" }, "RA-5 GET taxonomy");
  const ra5Terms = taxonomyTermsOf(ra5);
  const eodv = ra5Terms.find((t) => t.canonical === "End-of-Discharge Voltage");
  const tempCoeff = ra5Terms.find((t) => t.canonical === "Temperature Coefficient");
  check("RA-5a status === 200", ra5.status === 200, slice(ra5));
  check(
    "RA-5b End-of-Discharge Voltage term is present (non-vacuity)",
    eodv !== undefined,
    `terms=${JSON.stringify(ra5Terms.map((t) => t.canonical)).slice(0, 400)}`,
  );
  check(
    "RA-5c Temperature Coefficient term is present (non-vacuity)",
    tempCoeff !== undefined,
    `terms=${JSON.stringify(ra5Terms.map((t) => t.canonical)).slice(0, 400)}`,
  );
  check(
    "RA-5d End-of-Discharge Voltage has no ieeeRef (misattribution dropped, ADR-017 §3.11.1)",
    eodv !== undefined && eodv.ieeeRef === undefined,
    `ieeeRef=${JSON.stringify(eodv?.ieeeRef)}`,
  );
  check(
    "RA-5e Temperature Coefficient ieeeRef === 'IEEE 485-2020 §6.3.2'",
    tempCoeff !== undefined && tempCoeff.ieeeRef === "IEEE 485-2020 §6.3.2",
    `ieeeRef=${JSON.stringify(tempCoeff?.ieeeRef)}`,
  );
  check(
    "RA-5f neither term's ieeeRef contains §5.2 or §5.3",
    [eodv?.ieeeRef, tempCoeff?.ieeeRef].every(
      (ref) => typeof ref !== "string" || (!ref.includes("§5.2") && !ref.includes("§5.3")),
    ),
    `eodv.ieeeRef=${JSON.stringify(eodv?.ieeeRef)} tempCoeff.ieeeRef=${JSON.stringify(tempCoeff?.ieeeRef)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-457 maxDOD warning assertions passed.");
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it so the failure is a labelled [§8.A] line and a deterministic exit
// 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
