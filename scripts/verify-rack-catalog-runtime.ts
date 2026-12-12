/**
 * EBATT-297 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * First end-to-end proof of the rack-catalog item on a real Workers runtime:
 * the seeded open-rack rows (Sprint 3) behind the default-enclosed filter
 * (Sprint 2) with table-wide review_status (Sprint 1), asserted against the
 * live route surface — never a vitest mock (drawings-500/#304 class). All
 * probed endpoints are public reference data: no session seeding, no cookie,
 * and the Origin-free Node fetch is immune to the wrangler-route Host/Origin
 * simulation that 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46;
 * the wrangler.jsonc `routes` binding makes `wrangler dev` present Host/Origin
 * as `http://ebatt.ai`, defeating the `http://localhost:` escape hatch —
 * `npm run preview:local` avoids it for browser-driven runs; see
 * scripts/verify-design-studio-runtime.ts header).
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run preview
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-rack-catalog-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending
 * status + body slice).
 */

import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

interface CabinetProbeRow {
  id?: unknown;
  is_open_frame?: unknown;
  tier_count?: unknown;
  tier_spacing_mm?: unknown;
  tier_depth_positions?: unknown;
  seismic_rating?: unknown;
  max_load_per_tier_kg?: unknown;
  frame_weight_kg?: unknown;
  review_status?: unknown;
}

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function get(path: string): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`);
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body };
}

/** Both catalog routes: { success, result: { cabinets }, metadata: { total } }. */
function cabinetsOf(body: unknown): CabinetProbeRow[] {
  const rows = (body as { result?: { cabinets?: unknown } })?.result?.cabinets;
  return Array.isArray(rows) ? (rows as CabinetProbeRow[]) : [];
}
function errorTypeOf(body: unknown): unknown {
  return (body as { error?: { type?: unknown } })?.error?.type;
}

/** tier_depth_positions must JSON-parse (raw — no src/ import) to an integer array of the given length. */
function isIntArrayOfLength(raw: unknown, length: unknown): boolean {
  if (typeof raw !== "string") return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      Array.isArray(parsed) &&
      parsed.length === length &&
      parsed.every((v) => Number.isInteger(v))
    );
  } catch {
    return false;
  }
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-297 rack-catalog runtime acceptance against ${BASE_URL}`);

  // A1: the plan's runtime gate — the seeded rack rows are reachable via the
  // explicit opt-in filter on a real Workers runtime.
  const rackRes = await get("/api/v1/cabinets?is_open_frame=true");
  const rackRows = cabinetsOf(rackRes.body);
  check(
    "A1: GET ?is_open_frame=true → 2xx, ≥12 rows",
    rackRes.status >= 200 && rackRes.status < 300 && rackRows.length >= 12,
    slice(rackRes),
  );

  // A2: every rack row carries fully-populated tier fields.
  const a2Bad = rackRows.filter(
    (r) =>
      r.is_open_frame !== 1 ||
      !Number.isInteger(r.tier_count) ||
      (r.tier_count as number) < 2 ||
      (r.tier_count as number) > 4 ||
      typeof r.tier_spacing_mm !== "number" ||
      r.tier_spacing_mm <= 0 ||
      typeof r.max_load_per_tier_kg !== "number" ||
      r.max_load_per_tier_kg <= 0 ||
      typeof r.frame_weight_kg !== "number" ||
      r.frame_weight_kg <= 0 ||
      typeof r.seismic_rating !== "string" ||
      r.seismic_rating.length === 0 ||
      !isIntArrayOfLength(r.tier_depth_positions, r.tier_count),
  );
  check(
    "A2: every A1 row has populated, in-range tier fields",
    rackRows.length > 0 && a2Bad.length === 0,
    `${a2Bad.length} offending rows: ${JSON.stringify(a2Bad.slice(0, 2))?.slice(0, 400)}`,
  );

  // A3: the review gate — every seeded rack row is machine-marked unreviewed.
  const a3Bad = rackRows.filter((r) => r.review_status !== "unreviewed");
  check(
    "A3: every A1 row review_status === 'unreviewed'",
    rackRows.length > 0 && a3Bad.length === 0,
    `${a3Bad.length} offending rows: ${JSON.stringify(a3Bad.slice(0, 2))?.slice(0, 400)}`,
  );

  // B1: no leak (Decision-3 assertion) — the no-param default surface is
  // enclosed-only and keeps its EBATT-295 first-row pin.
  const defaultRes = await get("/api/v1/cabinets");
  const defaultRows = cabinetsOf(defaultRes.body);
  const b1Leaks = defaultRows.filter((r) => r.is_open_frame === 1);
  check(
    "B1: GET (no params) → 2xx, ≥42 rows, zero open-frame, rows[0].id === 'cab-telecom-compact'",
    defaultRes.status >= 200 &&
      defaultRes.status < 300 &&
      defaultRows.length >= 42 &&
      b1Leaks.length === 0 &&
      defaultRows[0]?.id === "cab-telecom-compact",
    `${slice(defaultRes)}; rows=${defaultRows.length}; leaks=${b1Leaks.length}; first=${String(defaultRows[0]?.id)}`,
  );

  // B2: table-wide backfill — review_status live on every default-surface row.
  const b2Bad = defaultRows.filter((r) => r.review_status !== "unreviewed");
  check(
    "B2: every B1 row review_status === 'unreviewed'",
    defaultRows.length > 0 && b2Bad.length === 0,
    `${b2Bad.length} offending rows: ${JSON.stringify(b2Bad.slice(0, 2))?.slice(0, 400)}`,
  );

  // C1: opt-all arithmetic — 'all' is exactly the union of the two partitions.
  const allRes = await get("/api/v1/cabinets?is_open_frame=all");
  const allRows = cabinetsOf(allRes.body);
  check(
    "C1: GET ?is_open_frame=all → row count === A1 count + B1 count",
    allRes.status >= 200 &&
      allRes.status < 300 &&
      allRows.length === rackRows.length + defaultRows.length,
    `${slice(allRes)}; all=${allRows.length}, rack=${rackRows.length}, enclosed=${defaultRows.length}`,
  );

  // D1: search parity — the flag threads through /search, and the flag-less
  // search leaks no open-frame row (enclosed matches are allowed).
  const searchRackRes = await get(
    "/api/v1/cabinets/search?is_open_frame=true&query=Rack",
  );
  const searchRackRows = cabinetsOf(searchRackRes.body);
  const searchDefaultRes = await get("/api/v1/cabinets/search?query=Rack");
  const searchLeaks = cabinetsOf(searchDefaultRes.body).filter(
    (r) => r.is_open_frame === 1,
  );
  check(
    "D1: search?is_open_frame=true&query=Rack → 2xx, ≥1 row all open-frame; flag-less search leaks none",
    searchRackRes.status >= 200 &&
      searchRackRes.status < 300 &&
      searchRackRows.length >= 1 &&
      searchRackRows.every((r) => r.is_open_frame === 1) &&
      searchDefaultRes.status >= 200 &&
      searchDefaultRes.status < 300 &&
      searchLeaks.length === 0,
    `${slice(searchRackRes)}; flagged=${searchRackRows.length}; leaks=${searchLeaks.length}`,
  );

  // E1: validation boundary — a bogus flag is a 400 validation_error, never a 500.
  const bogusRes = await get("/api/v1/cabinets?is_open_frame=bogus");
  check(
    "E1: GET ?is_open_frame=bogus → 400 validation_error (never a 500)",
    bogusRes.status === 400 && errorTypeOf(bogusRes.body) === "validation_error",
    slice(bogusRes),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all rack-catalog runtime acceptance assertions passed.");
}

void main();
