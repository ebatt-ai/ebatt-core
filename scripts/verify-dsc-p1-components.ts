/**
 * EBATT-570 §8.A Runtime Acceptance — the power_components catalogue GET on a REAL
 * Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml). vitest mocks the Workers boundary, so only a real
 * response proves the route and its SQL (a 500 here is the drawings-500 class, #304).
 *
 * Legs (browser-free; RA-570 writes nothing; never self-skips — every leg prints PASS or FAIL).
 * a–e are anonymous GETs. f–k PATCH the admin route; they consume, never re-seed, the
 * sessions of legs 0120 (role 'user') and 0140 (role 'admin') — the EBATT-566 precedent.
 * A description edit is accepted; a body that names review_status is refused (EBATT-704).
 *   RA-570a  GET /api/v1/components → 200, success, components is an array,
 *            total === components.length, Cache-Control contains no-store. Passes with
 *            zero rows (dark launch), and SQLite compiles the whole statement, so a
 *            column/JOIN typo in SELECT_VISIBLE fails here as a 500 even on an empty table.
 *   RA-570b  ?type=not_a_type → 400 validation_error.
 *   RA-570c  ?type=rectifier_module&review_status=unreviewed&series=Flatpack2 → 200; every
 *            row matches all three filters and is global or tenant 'ebatt' (localhost
 *            resolves to the default tenant). Binds every optional clause on real D1.
 *            Prints its row count.
 *   RA-570d  ?type=rectifier_module → 200, ≥ 1 seeded row; every row is 'unreviewed', cites
 *            a non-empty source_citation, has u_height null (lives in a sub-rack), a finite
 *            numeric heat_load_w (derived by the 0080 generator), and weight_kg whenever
 *            weight is set. Prints its row count.
 *   RA-570e  ?type=subrack → 200, ≥ 1 seeded row; every row's accepts_module_series is a
 *            non-empty array of non-empty strings and u_height is a 0.5 U step. Prints the
 *            first row id (targetId, the row the PATCH legs target).
 *   RA-570f  PATCH /api/v1/admin/components/{targetId}, no session → 401.
 *   RA-570g  same with the role-'user' session (leg 0120) → 403.
 *   RA-570h  admin session (leg 0140), id ra-570-no-such-row, {description:null} → 404.
 *   RA-570i  admin {review_status:"flagged"} → 400 and error.message contains "reviewer
 *            action"; the anon GET ?type=subrack&review_status=flagged does not contain targetId.
 *   RA-570j  admin {review_status:"unreviewed"} → 400 (a body that names the column is
 *            refused even when the value is unchanged); the anon GET
 *            ?type=subrack&review_status=unreviewed still contains targetId.
 *   RA-570k  admin {power_w:1} → 400 (strict body, D6: a ratings edit is refused).
 * f, g, i, j and k FAIL (never skip) when RA-570e recorded no targetId.
 * RA-580a–i (EBATT-580): admin CSV export → import → export round-trip; see
 * scripts/lib/ebatt-580-csv-legs.ts.
 */
import { probeFetch } from "./lib/probe-fetch";
import { csvRoundTripLegs } from "./lib/ebatt-580-csv-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE as ROLE_UPDATE } from "./seed-admin-role-update-e2e";
import { FIXTURE as EXPERT_REQ } from "./seed-admin-expert-requests-e2e";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** localhost resolves to DEFAULT_TENANT_ID in src/lib/api/tenant.ts. */
const LOCAL_TENANT = "ebatt";
let failures = 0;
/** RA-570e's first sub-rack id; Sprint 6's PATCH legs target it. */
let targetId: string | null = null;

interface ComponentRow {
  id?: unknown;
  component_type?: unknown;
  review_status?: unknown;
  series?: unknown;
  tenant_id?: unknown;
  source_citation?: unknown;
  u_height?: unknown;
  heat_load_w?: unknown;
  weight?: unknown;
  weight_kg?: unknown;
  accepts_module_series?: unknown;
}

interface ListBody {
  success?: boolean;
  result?: { components?: ComponentRow[]; total?: number };
  error?: { type?: string };
}

interface PatchBody {
  success?: boolean;
  result?: { component?: ComponentRow | null };
  error?: { type?: string; message?: unknown };
}

interface PatchResponse {
  status: number;
  /** null when the response is not JSON. */
  body: PatchBody | null;
}

interface ListResponse {
  status: number;
  /** null when the response is not JSON (e.g. an HTML 500 page). */
  body: ListBody | null;
  cache: string | null;
}

/** `PASS  RA-570x` lines are what scripts/ra-floor-guard.sh counts. */
async function leg(name: string, run: () => Promise<string | null>, note?: () => string): Promise<void> {
  const problem = await run().catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`);
  if (problem === null) console.log(`PASS  ${name}${note ? ` (${note()})` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}: ${problem}`);
  }
}

async function list(query: string): Promise<ListResponse> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components${query}`, undefined, {
    label: `dsc-p1-components GET ${query || "(no query)"}`,
  });
  let body: ListBody | null = null;
  try {
    body = JSON.parse(r.text) as ListBody;
  } catch {
    body = null; // reported by the leg as a non-JSON status, never thrown out of main
  }
  return { status: r.status, body, cache: r.headers.get("cache-control") };
}

async function patch(id: string, payload: unknown, session?: string): Promise<PatchResponse> {
  // No Origin header: the same-origin path of authenticateRequest's session check.
  const r = await probeFetch(`${BASE_URL}/api/v1/admin/components/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      ...(session ? { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` } : {}),
    },
    body: JSON.stringify(payload),
  }, { label: `dsc-p1-components PATCH ${id}` });
  let body: PatchBody | null = null;
  try {
    body = JSON.parse(r.text) as PatchBody;
  } catch {
    body = null; // reported by the leg as a non-JSON status, never thrown out of main
  }
  return { status: r.status, body };
}

/** RA-570e must have recorded a target; the PATCH legs FAIL (never skip) without one. */
function needTarget(): string {
  if (targetId === null) throw new Error("no targetId (RA-570e failed)");
  return targetId;
}

/** PATCH `targetId` as admin and require `expected` status. */
async function expectPatch(payload: unknown, expected: number, session?: string): Promise<string | null> {
  const { status, body } = await patch(needTarget(), payload, session);
  return status === expected ? null : `status ${status} (expected ${expected})${body ? "" : ", non-JSON body"}`;
}

/** Whether the anon subrack list for `reviewStatus` contains targetId; a string is the leg's problem. */
async function listContainsTarget(reviewStatus: "flagged" | "unreviewed"): Promise<boolean | string> {
  const { status, body } = await list(`?type=subrack&review_status=${reviewStatus}`);
  if (status !== 200) return `${reviewStatus} GET status ${status} (expected 200)`;
  const components = body?.result?.components;
  if (!Array.isArray(components)) return `${reviewStatus} GET result.components is not an array`;
  return components.some((c) => c.id === targetId);
}

/** RA-570f–k: every write is refused, so no seeded row changes and there is nothing to restore. */
async function patchLegs(): Promise<void> {
  const admin = ROLE_UPDATE.adminSessionId;
  await leg("RA-570f", () => expectPatch({ description: "RA-570f" }, 401));
  await leg("RA-570g", () => expectPatch({ description: "RA-570f" }, 403, EXPERT_REQ.userSessionId));
  await leg("RA-570h", async () => {
    const { status } = await patch("ra-570-no-such-row", { description: null }, admin);
    return status === 404 ? null : `status ${status} (expected 404)`;
  });
  await leg("RA-570i", async () => {
    const { status, body } = await patch(needTarget(), { review_status: "flagged" }, admin);
    if (status !== 400) return `status ${status} (expected 400)`;
    const message = body?.error?.message;
    if (typeof message !== "string" || !message.includes("reviewer action")) {
      return `error.message ${String(message)} lacks "reviewer action"`;
    }
    const seen = await listContainsTarget("flagged");
    if (typeof seen === "string") return seen;
    return seen ? `flagged GET contains ${targetId} (status was written)` : null;
  });
  await leg("RA-570j", async () => {
    const { status, body } = await patch(needTarget(), { review_status: "unreviewed" }, admin);
    if (status !== 400) return `status ${status} (expected 400)`;
    if (body?.error?.type !== "validation_error") return `error.type ${String(body?.error?.type)}`;
    const seen = await listContainsTarget("unreviewed");
    if (typeof seen === "string") return seen;
    return seen ? null : `unreviewed GET does not contain ${targetId}`;
  });
  await leg("RA-570k", () => expectPatch({ power_w: 1 }, 400, admin));
}

function rowMismatch(row: ComponentRow, index: number): string | null {
  if (row.component_type !== "rectifier_module") return `row ${index} component_type=${String(row.component_type)}`;
  if (row.review_status !== "unreviewed") return `row ${index} review_status=${String(row.review_status)}`;
  if (row.series !== "Flatpack2") return `row ${index} series=${String(row.series)}`;
  if (row.tenant_id !== null && row.tenant_id !== LOCAL_TENANT) return `row ${index} tenant_id=${String(row.tenant_id)}`;
  return null;
}

function rectifierProblem(row: ComponentRow, index: number): string | null {
  if (row.review_status !== "unreviewed") return `row ${index} review_status=${String(row.review_status)}`;
  if (typeof row.source_citation !== "string" || row.source_citation.trim() === "") return `row ${index} has no source_citation`;
  if (row.u_height !== null) return `row ${index} u_height=${String(row.u_height)} (expected null)`;
  if (typeof row.heat_load_w !== "number" || !Number.isFinite(row.heat_load_w)) return `row ${index} heat_load_w=${String(row.heat_load_w)}`;
  if (row.weight !== null && typeof row.weight_kg !== "number") return `row ${index} weight set but weight_kg=${String(row.weight_kg)}`;
  return null;
}

function subrackProblem(row: ComponentRow, index: number): string | null {
  const series = row.accepts_module_series;
  if (!Array.isArray(series) || series.length < 1 || !series.every((s) => typeof s === "string" && s.trim() !== "")) {
    return `row ${index} accepts_module_series=${JSON.stringify(series)}`;
  }
  if (typeof row.u_height !== "number" || row.u_height % 0.5 !== 0) return `row ${index} u_height=${String(row.u_height)}`;
  return null;
}

/** GET `query`, require 200 and ≥ 1 row, then return the first row's problem (or null). */
async function seededLeg(query: string, check: (row: ComponentRow, index: number) => string | null,
  seen: (rows: ComponentRow[]) => void): Promise<string | null> {
  const { status, body } = await list(query);
  if (status !== 200) return `status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
  const components = body?.result?.components;
  if (!Array.isArray(components)) return "result.components is not an array";
  if (components.length < 1) return "0 rows (expected ≥ 1 seeded row from 0080)";
  seen(components);
  for (const [i, row] of components.entries()) {
    const problem = check(row, i);
    if (problem) return problem;
  }
  return null;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-570/580 dsc-p1-components against ${BASE_URL}`);

  let rowsVisible = 0;
  await leg("RA-570a", async () => {
    const { status, body, cache } = await list("");
    if (status !== 200) return `status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
    if (body?.success !== true) return "success !== true";
    const components = body.result?.components;
    if (!Array.isArray(components)) return "result.components is not an array";
    if (body.result?.total !== components.length) return `total ${body.result?.total} !== ${components.length}`;
    if (!cache?.includes("no-store")) return `Cache-Control "${cache}" lacks no-store`;
    rowsVisible = components.length;
    return null;
  }, () => `${rowsVisible} rows`);

  await leg("RA-570b", async () => {
    const { status, body } = await list("?type=not_a_type");
    if (status !== 400) return `status ${status} (expected 400)`;
    if (body?.error?.type !== "validation_error") return `error.type ${String(body?.error?.type)}`;
    return null;
  });

  let rowCount = 0;
  await leg("RA-570c", async () => {
    const { status, body } = await list("?type=rectifier_module&review_status=unreviewed&series=Flatpack2");
    if (status !== 200) return `status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
    const components = body?.result?.components;
    if (!Array.isArray(components)) return "result.components is not an array";
    rowCount = components.length;
    for (const [i, row] of components.entries()) {
      const mismatch = rowMismatch(row, i);
      if (mismatch) return mismatch;
    }
    return null;
  }, () => `${rowCount} rows`);

  let rectifierCount = 0;
  await leg("RA-570d", () => seededLeg("?type=rectifier_module", rectifierProblem, (rows) => {
    rectifierCount = rows.length;
  }), () => `${rectifierCount} rows`);

  await leg("RA-570e", () => seededLeg("?type=subrack", subrackProblem, (rows) => {
    targetId = typeof rows[0].id === "string" ? rows[0].id : null;
  }), () => `targetId=${targetId}`);

  await patchLegs();
  await csvRoundTripLegs(leg, BASE_URL, ROLE_UPDATE.adminSessionId, EXPERT_REQ.userSessionId);

  console.log(`[§8.A] EBATT-570/580: ${failures === 0 ? "all legs passed" : `${failures} leg(s) failed`}`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error: unknown) => {
  console.log(`FAIL  EBATT-570 probe crashed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
