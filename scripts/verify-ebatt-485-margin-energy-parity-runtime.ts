/**
 * EBATT-485 §8.A runtime acceptance (Sprint 4) — the display-only claim, proved
 * on a real edge.
 *
 * WHAT THIS PROBE PROVES: that EBATT-485 changed no engine behaviour and no API
 * field. Every edit in Sprints 1-3 is at a display boundary, so the public
 * calculation route's numbers must be byte-identical to the pre-change values.
 * This is the RUNTIME counterpart of the §0.1 freeze gate, which is a static
 * `git diff origin/main -- src/lib/calculations/server/` check and therefore
 * cannot see what the deployed Worker actually returns.
 *
 * WHAT IT DOES NOT PROVE — do not cite it otherwise (#304). This probe observes
 * the PUBLIC CALCULATION ROUTE and nothing else. It never sees the paid Battery
 * Report or the Calculation Record: both are React-PDF behind
 * `dynamic(..., { ssr: false })`, so their rendered text is in NO document a
 * browser-free probe can fetch, and chunk scanning is rejected house-wide
 * (verify-ebatt-483-accuracy-notice-runtime.ts:17-31,
 * verify-ebatt-464-aging-clause-runtime.ts:5-25). The rendered `12.5%` and the
 * rendered kWh of those two documents are discharged by SPEC §8.2 — Sprint 1's
 * real `renderToBuffer` + `unpdf` extraction in
 * src/__tests__/reports/ieee485-margin-energy-parity.test.ts — NOT by this file.
 *
 * Expected values are NOT re-derived here. Every literal below is one a shipped,
 * green pin already asserts for this exact body:
 *   - requiredCellCapacity 120, stringCapacity 120, energyCapacity 5.8 (#709),
 *     designMargin 1.15
 *     — src/__tests__/calculations/ieee485-characterization.test.ts:108-112
 *   - the same 120 / 5.8 pair is already verified against a live preview by
 *     scripts/verify-ieee485-baseline-runtime.ts:188,196
 * If the edge disagrees with one of them, that is a FINDING — the engine and
 * the pins have diverged, which is exactly the regression this spec must not
 * have caused. Do NOT edit the expected literal to match the edge (SPEC §9).
 *
 * `power` is KILOWATTS. convertLoadToDCCurrent (engine-ieee485.ts:269-278)
 * computes (power * 1000) / systemVoltage at :274, so 500 W is `power: 0.5`.
 * A `power: 500` literal would size the battery 1000x and redden RA-4 for
 * entirely the wrong reason.
 *
 * `result` is TOP-LEVEL, NOT nested under `data`. apiSuccess emits
 * `{ success, result, metadata }` (src/lib/api/response.ts:38-52; the IEEE 485
 * route calls it at route.ts:230-235). Destructuring `{ data: result }` yields
 * `undefined` and fails every numeric leg silently.
 *
 * Deliberate overlap with scripts/verify-ieee485-baseline-runtime.ts
 * (EBATT-407), which POSTs this identical production case and pins the same
 * 120 / 5.8: that probe's legs are named `R2`/`R3a`, so they contribute ZERO to
 * the `PASS  RA-` census `.github/ra-floor.json` enforces. EBATT-485's freeze
 * claim needs its own named, independently-failing legs under that floor. The
 * duplication is designed, not accidental.
 *
 * Quota accounting: both POSTs are cookie-free and neither threads the other's
 * Set-Cookie, so each mints its OWN anon id and spends 1 of that id's own 3 free
 * uses (src/lib/quota/anon-calc-quota.ts:49-50, `ieee485: 3` at :50).
 * Two fresh ids per run, one use each — nothing accumulates across CI runs and
 * this step cannot starve a sibling probe's budget. `retries` stays at
 * probeFetch's default 0 (scripts/lib/probe-fetch.ts:82): a retry would burn a
 * second free use of the same id and could turn a 200 into the 429 RA-1 must
 * never see. Do not "fix" that by adding a retry.
 *
 * CI: wired into .github/workflows/e2e-runtime-acceptance.yml (job
 * `ebatt-269-runtime`) in this same commit, immediately after the EBATT-483
 * step — which already sits after the preview start (:148-150) and after the
 * local D1 migration step, this probe's two ordering constraints.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0073
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-margin-energy
 *   # equivalently: BASE_URL=… npx tsx scripts/verify-ebatt-485-margin-energy-parity-runtime.ts
 *
 * Six legs, one `PASS  RA-` line each. Exit 0 = every assertion passed;
 * exit 1 = at least one failed (each failure prints the value and a body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** 8788, matching the port CI starts the preview on
 *  (e2e-runtime-acceptance.yml:148-150, `-- --port 8788`) and the default every
 *  sibling probe carries. SPEC §8.A says 8787; that is plain `npm run preview`'s
 *  unconfigured wrangler default, which the runtime-acceptance job never uses.
 *  Per §0.7 the live code outranks the spec — 8787 would point at a closed port
 *  in CI. Recorded as deviation D9. */
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";

/** The pinned production case in wire form — 500 W / 480 min / 48 V VRLA at
 *  25 °C. `power` is KILOWATTS (see header). `current` is display-only; the
 *  engine never reads it, and it is kept only for fidelity with the Sprint 1
 *  fixture. Literal per the probe convention — no src/ imports. */
const LOAD = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "EBATT-485 margin/energy parity probe",
} as const;

/** Call A — the case whose outputs are pinned. Margin 1.15 is the only margin
 *  any shipped pin or live-edge probe measures for this system. */
const PINNED_BODY = {
  loads: [LOAD],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** Call B — the DISCRIMINATOR. Spread so the only difference from Call A stays
 *  the margin. 1.125 is the #717 report's own margin, and it is the value the
 *  display layer renders as `12.5%`; RA-6 proves the WIRE still carries the
 *  factor. No output of this case is pinned: nothing in this repo measures an
 *  engine sizing output at 1.125, and inventing one would make a REQUIRED CI
 *  context a coin flip. RA-6 asserts only what is certain — the echo, and a
 *  STRICT monotonic bound (`< 120`, not `<= 120`; see RA-6). */
const DISCRIMINATOR_BODY = { ...PINNED_BODY, designMargin: 1.125 } as const;

const EXPECTED_STANDARD = "IEEE 485-2020";
const EXPECTED_PINNED_MARGIN = 1.15;
const EXPECTED_DISCRIMINATOR_MARGIN = 1.125;
/** ieee485-characterization.test.ts:109-110; verify-ieee485-baseline-runtime.ts:188. */
const EXPECTED_CAPACITY_AH = 120;
/** ieee485-characterization.test.ts:112; verify-ieee485-baseline-runtime.ts:196. #709. */
const EXPECTED_ENERGY_KWH = 5.8;

interface ProbeResponse {
  status: number;
  text: string;
  body: unknown;
}

/** One cookie-free POST. See the header for why no cookie is threaded and why
 *  `retries` stays at the default 0. */
async function post(body: unknown): Promise<ProbeResponse> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label: "§8.A EBATT-485 margin/energy parity POST" },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, text: res.text, body: parsed };
}

/** `result` is TOP-LEVEL, not nested under `data` (see header). */
function resultOf(r: ProbeResponse): Record<string, unknown> {
  const result = (r.body as { result?: unknown })?.result;
  return result && typeof result === "object"
    ? (result as Record<string, unknown>)
    : {};
}

function metadataOf(r: ProbeResponse): Record<string, unknown> {
  const metadata = (r.body as { metadata?: unknown })?.metadata;
  return metadata && typeof metadata === "object"
    ? (metadata as Record<string, unknown>)
    : {};
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${r.text.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-485 IEEE 485 design-margin + energy contract freeze against ${BASE_URL}`,
  );
  console.log(
    "[§8.A] SCOPE: the public calculation route only. The paid PDF and the Calculation Record are NOT observed here — see the header.",
  );

  const pinned = await post(PINNED_BODY);
  const result = resultOf(pinned);

  // ── RA-1: route health on the live edge. Strict 200, NOT "2xx" and NOT
  // "< 500": a 429 means the anon quota engaged and the sizing arithmetic never
  // ran, so a loose check would go green while proving nothing about a number.
  check(
    `RA-1: POST ${URL_PATH} → 200 (not 500 — the #304 class check; and not 429, which would mean the arithmetic never ran)`,
    pinned.status === 200,
    slice(pinned),
  );

  // ── RA-2: NON-VACUITY for RA-1 — a 200 from an error shell would carry no
  // apiSuccess envelope. Asserts the payload is where response.ts puts it, so a
  // later leg reading `undefined` is attributable to the engine, not the shape.
  check(
    `RA-2: envelope is apiSuccess — success true, payload at top-level 'result', metadata.standard === "${EXPECTED_STANDARD}"`,
    (pinned.body as { success?: unknown })?.success === true &&
      Object.keys(result).length > 0 &&
      metadataOf(pinned).standard === EXPECTED_STANDARD,
    slice(pinned),
  );

  // ── RA-3: LOAD-BEARING. The API still emits the FACTOR, not a percent. This
  // is the precise regression EBATT-485 could have caused: Sprints 1-3 converted
  // nine display sites from the factor to a percent, and this leg reddens if any
  // one of those conversions leaked past the render boundary into the wire.
  check(
    `RA-3: result.designMargin === ${EXPECTED_PINNED_MARGIN} — the wire carries the FACTOR, no display conversion leaked in`,
    result.designMargin === EXPECTED_PINNED_MARGIN,
    `got ${JSON.stringify(result.designMargin)}; ${slice(pinned)}`,
  );

  // ── RA-4: the engine's arithmetic is untouched, at both ends of the ceiling.
  // ceil(83.3333… × 1.25 × 1.15) = ceil(119.79166666666664) = 120, and since #709
  // the engine reports kWh from that ceiled 120 Ah: 5.8, equal to what both
  // documents print.
  check(
    `RA-4: result.requiredCellCapacity === ${EXPECTED_CAPACITY_AH} and result.energyCapacity === ${EXPECTED_ENERGY_KWH} — engine kWh derives from the ceiled Ah (#709)`,
    result.requiredCellCapacity === EXPECTED_CAPACITY_AH &&
      result.energyCapacity === EXPECTED_ENERGY_KWH,
    `requiredCellCapacity=${JSON.stringify(result.requiredCellCapacity)} energyCapacity=${JSON.stringify(result.energyCapacity)}; ${slice(pinned)}`,
  );

  // ── RA-5: LOAD-BEARING. Sprint 1 made the Calculation Record derive its kWh
  // from the CEILED capacity, the way the paid report already did (D4). That
  // derivation is only sound while the route keeps returning one integral,
  // already-ceiled capacity under both names. This leg asserts that contract at
  // runtime rather than in a fixture.
  check(
    `RA-5: result.requiredCellCapacity === result.stringCapacity and both are integers — the ceiling contract the Record's kWh derivation rests on`,
    typeof result.requiredCellCapacity === "number" &&
      typeof result.stringCapacity === "number" &&
      Number.isInteger(result.requiredCellCapacity) &&
      Number.isInteger(result.stringCapacity) &&
      result.requiredCellCapacity === result.stringCapacity,
    `requiredCellCapacity=${JSON.stringify(result.requiredCellCapacity)} stringCapacity=${JSON.stringify(result.stringCapacity)}`,
  );

  // ── RA-6: the DISCRIMINATOR, a second cookie-free POST. The echo proves the
  // field reaches the engine; the STRICT bound proves it is USED, and the
  // strictness is the whole leg. `margin` at engine-ieee485.ts:710
  // (`designMargin ?? 1.15`) feeds BOTH the sizing at :782 and the echo at :897,
  // so a regression hardcoding 1.15 in the sizing alone returns designMargin
  // 1.125 with requiredCellCapacity 120 — a route that ignored `designMargin` —
  // and `<= 120` would pass it, 120 being the very literal RA-4 pins for Call A.
  // `< 120` separates the two. Not claimed from monotonicity alone (a ceiling can
  // collapse two margins onto one integer) but from measurement: Sprint 4 observed
  // 118 live — ceil(83.3333… × 1.25 × 1.125) = ceil(117.1875) = 118. Still an
  // inequality, not a pin: hardcoding 118 would make a REQUIRED CI context a
  // maintenance literal with no vitest counterpart.
  const discriminator = await post(DISCRIMINATOR_BODY);
  const discriminatorResult = resultOf(discriminator);
  const discriminatorCapacity = discriminatorResult.requiredCellCapacity;
  check(
    `RA-6: designMargin ${EXPECTED_DISCRIMINATOR_MARGIN} echoes back unconverted and sizes requiredCellCapacity < ${EXPECTED_CAPACITY_AH} — the margin is honoured, not ignored`,
    discriminator.status === 200 &&
      discriminatorResult.designMargin === EXPECTED_DISCRIMINATOR_MARGIN &&
      typeof discriminatorCapacity === "number" &&
      discriminatorCapacity < EXPECTED_CAPACITY_AH,
    `designMargin=${JSON.stringify(discriminatorResult.designMargin)} requiredCellCapacity=${JSON.stringify(discriminatorCapacity)}; ${slice(discriminator)}`,
  );

  // Printed, never asserted: the 1.125 case's outputs are unpinned by design
  // (see DISCRIMINATOR_BODY). Surfacing them makes the numbers reviewable in the
  // CI log without turning an unmeasured value into a gate.
  console.log(
    `[§8.A] observed (NOT asserted) at designMargin ${EXPECTED_DISCRIMINATOR_MARGIN}: requiredCellCapacity=${JSON.stringify(discriminatorCapacity)} stringCapacity=${JSON.stringify(discriminatorResult.stringCapacity)} energyCapacity=${JSON.stringify(discriminatorResult.energyCapacity)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-485 assertions passed — the public calculation route's design-margin and energy contract is unmoved. The rendered 12.5% and the rendered kWh of the paid report and the Calculation Record are NOT covered by this probe; they are discharged by src/__tests__/reports/ieee485-margin-energy-parity.test.ts.",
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
