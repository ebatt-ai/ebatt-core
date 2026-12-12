/**
 * EBATT-443 §8.A runtime acceptance — the battery-selection end-voltage default
 * on a real Workers preview.
 *
 * ============================================================================
 * WHAT THIS PROBE PROVES, AND WHAT IT DOES NOT
 * ============================================================================
 *
 * Sprints 1–3 moved the selection default from a fourth, independently-authored
 * table (`DEFAULT_END_VOLTAGE`, VRLA 1.75) onto ADR-019's adjudicated
 * `DEFAULT_EODV_VPC` (VRLA 1.85, LiFePO4 2.80), and carried the discharge-lookup
 * `basis` into the excluded-candidate payload. All of it is pinned by vitest
 * only, and vitest mocks the Workers runtime — `.claude/rules/quality-gates.md`
 * treats mock-green as not-done (the Design Studio drawings-500, #304, passed
 * every mock and 500'd on the live Worker). These legs are the live-edge
 * evidence.
 *
 * NOT proven here: the `ExcludedCandidatesPanel` rendering (Sprint 2's UI half
 * is a React component and this probe is browser-free) and the AI tool
 * descriptions (Sprint 3 — prose in a tool definition, not an HTTP surface).
 *
 * ============================================================================
 * WHY THE ASSERTION IS `result.metadata.endVoltagePerCell` AND NOT A VERDICT
 * ============================================================================
 *
 * Spec §8.A RA-1 asks for "every returned discharge verdict carries
 * `endVoltagePerCell === 1.85`". NO DISCHARGE VERDICT IS SERIALIZED.
 * `RankedBattery` (`selection-schemas.ts:182-189`) carries
 * `battery/score/configuration/reasoning/source/sourceId` and nothing else; the
 * `DischargeVerdict` is consumed into `reasoning[]` prose and into the exclusion
 * decision before the response is built.
 *
 * `result.metadata.endVoltagePerCell` is the SAME BINDING, not a proxy for it:
 * `selection-engine.ts:314` computes `endVoltagePerCell` exactly once and threads
 * that one variable into scoring (`:442`), into the adequacy gate that builds
 * every verdict (`:478`), and into the metadata field (`:580`). Asserting it
 * asserts the value the verdicts were built from.
 *
 * It is still, on its own, a WEAK assertion — the engine could echo it while
 * ranking on anything. That is what the b-legs are for: `EODV-VRLA-DIFFERENTIAL`
 * is excluded at 1.85 and ranked at 1.75, so the default's move is visible as a
 * change in WHICH BATTERIES COME BACK, not merely in a field the request could
 * have set. Never delete a b-leg to "simplify" this probe.
 *
 * ============================================================================
 * PREREQS — the fixture is load-bearing
 * ============================================================================
 *
 * CI's local D1 has ZERO batteries (see the seed's header). Without
 * `scripts/seed-ebatt-443-eodv-e2e.ts` the selection returns through
 * `emptyResult` with `excluded: []` and the a-legs pass vacuously. RA-0 exists
 * to turn that into a NAMED failure instead of a green run.
 *
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts     # tenant + user + session
 *   npx tsx scripts/seed-ebatt-443-eodv-e2e.ts    # the battery fixtures
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-443-selection-eodv-runtime.ts
 *
 * RA-0/1/2 assume the fixture-only catalogue CI has. On a developer machine that
 * has run `scripts/import-batteries.ts`, the real ~98-row catalogue competes for
 * the ranked slots and RA-2b's "the differential is ranked" half can legitimately
 * fail on truncation. That is a local-environment artefact, not a regression —
 * the gate that matters runs in CI against the empty-catalogue baseline.
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts:91-104` runs the CORS check
 * only when `Origin` is present and returns 403 for a disallowed one; with no
 * Origin and no cookie, control reaches `:107-113` and returns 401. RA-4 asserts
 * 401-not-500, so an Origin header would muddy exactly the status it reads.
 * Node's `fetch` sends no Origin, so this is the default — do not add one.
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

/** ADR-019 (a): the adjudicated lead-acid default this spec moved selection to. */
const ADJUDICATED_VRLA_VPC = 1.85;
/** The pre-EBATT-443 default. Sent EXPLICITLY on RA-2 — an override, not a default. */
const LEGACY_VRLA_VPC = 1.75;
/** ADR-019 (a.2): the ruled LiFePO4 recommendation (2.50 is the damage floor). */
const ADJUDICATED_LITHIUM_VPC = 2.8;

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One selection POST. Cookie omitted only by RA-4 (the 401 leg). */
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

/** The selection body for one leg. Numbers come from the seed, not from here —
 *  they are what makes the differential a differential (seed header). */
function selectionBody(
  chemistry: string,
  endVoltagePerCell?: number,
): Record<string, unknown> {
  return {
    ...FIXTURE.request,
    chemistry,
    ...(endVoltagePerCell !== undefined ? { endVoltagePerCell } : {}),
  };
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`
 *  (`src/lib/api/response.ts:38-54`). The envelope's own `metadata` carries the
 *  API version and request id; the SELECTION metadata is `result.metadata`. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

/** `result.metadata.endVoltagePerCell` — the RESOLVED end voltage
 *  (`selection-engine.ts:580`), NOT `criteriaUsed.endVoltagePerCell`, which is
 *  the raw input and is undefined whenever the default applied. */
function resolvedVpc(r: ProbeResult): unknown {
  const meta = (resultOf(r) as { metadata?: Record<string, unknown> }).metadata;
  return meta?.endVoltagePerCell;
}

interface ExcludedRow {
  modelName?: string;
  cause?: string;
  basis?: string;
  reason?: string;
}

function excludedRows(r: ProbeResult): ExcludedRow[] {
  const rows = (resultOf(r) as { excluded?: unknown }).excluded;
  return Array.isArray(rows) ? (rows as ExcludedRow[]) : [];
}

/** Model name of every candidate the response mentions — ranked OR excluded.
 *  This is the fixture-visibility surface RA-0 reads. */
function allModelNames(r: ProbeResult): string[] {
  const res = resultOf(r) as {
    recommendation?: { battery?: { model_name?: string } } | null;
    alternatives?: { battery?: { model_name?: string } }[];
  };
  const ranked = [
    ...(res.recommendation ? [res.recommendation] : []),
    ...(Array.isArray(res.alternatives) ? res.alternatives : []),
  ].map((c) => String(c?.battery?.model_name ?? ""));
  return [...ranked, ...excludedRows(r).map((e) => String(e.modelName ?? ""))];
}

function excludedFor(r: ProbeResult, modelName: string): ExcludedRow | undefined {
  return excludedRows(r).find((e) => e.modelName === modelName);
}

/** JSON round-trips 1.85 / 1.75 / 2.8 exactly, but an epsilon costs nothing and
 *  removes the whole float-representation class of false reds. */
function near(value: unknown, expected: number): boolean {
  return typeof value === "number" && Math.abs(value - expected) < 1e-9;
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
  "every metadata-only assertion below would pass vacuously against an empty catalogue)";

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-443 selection end-voltage default against ${BASE_URL}`,
  );
  console.log(
    "[§8.A] SCOPE: the resolved default on the wire (a-legs) AND the change in " +
      "which candidates come back (b-legs). NOT proven here: the " +
      "ExcludedCandidatesPanel rendering or the AI tool descriptions.",
  );

  // --------------------------------------------------------------- RA-1 ---
  // The headline: a VRLA selection with NO endVoltagePerCell. Before this spec
  // the engine resolved 1.75; after it, ADR-019 (a)'s adjudicated 1.85.
  const vrlaDefault = await post(
    selectionBody("VRLA"),
    "§8.A EBATT-443 RA-1 (VRLA, no endVoltagePerCell) POST",
  );

  check(
    "RA-1 status === 200 for an authenticated VRLA selection (a 401 means the seeded session did not resolve; a 500 means the Sprint 1 throw reached the edge)",
    vrlaDefault.status === 200,
    slice(vrlaDefault),
  );

  // RA-0 runs on RA-1's response: without the fixture every leg below is
  // vacuous, so name that cause ONCE and loudly rather than letting four
  // assertions fail with misleading details.
  const seenOnRa1 = allModelNames(vrlaDefault);
  check(
    "RA-0 the seeded fixture is visible to the engine (the non-vacuity precondition for every leg below)",
    seenOnRa1.includes(FIXTURE.control.modelName),
    `${FIXTURE.control.modelName} appears in neither the ranked nor the excluded list — ${NOT_SEEDED}. Saw ${JSON.stringify(seenOnRa1)}`,
  );

  check(
    `RA-1a result.metadata.endVoltagePerCell === ${ADJUDICATED_VRLA_VPC} — ADR-019 (a). THE FALSIFIER: it was ${LEGACY_VRLA_VPC} before this spec`,
    near(resolvedVpc(vrlaDefault), ADJUDICATED_VRLA_VPC),
    `got ${JSON.stringify(resolvedVpc(vrlaDefault))}; ${slice(vrlaDefault)}`,
  );

  // The behavioural half. At 1.85 the differential fixture publishes 80 A
  // against a 100 A per-string requirement → inadequate → excluded. At the old
  // 1.75 default it published 120 A and would NOT be here.
  const excludedAtDefault = excludedFor(
    vrlaDefault,
    FIXTURE.differential.modelName,
  );
  check(
    `RA-1b result.excluded[] contains ${FIXTURE.differential.modelName} with cause "discharge_below_required" — at the OLD ${LEGACY_VRLA_VPC} default it was adequate and would be ranked instead`,
    excludedAtDefault?.cause === "discharge_below_required",
    `got ${JSON.stringify(excludedAtDefault)}; excluded=${JSON.stringify(excludedRows(vrlaDefault))}. If the list is empty, ${NOT_SEEDED}`,
  );

  // --------------------------------------------------------------- RA-2 ---
  // The mirror: an EXPLICIT 1.75 must still be honoured. The default moved; the
  // override did not.
  const vrlaOverride = await post(
    selectionBody("VRLA", LEGACY_VRLA_VPC),
    `§8.A EBATT-443 RA-2 (VRLA, explicit endVoltagePerCell ${LEGACY_VRLA_VPC}) POST`,
  );

  check(
    "RA-2 status === 200 for the explicit-override selection",
    vrlaOverride.status === 200,
    slice(vrlaOverride),
  );
  check(
    `RA-2a result.metadata.endVoltagePerCell === ${LEGACY_VRLA_VPC} — the caller's value is used verbatim, never replaced by the new default`,
    near(resolvedVpc(vrlaOverride), LEGACY_VRLA_VPC),
    `got ${JSON.stringify(resolvedVpc(vrlaOverride))}; ${slice(vrlaOverride)}`,
  );

  // Both halves are required. "not excluded" alone would pass if the fixture
  // vanished; "is ranked" is what makes the pair a differential.
  const namesAtOverride = allModelNames(vrlaOverride);
  const excludedAtOverride = excludedFor(
    vrlaOverride,
    FIXTURE.differential.modelName,
  );
  check(
    `RA-2b ${FIXTURE.differential.modelName} is RANKED and NOT excluded at ${LEGACY_VRLA_VPC} — the same battery, the same request, a different verdict, decided only by the resolved end voltage`,
    namesAtOverride.includes(FIXTURE.differential.modelName) &&
      excludedAtOverride === undefined,
    `ranked+excluded names = ${JSON.stringify(namesAtOverride)}, excluded row = ${JSON.stringify(excludedAtOverride)}. If the name is absent entirely, ${NOT_SEEDED}`,
  );

  // --------------------------------------------------------------- RA-3 ---
  // Spec §8.A RA-3 and Sprint 2's disclosure. The lithium lookup still MISSES
  // after this spec (all catalogue rows sit at the 0 sentinel) — 2.80 is the
  // adjudicated default, not a key the catalogue has. What changed is that the
  // miss now SAYS SO, via `basis`, per ADR-019 addendum (a.3) item 4.
  const lithium = await post(
    selectionBody("LiFePO4"),
    "§8.A EBATT-443 RA-3 (LiFePO4, no endVoltagePerCell) POST",
  );

  check(
    "RA-3 status === 200 for a LiFePO4 selection",
    lithium.status === 200,
    slice(lithium),
  );
  check(
    `RA-3a result.metadata.endVoltagePerCell === ${ADJUDICATED_LITHIUM_VPC} — ADR-019 (a.2)'s ruled recommendation, NOT the 2.5 permanent-damage floor the old table shipped`,
    near(resolvedVpc(lithium), ADJUDICATED_LITHIUM_VPC),
    `got ${JSON.stringify(resolvedVpc(lithium))}; ${slice(lithium)}`,
  );

  const lithiumExcluded = excludedFor(lithium, FIXTURE.lithium.modelName);
  check(
    `RA-3b result.excluded[] contains ${FIXTURE.lithium.modelName} with cause "discharge_data_absent"`,
    lithiumExcluded?.cause === "discharge_data_absent",
    `got ${JSON.stringify(lithiumExcluded)}; excluded=${JSON.stringify(excludedRows(lithium))}. If the list is empty, ${NOT_SEEDED}`,
  );
  check(
    'RA-3c that exclusion carries basis === "no-rates-at-voltage" — Sprint 2 put the machine-readable reason on the wire; before it, the reader could not tell "no data at this voltage" from "this battery is weak"',
    lithiumExcluded?.basis === "no-rates-at-voltage",
    `got basis=${JSON.stringify(lithiumExcluded?.basis)} on ${JSON.stringify(lithiumExcluded)}`,
  );

  // --------------------------------------------------------------- RA-4 ---
  // The fail-loud must stay a 401. Sprint 1 replaced a silent `?? 1.75` with a
  // throw; an unauthenticated POST must be rejected by the auth gate BEFORE any
  // engine code runs, so the throw can never surface as a 500 on the public
  // edge. No cookie AND no Origin — see the header.
  const unauth = await post(
    selectionBody("VRLA"),
    "§8.A EBATT-443 RA-4 (no cookie, no Origin) POST",
    { cookie: false },
  );
  check(
    "RA-4a status === 401, NOT 500 — the strict authenticateRequest rejects before selectBatteries runs, so the Sprint 1 throw cannot reach the edge as a 500",
    unauth.status === 401,
    slice(unauth),
  );
  const errorType = (unauth.body as { error?: { type?: string } })?.error?.type;
  check(
    'RA-4b error.type === "authentication_error"',
    errorType === "authentication_error",
    `got ${JSON.stringify(errorType)}; ${slice(unauth)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    `\n[§8.A] all EBATT-443 assertions passed: a VRLA selection resolves ${ADJUDICATED_VRLA_VPC} V/cell ` +
      `and EXCLUDES the fixture that only clears ${LEGACY_VRLA_VPC}; an explicit ${LEGACY_VRLA_VPC} still ranks it; ` +
      `LiFePO4 resolves ${ADJUDICATED_LITHIUM_VPC} and discloses basis "no-rates-at-voltage"; an unauthenticated ` +
      "POST is 401, not 500. NOT proven here: the ExcludedCandidatesPanel rendering, the AI tool descriptions.",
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
