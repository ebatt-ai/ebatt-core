/**
 * EBATT-502 §8.A runtime acceptance — the BUG-FIX-13 criterion the supersede
 * banner PRESERVES, pinned on a real Workers preview.
 *
 * ============================================================================
 * WHY A DOCUMENTATION SPEC HAS RUNTIME LEGS AT ALL
 * ============================================================================
 *
 * EBATT-502 marks `docs/specs/BUG-FIX-13.md` superseded IN PART: ADR-0008
 * overturns its voltage-exclusion ruling, and nothing else. The whole risk of
 * the spec is in the words "in part" — a reader who over-reads the banner
 * deletes Fix 1, Fix 2, or the Success Criterion those fixes exist to satisfy.
 *
 * A banner cannot enforce its own scope. These legs can: they assert, against a
 * live Worker, that the surface BUG-FIX-13 governs still answers and that its
 * §"Success Criteria" bullet 2 — 12 V monoblocs appear where 12 V is compatible
 * — still holds. If someone later "completes the supersede" by removing the
 * preserved fixes, RA-502b goes red on the PR rather than being discovered by a
 * user who cannot find a 12 V battery.
 *
 * ============================================================================
 * WHAT THESE LEGS PROVE, AND WHAT THEY DO NOT
 * ============================================================================
 *
 * NOT proven here: BUG-FIX-13's sort/cap fixes. Proving those needs a fixture
 * with more than thirty oversized rows to crowd the `slice(0, 30)` at
 * `selection-engine.ts:443`. The EBATT-443 fixture is three equal 100 Ah rows,
 * against which `capacityMarginPercent` is 0% on one string and a margin
 * assertion would pass identically whether or not the proximity sort existed.
 * Writing that leg anyway would be a leg that tests the fixture. The sort/cap
 * fixes stay pinned where they have always been pinned, by
 * `src/__tests__/batteries/selection-engine.test.ts:599` and `:621`, and
 * EBATT-502 §8 requires the Tester to run them unchanged.
 *
 * ALSO not proven here: the ST Range SKUs by name. CI's local D1 carries no
 * catalogue — `seed-ebatt-443-eodv-e2e.ts:10` records that batteries are loaded
 * only by `scripts/import-batteries.ts` from a sibling repo absent in CI, and no
 * migration carries an `INSERT INTO batteries`. The fixture's 12 V rows stand in
 * for the monobloc CLASS; the assertion is that a 12 V monobloc is reachable,
 * which is the property BUG-FIX-13's criterion states and the property ADR-0008
 * is about.
 *
 * ============================================================================
 * WHY RA-502d IS NOT THE VACUOUS GIT-DIFF LEG THAT EBATT-409 BANS
 * ============================================================================
 *
 * READ THIS BEFORE DELETING RA-502d. `verify-ebatt-409-inverter-efficiency-
 * runtime.ts:38-48` rules that "a git-diff assertion inside a probe that runs in
 * CI is VACUOUS — the Actions checkout is clean, so it would pass
 * unconditionally". That ruling is correct and it targets a bare
 * `git diff --stat`, i.e. WORKING TREE vs INDEX. A CI checkout is clean by
 * construction, so such a check asserts nothing.
 *
 * RA-502d compares two COMMITTED REFS, which is a real diff rather than a
 * clean-checkout no-op. The distinction from the banned check is the diff's two
 * endpoints, not its spelling.
 *
 * CORRECTED (EBATT-503): those endpoints are now PINNED to EBATT-502's own
 * merged range, not `<base>...HEAD`. Diffing the ambient branch asserted the
 * documentation-only property of whatever PR was running, which blocked the next
 * spec's legitimate source change on day one. See `checkScopeFence`.
 *
 * It fails LOUDLY rather than passing when the base cannot be resolved: a probe
 * that green-lights an unresolvable base is the "skip rendered as a pass"
 * failure mode `verify-ieee485-baseline-runtime.ts:250-251` warns against.
 * `.github/workflows/e2e-runtime-acceptance.yml` therefore checks out this job
 * with `fetch-depth: 0`; the default depth-1 clone has no `origin/main` and the
 * leg would red on every run. Do not remove that `fetch-depth`.
 *
 * Because the range is pinned, the leg now returns the same verdict on a `push`
 * as on a `pull_request` — there is no longer a run in which it passes trivially
 * because its range collapsed to empty. EBATT-502 §7.5's framing (the
 * `pull_request` run is the gate) described the floating-base version and no
 * longer applies.
 *
 * ============================================================================
 * PREREQS — the fixture is load-bearing, and it is REUSED, never re-seeded
 * ============================================================================
 *
 * CI's local D1 has ZERO batteries. `scripts/seed-ebatt-443-eodv-e2e.ts` seeds
 * three 12.0 V / 100 Ah rows, which are exactly the monobloc class this probe
 * needs — so no new seed is added. `FIXTURE` is imported READ-ONLY; the seed is
 * load-bearing for the EBATT-443 and EBATT-500 gates and must never be modified
 * from here.
 *
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts     # tenant + user + session
 *   npx tsx scripts/seed-ebatt-443-eodv-e2e.ts    # the battery fixtures
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-502-bugfix13-scope-runtime.ts
 *
 * RA-502b/c assume the fixture-only catalogue CI has. On a developer machine
 * that has run `scripts/import-batteries.ts`, the real catalogue competes for
 * the ranked slots — but these legs assert only that SOME ranked unit is 12 V,
 * not which one, so they survive that competition where a model-name assertion
 * would not. That is deliberate: the criterion BUG-FIX-13 states is about the
 * class, not the SKU.
 *
 * WHY 48 V AND 24 V AND NOT 125 V. EBATT-502 is independent of the rest of its
 * programme and may merge in any order relative to it, so a leg asserting the
 * CURRENT voltage behaviour would go red on merge order rather than on a defect.
 * 48 / 12 = 4 and 24 / 12 = 2 are both exact — 0% deviation, inside ADR-0008's
 * ±5% window (`selection-schemas.ts:51`) and equally inside the exact-
 * divisibility rule it replaced. They are the voltages that are invariant across
 * the whole programme. 125 V is EBATT-500's business and is pinned by
 * `verify-ebatt-500-voltage-window-runtime.ts`, not here.
 *
 * NO `Origin` HEADER ON ANY LEG. `auth-middleware.ts:91-104` runs the CORS check
 * only when `Origin` is present and returns 403 for a disallowed one. Node's
 * `fetch` sends no Origin, so this is the default — do not add one.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed, naming it.
 */

import { execFileSync } from "node:child_process";

import { FIXTURE } from "./seed-ebatt-443-eodv-e2e";
import { FIXTURE as AUTH_FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SELECT_PATH = "/api/v1/batteries/select";
/** Lowercase header name, per verify-ebatt-443-selection-eodv-runtime.ts:86. */
const COOKIE = `ebatt_session=${AUTH_FIXTURE.sessionId}`;

/** The monobloc class BUG-FIX-13 §"Success Criteria" bullet 2 names. All three
 *  seeded fixture rows are 12.0 V. */
const MONOBLOC_VOLTAGE = 12.0;
/** `FIXTURE.request.systemVoltage`. 48 / 12 = 4, exact. */
const SYSTEM_VOLTAGE_48 = 48;
/** The second voltage BUG-FIX-13 names. 24 / 12 = 2, exact. */
const SYSTEM_VOLTAGE_24 = 24;
/** The spec's defining constraint: this diff touches nothing under here. */
const FORBIDDEN_PREFIX = "src/";

interface ProbeResult {
  status: number;
  body: unknown;
}

/** One authenticated selection POST. */
async function post(
  body: Record<string, unknown>,
  label: string,
): Promise<ProbeResult> {
  // #557: bounded. Retries stay at probeFetch's default of 0 — selection is a
  // read, but a retry would double the log noise for no diagnostic gain.
  const res = await probeFetch(
    `${BASE_URL}${SELECT_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: COOKIE,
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

/** The selection body for one leg. The numbers come from the seed, which is
 *  where the arithmetic that makes the fixture a fixture lives; `chemistry` is
 *  added because `selectionInputSchema:171` requires it and `FIXTURE.request`
 *  deliberately omits it (the EBATT-443 probe varies it per leg). */
function selectionBody(systemVoltage: number): Record<string, unknown> {
  return {
    ...FIXTURE.request,
    systemVoltage,
    chemistry: "VRLA",
  };
}

/** `result` is TOP-LEVEL: `apiSuccess` emits `{ success, result, metadata }`
 *  (`src/lib/api/response.ts:44-46`). RA-502a asserts that shape rather than
 *  assuming it — a `data` wrapper is the project's own recurring envelope trap. */
function resultOf(r: ProbeResult): Record<string, unknown> {
  return ((r.body as { result?: Record<string, unknown> })?.result ??
    {}) as Record<string, unknown>;
}

function metadataOf(r: ProbeResult): Record<string, unknown> {
  return ((resultOf(r) as { metadata?: Record<string, unknown> }).metadata ??
    {}) as Record<string, unknown>;
}

/** The echoed request voltage. Folded into RA-502c's condition so that leg
 *  cannot silently test the fixture's own 48 V if its override is ever dropped. */
function echoedSystemVoltage(r: ProbeResult): unknown {
  const criteria = metadataOf(r).criteriaUsed as
    | { systemVoltage?: unknown }
    | undefined;
  return criteria?.systemVoltage;
}

interface RankedRow {
  battery?: { model_name?: string; nominal_voltage?: number };
}

/** The RANKED set only — `recommendation` plus `alternatives`. Deliberately NOT
 *  `excluded`: BUG-FIX-13's criterion is that the monobloc APPEARS in results,
 *  and a battery named only in the exclusion list has not appeared. */
function rankedRows(r: ProbeResult): RankedRow[] {
  const res = resultOf(r) as {
    recommendation?: RankedRow | null;
    alternatives?: RankedRow[];
  };
  return [
    ...(res.recommendation ? [res.recommendation] : []),
    ...(Array.isArray(res.alternatives) ? res.alternatives : []),
  ];
}

/** JSON round-trips 12.0 and 24 exactly, but an epsilon costs nothing and
 *  removes the whole float-representation class of false reds. */
function near(value: unknown, expected: number): boolean {
  return typeof value === "number" && Math.abs(value - expected) < 1e-9;
}

function rankedMonoblocs(r: ProbeResult): RankedRow[] {
  return rankedRows(r).filter((row) =>
    near(row.battery?.nominal_voltage, MONOBLOC_VOLTAGE),
  );
}

function describeRanked(r: ProbeResult): string {
  return JSON.stringify(
    rankedRows(r).map((row) => ({
      model: row.battery?.model_name,
      v: row.battery?.nominal_voltage,
    })),
  );
}

const failures: string[] = [];
/** TWO SPACES between the verdict and the name. `scripts/ra-floor-guard.sh:51`
 *  counts `PASS  RA-` with that exact spacing; one space makes this probe
 *  invisible to the floor, which is the one regression that job cannot catch. */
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
  "`npx tsx scripts/seed-ebatt-443-eodv-e2e.ts` (CI's D1 has NO batteries until " +
  "it does, and a status-only assertion would pass vacuously against an empty catalogue)";

// --------------------------------------------------------------- RA-502d ---

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

interface ScopeVerdict {
  ok: boolean;
  detail: string;
}

/**
 * Assert that EBATT-502's OWN merged commit range touches no `src/` path.
 *
 * The range is PINNED to two literal SHAs and must stay pinned. The original
 * implementation resolved the base from `$GITHUB_BASE_REF`/`origin/main` and
 * diffed it against `HEAD`, which does not assert anything about EBATT-502 — it
 * asserts that *whatever branch the suite happens to run on* touches no source
 * file. That held on EBATT-502's own PR and then failed on the very next spec:
 * EBATT-503 legitimately adds `src/lib/design-package/package-queries.ts`, and
 * this leg red-flagged it as EBATT-502 breaking its documentation-only claim
 * (PR #984). Every subsequent ebatt PR that touches `src/` would have failed the
 * same way, so the leg was a repo-wide block on source changes wearing one
 * spec's name.
 *
 * Pinning is not a weakening. The claim is historical — "the change EBATT-502
 * merged contained no source file" — and a historical claim needs fixed
 * endpoints. The leg still fails loudly if the range cannot be resolved, still
 * reports every offending path, and would still red if these constants were
 * edited to name a range that does touch `src/`. What it no longer does is
 * assert its claim about somebody else's diff.
 *
 * `BASE` is the first parent of merge commit 830442ef (PR #983) and `HEAD_REF`
 * the second, so `BASE...HEAD_REF` is exactly the diff that was merged. Both are
 * reachable from any branch descended from that merge; the job's
 * `fetch-depth: 0` (see the header) is what keeps them resolvable, and an
 * unresolvable SHA is still a FAILURE, never a pass.
 */
const EBATT_502_BASE = "abe6e470f0274fad252cab727174b6d75a25bfdb";
const EBATT_502_HEAD = "16c7d7d5c2631ec16d8fbfbbda7e2c3387b213e9";

function checkScopeFence(): ScopeVerdict {
  const baseRef = EBATT_502_BASE;

  let baseSha: string;
  try {
    baseSha = git(["rev-parse", "--verify", `${baseRef}^{commit}`]);
    git(["rev-parse", "--verify", `${EBATT_502_HEAD}^{commit}`]);
  } catch (err: unknown) {
    return {
      ok: false,
      detail:
        `base ref "${baseRef}" does not resolve in this checkout, so the diff ` +
        `CANNOT be computed and this leg fails rather than passing on an empty ` +
        `result. In CI this almost certainly means the job's ` +
        `actions/checkout lost its \`fetch-depth: 0\` — a depth-1 clone has no ` +
        `origin/main. Locally, run \`git fetch origin\`. (${String(err)})`,
    };
  }

  let changed: string[];
  try {
    changed = git(["diff", "--name-only", `${baseSha}...${EBATT_502_HEAD}`])
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch (err: unknown) {
    return {
      ok: false,
      detail: `\`git diff --name-only ${baseSha}...${EBATT_502_HEAD}\` failed: ${String(err)}`,
    };
  }

  const offenders = changed.filter((p) => p.startsWith(FORBIDDEN_PREFIX));
  const provenance =
    `base ${baseRef} = ${baseSha}, ${changed.length} file(s) in the range`;

  if (offenders.length > 0) {
    return {
      ok: false,
      detail:
        `${provenance}; ${offenders.length} under ${FORBIDDEN_PREFIX}: ` +
        `${JSON.stringify(offenders)}. EBATT-502 is a documentation spec and ` +
        `asserts it changes no source file.`,
    };
  }
  return { ok: true, detail: provenance };
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-502 BUG-FIX-13 supersede scope against ${BASE_URL}`,
  );
  console.log(
    "[§8.A] SCOPE: the selection surface BUG-FIX-13 governs is live, and its " +
      "§Success Criteria bullet 2 (12 V monoblocs reachable where 12 V is " +
      "compatible) still holds at 48 V and 24 V — the criterion the supersede " +
      "banner explicitly PRESERVES. Plus the documentation-only scope fence. " +
      "NOT proven here: BUG-FIX-13's sort/cap fixes (pinned by " +
      "selection-engine.test.ts:599/:621) or the ST SKUs by name.",
  );

  // ------------------------------------------------------------- RA-502a ---
  // The surface is live and answers in the shipped envelope. A 401 means the
  // seeded session did not resolve; a 500 means something in the selection path
  // threw on the edge, which a docs-only change must never cause.
  const at48 = await post(
    selectionBody(SYSTEM_VOLTAGE_48),
    `§8.A EBATT-502 RA-502a (VRLA at ${SYSTEM_VOLTAGE_48} V) POST`,
  );

  const envelope = at48.body as
    | { success?: unknown; result?: unknown; data?: unknown }
    | null;
  check(
    `RA-502a status === 200 for an authenticated ${SYSTEM_VOLTAGE_48} V selection AND \`result\` is TOP-LEVEL, not nested under \`data\` — the shipped envelope is { success, result, metadata } (src/lib/api/response.ts:44-46). Proves the surface BUG-FIX-13 governs is live on the edge and that this documentation-only change did not disturb it`,
    at48.status === 200 &&
      envelope?.success === true &&
      typeof envelope?.result === "object" &&
      envelope?.result !== null &&
      envelope?.data === undefined,
    slice(at48),
  );

  // ------------------------------------------------------------- RA-502b ---
  // BUG-FIX-13 §"Success Criteria" bullet 2 at the live edge — the criterion the
  // banner preserves, and the leg that goes red if a later reader over-reads the
  // supersede and removes the fixes that satisfy it.
  //
  // It is ALSO the non-vacuity guard for RA-502a: without the fixture the engine
  // returns through `emptyResult` and a status-only assertion would pass against
  // an empty catalogue. This leg fails by name instead.
  const monoblocs48 = rankedMonoblocs(at48);
  check(
    `RA-502b the ranked set at ${SYSTEM_VOLTAGE_48} V contains at least one ${MONOBLOC_VOLTAGE} V monobloc — BUG-FIX-13 §"Success Criteria" bullet 2, the criterion the supersede banner PRESERVES. Also the non-vacuity guard: an unseeded D1 returns through emptyResult and this fails by name rather than passing silently`,
    monoblocs48.length > 0,
    `ranked = ${describeRanked(at48)}. If the ranked set is empty, ${NOT_SEEDED}`,
  );

  // ------------------------------------------------------------- RA-502c ---
  // The second voltage BUG-FIX-13 names, and the invariant
  // selection-engine.test.ts:735-755 guards at the unit level. 24 / 12 = 2 is
  // exact — 0% deviation — so this holds under ADR-0008's window and held under
  // the exact-divisibility rule it replaced. The echoed-voltage half is folded
  // into the condition so the leg cannot silently re-test the fixture's own 48 V.
  const at24 = await post(
    selectionBody(SYSTEM_VOLTAGE_24),
    `§8.A EBATT-502 RA-502c (VRLA at ${SYSTEM_VOLTAGE_24} V) POST`,
  );
  const monoblocs24 = rankedMonoblocs(at24);
  check(
    `RA-502c the request really is ${SYSTEM_VOLTAGE_24} V (not the fixture's own ${SYSTEM_VOLTAGE_48} V) AND it returns 200 with at least one ranked ${MONOBLOC_VOLTAGE} V monobloc — ${SYSTEM_VOLTAGE_24} / ${MONOBLOC_VOLTAGE} = 2 exactly, 0% deviation, invariant under ADR-0008's window and under the divisibility rule it replaced`,
    at24.status === 200 &&
      near(echoedSystemVoltage(at24), SYSTEM_VOLTAGE_24) &&
      monoblocs24.length > 0,
    `criteriaUsed.systemVoltage = ${JSON.stringify(echoedSystemVoltage(at24))}, ranked = ${describeRanked(at24)}; ${slice(at24)}`,
  );

  // ------------------------------------------------------------- RA-502d ---
  // The scope fence. See the header for why this is NOT the vacuous git-diff leg
  // verify-ebatt-409-inverter-efficiency-runtime.ts:38-48 bans.
  const scope = checkScopeFence();
  check(
    `RA-502d EBATT-502's own merged range ${EBATT_502_BASE.slice(0, 8)}...${EBATT_502_HEAD.slice(0, 8)} contains no path under ${FORBIDDEN_PREFIX} — its "documentation only" claim made checkable rather than asserted. Two COMMITTED refs pinned to that range, not the ambient branch and not a working-tree diff; an unresolvable ref fails this leg loudly`,
    scope.ok,
    scope.detail,
  );
  if (scope.ok) console.log(`      RA-502d provenance: ${scope.detail}`);

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    `\n[§8.A] all EBATT-502 assertions passed: the selection surface answers 200 in the ` +
      `{ success, result, metadata } envelope; a ${MONOBLOC_VOLTAGE} V monobloc is ranked at both ` +
      `${SYSTEM_VOLTAGE_48} V and ${SYSTEM_VOLTAGE_24} V, so BUG-FIX-13's preserved Success Criterion holds at the ` +
      `live edge; and EBATT-502's own merged range touches nothing under ${FORBIDDEN_PREFIX}. NOT proven here: ` +
      "BUG-FIX-13's sort/cap fixes, or the ST Range SKUs by name.",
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
