/**
 * EBATT-441 §8.A runtime acceptance — the ADR-019 voltage-window Zod boundary.
 *
 * ============================================================================
 * WHAT THIS PROBE PROVES AT SPRINT 3, AND WHAT IT DOES NOT
 * ============================================================================
 *
 * Sprint 3's entire deliverable is an EDGE-BEHAVIOUR CHANGE: the Zod boundary
 * now ACCEPTS four new voltages and REJECTS bodies it previously accepted.
 * `.claude/rules/quality-gates.md` treats mock-green as not-done (the Design
 * Studio drawings-500, #304, passed every vitest mock and 500'd on the live
 * Worker), so that change needs a live-edge leg rather than a source read.
 *
 * LEG RA-S3-3 ASSERTS ACCEPTANCE, NOT EVALUATION. After Sprint 3 the new
 * voltages are validated and then DROPPED — the engine is not wired until
 * Sprint 4, `IEEE485Result` has no `voltageWindow` field yet, and no cell count
 * is re-based. A green run of this probe means "the boundary takes the fields
 * and the ADR-019 (d) reject tier fires", NOT "the voltage window works".
 * Do not read a passing Sprint 3 log as a working feature.
 *
 * SPRINT 4 EXTENDED THESE LEGS, IT DID NOT REWRITE THEM. Deliberately, NO leg
 * asserts the ABSENCE of `voltageWindow` — that is precisely the assertion that
 * would fail the moment the engine starts emitting it.
 *
 * STATE AS OF SPRINT 6 (this paragraph replaces a to-do that had gone stale and
 * was, by then, saying two false things):
 *   - §8.A's RA-1…RA-4 matrix is COMPLETE here. Sprint 4 added the last of it —
 *     `voltageWindow === null` on RA-S3-1 and the `lowerBound` assertions on
 *     RA-S3-3 — so Sprint 6 added NO assertion to this file. Nothing is pending.
 *   - THIS PROBE IS NOW GATED IN CI. Sprint 6 added the
 *     `§8.A ebatt-441 voltage-window runtime gate` step to
 *     `.github/workflows/e2e-runtime-acceptance.yml`, immediately after the
 *     ebatt-438 step. It carries no failure suppressor, so a red leg fails the
 *     job. The header previously read "NOT YET GATED IN CI"; that is no longer
 *     true and a reader must not plan around it.
 *
 * Expected values are NOT re-derived here. `requiredCellCapacity === 120` and
 * `cellsInSeries === 24` for the 500 W / 480 min / 48 V VRLA case are the pins
 * at src/__tests__/calculations/ieee485-characterization.test.ts. If the edge
 * disagrees, that is a FINDING — do NOT edit the literal to match the edge.
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:98-107)
 * computes (power * 1000) / systemVoltage, so a 500 W load is `power: 0.5`.
 * A copied `power: 500` would size the battery 1000x — the same trap
 * scripts/verify-ieee485-baseline-runtime.ts:22-26 warns about.
 *
 * ANON QUOTA: ANON_CALC_FREE_USES_BY_SCOPE.ieee485 is 3 and session-keyed
 * (src/lib/quota/anon-calc-quota.ts). This probe sends FOUR cookie-free POSTs
 * (Sprint 4 added RA-S4-4; the quota is per-anon-id, not per-probe, so the leg
 * count is free to grow only for as long as the property below holds).
 * None threads another's Set-Cookie, so each mints its OWN anon id and
 * spends 1 of that id's own 3 — no leg can 429 another or a sibling CI step.
 * Retries stay at probeFetch's default of 0: a retry would burn a second free
 * use of the same id and could turn a 200 into a 429, the one status the 200
 * legs must never see. Do not "fix".
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session POSTs
 * (auth-middleware.ts runs the CORS check only when Origin is present).
 * /api/v1/calculate/ieee485 is authenticateRequestAllowAnon, so a cookie-free
 * POST is served and metered rather than 401'd.
 *
 * Prereqs:
 *   npm ci
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-441-voltage-window-runtime.ts
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALC_PATH = "/api/v1/calculate/ieee485";

/** The pinned production case in wire form — 500 W / 8 h / 48 V VRLA.
 *  `power` is KILOWATTS (see header). `current` is display-only; the engine
 *  never reads it. Literal per the probe convention — no src/ imports. */
const BASE_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 0.5,
      current: 10.416667,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-441 voltage-window probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

const EXPECTED_CAPACITY_AH = 120;
const EXPECTED_CELLS_IN_SERIES = 24;

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One cookie-free POST. See the ANON QUOTA note for why retries stay at 0. */
async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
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

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ?? {}) as Record<string, unknown>;
}

/** `apiError` emits `{ success:false, error: { type, message, details } }`
 *  (response.ts:83-97); the route maps every Zod issue into
 *  `error.details.issues[] = { path, message }` (route.ts:100-108). */
function errorOf(r: ProbeResult): { type?: string; details?: { issues?: { path?: string; message?: string }[] } } {
  return ((r.body as { error?: Record<string, unknown> })?.error ?? {}) as {
    type?: string;
    details?: { issues?: { path?: string; message?: string }[] };
  };
}

/** EBATT-441 Sprint 4: `result.voltageWindow` is the ADR-019 (c) verdict, or
 *  `null` when the caller supplied none of the four voltages. Read structurally
 *  — the probe imports nothing from src/ by convention. */
function windowOf(r: ProbeResult): {
  basis?: { kind?: string; cells?: number };
  lowerBound?: { satisfied?: boolean; stringVoltage?: number; limitVoltage?: number };
} {
  const w = (resultOf(r) as { voltageWindow?: unknown }).voltageWindow;
  return (w ?? {}) as {
    basis?: { kind?: string; cells?: number };
    lowerBound?: { satisfied?: boolean; stringVoltage?: number; limitVoltage?: number };
  };
}

function issueMessages(r: ProbeResult): string[] {
  const issues = errorOf(r).details?.issues;
  return Array.isArray(issues) ? issues.map((i) => String(i?.message ?? "")) : [];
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
  console.log(`[§8.A] EBATT-441 / ADR-019 voltage-window Zod boundary against ${BASE_URL}`);
  console.log(
    "[§8.A] SPRINT 4 SCOPE: the four voltages are now EVALUATED, not merely accepted. " +
      "RA-S3-1 pins the untouched legacy body, RA-S3-2 the ADR-019 (d) reject tier, " +
      "RA-S3-3 the reported lower-bound breach, and RA-S4-4 the §6.2.2 rule 1 re-base. " +
      "Still NOT proven here: the Sprint 5 UI and the Sprint 6 PDF/BOM rows.",
  );

  // ------------------------------------------------------------- RA-S3-1 ---
  // The backward-compatibility leg: a body carrying NONE of the new fields must
  // behave exactly as it did before EBATT-441 (spec Journey A).
  const baseline = await post(BASE_BODY, "§8.A EBATT-441 RA-S3-1 (no new fields) POST");
  const baselineResult = resultOf(baseline);

  // Strict === 200, NOT "2xx" and NOT "< 500". A 429 means the anon quota
  // engaged and the sizing arithmetic never ran, so a loose check would pass
  // while proving nothing about the capacity.
  check(
    "RA-S3-1a status === 200 for a body with no EBATT-441 fields (a 429 means the arithmetic never ran)",
    baseline.status === 200,
    slice(baseline),
  );
  check(
    `RA-S3-1b result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH} — the new optional fields moved no headline number`,
    baselineResult.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(baselineResult.requiredCellCapacity)}; ${slice(baseline)}`,
  );
  check(
    `RA-S3-1c result.cellsInSeries === ${EXPECTED_CELLS_IN_SERIES} — the cell count is NOT re-based in Sprint 3`,
    baselineResult.cellsInSeries === EXPECTED_CELLS_IN_SERIES,
    `got ${JSON.stringify(baselineResult.cellsInSeries)}`,
  );
  // SPRINT 4 ADDS THIS LEG. Sprint 3 deliberately withheld it (see the header):
  // before the engine emitted the field at all, `=== null` would have passed
  // vacuously on `undefined`. Now that the engine always emits the key, the
  // assertion is real — `null` here is what proves the GATE is closed for a body
  // carrying none of the four voltages. `=== null` is strict on purpose: an
  // `undefined` would mean the field was dropped in transit.
  check(
    "RA-S3-1d result.voltageWindow === null — the gate stays CLOSED for a body with none of the four voltages",
    baselineResult.voltageWindow === null,
    `got ${JSON.stringify(baselineResult.voltageWindow)}`,
  );

  // ------------------------------------------------------------- RA-S3-2 ---
  // ADR-019 (d) HARD-REJECT tier on the live edge: 1.67 V/cell is the short,
  // sharp discharge class and ADR-019 (a):46 bars it at run-times >= 3 h.
  // It REJECTS; it does NOT clamp.
  const rejected = await post(
    { ...BASE_BODY, endOfDischargeVoltage: 1.67 },
    "§8.A EBATT-441 RA-S3-2 (1.67 V/cell at 480 min) POST",
  );
  check(
    "RA-S3-2a status === 400 — ADR-019 (d) rejects; it never clamps a bad EODV to a good one",
    rejected.status === 400,
    slice(rejected),
  );
  check(
    'RA-S3-2b error.type === "validation_error"',
    errorOf(rejected).type === "validation_error",
    slice(rejected),
  );
  const messages = issueMessages(rejected).join(" | ");
  check(
    "RA-S3-2c some details.issues[].message names the 180-minute bound, the requested 480 min and ADR-019 — (d):147 requires the valid range AND the reason",
    messages.includes("180") && messages.includes("480") && messages.includes("ADR-019"),
    `got ${JSON.stringify(issueMessages(rejected))}`,
  );

  // ------------------------------------------------------------- RA-S3-3 ---
  // Sprint 3 proved ACCEPTANCE here. Sprint 4 EXTENDS the leg with the
  // evaluation assertions (RA-S3-3d..f) — the three original checks below are
  // byte-unchanged, and their continuing to pass is itself the
  // backward-compatibility evidence: this body supplies no equalize/maxCharge,
  // so rule 1 cannot apply and the DISCLOSED nominal fallback keeps 24 cells.
  const accepted = await post(
    { ...BASE_BODY, endOfDischargeVoltage: 1.75, minOperatingVoltage: 43.2 },
    "§8.A EBATT-441 RA-S3-3 (admissible EODV + minimum operating voltage) POST",
  );
  const acceptedResult = resultOf(accepted);
  check(
    "RA-S3-3a status === 200 — an admissible EODV plus a minimum operating voltage is ACCEPTED by the boundary",
    accepted.status === 200,
    slice(accepted),
  );
  check(
    `RA-S3-3b result.requiredCellCapacity is STILL ${EXPECTED_CAPACITY_AH} — reporting the window moves no sized capacity`,
    acceptedResult.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(acceptedResult.requiredCellCapacity)}`,
  );
  check(
    `RA-S3-3c result.cellsInSeries is STILL ${EXPECTED_CELLS_IN_SERIES} — with no equalize/maxCharge, rule 1 cannot apply and the nominal fallback holds`,
    acceptedResult.cellsInSeries === EXPECTED_CELLS_IN_SERIES,
    `got ${JSON.stringify(acceptedResult.cellsInSeries)}`,
  );
  // SPRINT 4 ADDS RA-S3-3d..f — spec RA-2. 24 cells at 1.75 V/cell bottom out at
  // 42.0 V against a 43.2 V minimum: the breach is REPORTED, never corrected.
  const acceptedWindow = windowOf(accepted);
  check(
    "RA-S3-3d result.voltageWindow.lowerBound.satisfied === false — the ADR-019 (c) lower-bound breach is REPORTED on the live edge",
    acceptedWindow.lowerBound?.satisfied === false,
    `got ${JSON.stringify(acceptedWindow)}`,
  );
  check(
    "RA-S3-3e result.voltageWindow.lowerBound.stringVoltage === 42 — 24 cells × 1.75 V/cell",
    acceptedWindow.lowerBound?.stringVoltage === 42,
    `got ${JSON.stringify(acceptedWindow.lowerBound?.stringVoltage)}`,
  );
  check(
    "RA-S3-3f result.voltageWindow.lowerBound.limitVoltage === 43.2 — the operator's own minimum, echoed back unclamped",
    acceptedWindow.lowerBound?.limitVoltage === 43.2,
    `got ${JSON.stringify(acceptedWindow.lowerBound?.limitVoltage)}`,
  );

  // ------------------------------------------------------------- RA-S4-4 ---
  // Spec RA-3, and the leg this whole sprint exists for. WITH equalize and a
  // maximum charge voltage, IEEE 485 §6.2.2 rule 1 applies:
  // floor(56 / 2.40) = 23 cells, one FEWER than nominal — and the required
  // capacity is STILL 120 Ah. RA-S3-1 and this leg together are the spec's core
  // proof: the same capacity from two different cell counts, which is what
  // "the procurement number and the sizing number are separate" means in
  // practice. A 429 here would make the whole leg vacuous, hence the strict 200.
  const rebased = await post(
    { ...BASE_BODY, equalizeVoltage: 2.4, maxChargeVoltage: 56 },
    "§8.A EBATT-441 RA-S4-4 (equalize 2.40 V/cell + 56 V maximum) POST",
  );
  const rebasedResult = resultOf(rebased);
  const rebasedWindow = windowOf(rebased);
  check(
    "RA-S4-4a status === 200 — equalize + maximum charge voltage is accepted (a 429 means the arithmetic never ran)",
    rebased.status === 200,
    slice(rebased),
  );
  check(
    "RA-S4-4b result.cellsInSeries === 23 — IEEE 485 §6.2.2 rule 1 re-bases the count, floor(56 / 2.40)",
    rebasedResult.cellsInSeries === 23,
    `got ${JSON.stringify(rebasedResult.cellsInSeries)}; ${slice(rebased)}`,
  );
  check(
    'RA-S4-4c result.voltageWindow.basis.kind === "equalizing" — rule 1, NOT the disclosed nominal fallback',
    rebasedWindow.basis?.kind === "equalizing",
    `got ${JSON.stringify(rebasedWindow.basis)}`,
  );
  check(
    `RA-S4-4d result.requiredCellCapacity is STILL ${EXPECTED_CAPACITY_AH} despite the cell count moving 24 → 23 — the re-base MUST NOT reach the sizing arithmetic`,
    rebasedResult.requiredCellCapacity === EXPECTED_CAPACITY_AH,
    `got ${JSON.stringify(rebasedResult.requiredCellCapacity)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-441 Sprint 4 assertions passed: the legacy body is untouched (120 Ah / 24 cells / voltageWindow null), " +
      "ADR-019 (d) rejects 1.67 V/cell at 480 min, the lower-bound breach is reported unclamped, and §6.2.2 rule 1 " +
      "re-bases the count to 23 cells WITHOUT moving the 120 Ah required capacity. NOT proven here: the Sprint 5 UI, the Sprint 6 PDF/BOM rows.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
