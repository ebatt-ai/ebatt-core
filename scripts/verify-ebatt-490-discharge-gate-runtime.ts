/**
 * EBATT-490 §8.A Runtime Acceptance — the discharge-row promotion gate and the
 * 480-minute advisory, proven on a REAL Workers preview.
 *
 * Unit tests mock the Workers runtime, so a green vitest run is not a working
 * edge (the drawings-500 class, #304). This probe drives the shipped routes over
 * HTTP against `npm run preview` and asserts the two halves of the spec's core
 * claim: the row gate BLOCKS (RA-1) and the anchor advisory does NOT (RA-5).
 *
 * Browser-free and deterministic. Fixture ids come from
 * `seed-ebatt-490-atlas-discharge-e2e.ts`, which must have run against the same
 * local D1 the preview reads.
 *
 * Leg names literally begin `RA-<n> ` and check() prints `PASS  `/`FAIL  ` with
 * exactly two spaces — `scripts/ra-floor-guard.sh:50-52` counts them with
 * `grep -cE 'PASS  RA-'`, so any other formatting makes the floor protect nothing.
 *
 * `probeFetch`'s `retries` is left at its default 0: the promote POST is
 * NON-idempotent (RA-5 writes core-catalog rows), and a transport retry would
 * corrupt the fixture state the later legs read (probe-fetch.ts:37-41).
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-490-discharge-gate-runtime.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-490-atlas-discharge-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const REVIEW_URL = `${BASE_URL}/api/v1/admin/atlas/review/${FIXTURE.manufacturerId}`;
const PROMOTE_URL = `${BASE_URL}/api/v1/admin/atlas/promote-product`;

/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) = `ebatt_session`. */
const SUPER_ADMIN_COOKIE = `ebatt_session=${FIXTURE.superAdminSessionId}`;

/** The gate code this spec introduced (promotion-gates.ts). */
const GATE_CODE = "discharge_rows_missing";

interface ProbeResult {
  status: number;
  body: unknown;
}

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-JSON body is an assertable failure, not a throw — the legs below
    // report it through `slice()` rather than aborting the whole run.
    return text.slice(0, 400);
  }
}

/** GET the review detail as super_admin. */
async function getReviewDetail(): Promise<ProbeResult> {
  const res = await probeFetch(
    REVIEW_URL,
    { headers: { cookie: SUPER_ADMIN_COOKIE } },
    { label: "§8.A EBATT-490 review detail" },
  );
  return { status: res.status, body: parseBody(res.text) };
}

/** GET one product's curation payload as super_admin. */
async function getCuration(productId: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/admin/atlas/products/${productId}/curation`,
    { headers: { cookie: SUPER_ADMIN_COOKIE } },
    { label: `§8.A EBATT-490 curation ${productId}` },
  );
  return { status: res.status, body: parseBody(res.text) };
}

/**
 * POST the promote route and return status + parsed body. `documents: []` keeps
 * `buildMirrorCandidates` empty so R2 is never touched (seed header / Risk R2).
 * `authenticated: false` omits the cookie for the 401 leg.
 */
async function promote(atlasProductId: string, authenticated = true): Promise<ProbeResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authenticated) headers.cookie = SUPER_ADMIN_COOKIE;
  const res = await probeFetch(
    PROMOTE_URL,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ atlasProductId, documents: [] }),
    },
    { label: `§8.A EBATT-490 promote ${atlasProductId}` },
  );
  return { status: res.status, body: parseBody(res.text) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `error.details.code` from the shipped envelope, or undefined when absent. */
function rejectionCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const error = body.error;
  if (!isRecord(error)) return undefined;
  const details = error.details;
  if (!isRecord(details)) return undefined;
  return typeof details.code === "string" ? details.code : undefined;
}

interface ReviewProduct {
  product_id: string;
  readiness: { discharge_row_count: number; discharge_anchor_480_missing: boolean };
}

/** `result.products[]` from the review-detail envelope (NOT `result.readiness` — different nesting from curation). */
function reviewProducts(body: unknown): ReviewProduct[] {
  if (!isRecord(body)) return [];
  const result = body.result;
  if (!isRecord(result)) return [];
  const products = result.products;
  return Array.isArray(products) ? (products as ReviewProduct[]) : [];
}

/** `result.readiness` from the curation envelope (NOT nested under products[]). */
function curationReadiness(body: unknown): Record<string, unknown> | undefined {
  if (!isRecord(body)) return undefined;
  const result = body.result;
  if (!isRecord(result)) return undefined;
  const readiness = result.readiness;
  return isRecord(readiness) ? readiness : undefined;
}

interface ReadinessExpectation {
  id: string;
  modelNumber: string;
  expectedRowCount: number;
  expectedAnchorMissing: boolean;
}

/** True when the review payload reports exactly the readiness the fixture seeded. */
function readinessMatches(products: ReviewProduct[], fixture: ReadinessExpectation): boolean {
  const found = products.find((p) => p.product_id === fixture.id);
  return (
    found?.readiness?.discharge_row_count === fixture.expectedRowCount &&
    found?.readiness?.discharge_anchor_480_missing === fixture.expectedAnchorMissing
  );
}

/** Human-readable "MODEL 3/true" summary of what a leg expected. */
function expectationLabel(fixtures: readonly ReadinessExpectation[]): string {
  return fixtures
    .map((f) => `${f.modelNumber} ${f.expectedRowCount}/${f.expectedAnchorMissing}`)
    .join(", ");
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-490 discharge-gate runtime acceptance against ${BASE_URL}`);

  // RA-0 — named stop signal. An absent fixture fails loudly HERE rather than
  // yielding vacuous greens in every leg below.
  const review = await getReviewDetail();
  const products = reviewProducts(review.body);
  const seededIds = [FIXTURE.zero.id, FIXTURE.noanchor.id, FIXTURE.anchored.id];
  check(
    "RA-0 review detail returns 200 and carries all three seeded fixture products",
    review.status === 200 && seededIds.every((id) => products.some((p) => p.product_id === id)),
    slice(review),
  );

  // RA-1 — the leg that disproves the live defect. Repeatable, but NOT
  // side-effect-free: `upsertManufacturer` runs at promote-product/route.ts:117,
  // BEFORE `evaluatePromotionGates` at :124, so this promote inserts a core
  // `manufacturers` row for the fixture before the gate refuses. That upsert is
  // idempotent (it SELECTs by name first — batteries/queries.ts:409-424) and the
  // seed cleanup deletes the row, so the leg stays deterministic across runs.
  // What the gate does prevent is the part that matters: no `batteries`,
  // `discharge_rates` or `atlas_promotions` row is ever written for ZERO.
  const zeroPromote = await promote(FIXTURE.zero.id);
  check(
    `RA-1 promoting a zero-discharge-row product returns 409 with code "${GATE_CODE}"`,
    zeroPromote.status === 409 && rejectionCode(zeroPromote.body) === GATE_CODE,
    slice(zeroPromote),
  );

  // RA-2 — the new gate does not widen the auth boundary.
  const unauth = await promote(FIXTURE.zero.id, false);
  check(
    "RA-2 the same promote request without a session cookie returns 401",
    unauth.status === 401,
    slice(unauth),
  );

  // RA-3 / RA-4 — the flag is derived from really-persisted rows on a real
  // runtime, not from a vitest mock. ANCHORED's 480 row deliberately sits at a
  // different end voltage from its siblings, so RA-4 also pins the SPEC §2
  // ruling that the anchor check is end-voltage-agnostic.
  check(
    `RA-3 the zero-row product reports ${expectationLabel([FIXTURE.zero])} (count/anchor_missing)`,
    readinessMatches(products, FIXTURE.zero),
    slice(review),
  );
  const ra4Fixtures = [FIXTURE.noanchor, FIXTURE.anchored] as const;
  check(
    `RA-4 the row-carrying products report ${expectationLabel(ra4Fixtures)} (count/anchor_missing)`,
    ra4Fixtures.every((f) => readinessMatches(products, f)),
    slice(review),
  );

  // RA-5 — the claim<->effect leg for Journey B, and the one most likely to
  // regress into a gate. Deliberately a STRICT NEGATIVE, not `status === 200`:
  // this promote passes every gate and performs REAL writes, so on a second run
  // against an uncleaned D1 it legitimately returns 409 `exists_no_overwrite`.
  // The negative is correct under BOTH outcomes; tightening it to 200 would make
  // the leg flap on a re-run for a reason unrelated to the advisory. Do not
  // "fix" this into an equality assertion.
  const noAnchorPromote = await promote(FIXTURE.noanchor.id);
  check(
    `RA-5 promoting a product with rows but no 480-minute anchor is NOT refused with "${GATE_CODE}" (the advisory is non-blocking)`,
    !(noAnchorPromote.status === 409 && rejectionCode(noAnchorPromote.body) === GATE_CODE),
    slice(noAnchorPromote),
  );

  // RA-6 — curation and review routes agree. Note the DIFFERENT nesting:
  // `result.readiness` here vs `result.products[].readiness` in RA-3.
  const curation = await getCuration(FIXTURE.zero.id);
  const readiness = curationReadiness(curation.body);
  check(
    "RA-6 the curation route reports discharge_anchor_480_missing === true for the zero-row product (surface parity with the review route)",
    curation.status === 200 && readiness?.discharge_anchor_480_missing === true,
    slice(curation),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-490 discharge-gate RA-0…RA-6 assertions passed.");
}

// An unreachable preview makes this throw rather than return a status. Catch it
// so the failure is a labelled [§8.A] line and a deterministic exit 1, not an
// unhandled rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
