/**
 * EBATT-704 §8.A Runtime Acceptance — no runtime path raises a catalogue review_status.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated and seeded:
 *
 *   npm run verify -- unevidenced-writers-closed
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`), own fixtures only: one global controller component
 * (`ra-704-ctrl`), its product `prd_pc_ra-704-ctrl` (created by the same two
 * registry statements the runtime sync runs), and one ebatt admin
 * (`ra704-admin@example.test`, org_ebatt admin, forged session). Everything is
 * deleted again in a `finally`: products by fixture id, the probe cabinet and its
 * product, the component, then the admin's memberships/session/user.
 *
 * Legs (each prints `PASS  RA-704a` … `PASS  RA-704e`; main exits 1 on any FAIL):
 *   RA-704a  PATCH /api/v1/admin/components/ra-704-ctrl with {"review_status":...}
 *            is refused 400 naming the reviewer action, and the row stays unreviewed.
 *   RA-704b  the same route still accepts {"description":...}: PATCH 200, and an
 *            anonymous GET /api/v1/products/prd_pc_ra-704-ctrl shows the new
 *            description with review_status still unreviewed.
 *   RA-704c  POST /api/v1/components/import with a `verified` review_status cell
 *            returns 200, updated=1, ignoredReviewStatus=1, and neither the row nor
 *            its product changes status.
 *   RA-704d  the same for POST /api/v1/cabinets/import: imported=1,
 *            ignoredReviewStatus=1, the new cabinet and its prd_cab_ product stay
 *            unreviewed.
 *   RA-704e  the rectifier baseline read before RA-704a is unchanged and every row
 *            is still unreviewed (never an absolute count).
 *
 * The control product must exist before RA-704a because that leg is refused and
 * never syncs (A7): its absence prints `FAIL  RA-704a` instead of a later 404.
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS } from "../src/lib/components/types";
import { brandsFromManufacturersSql, productsFromPowerComponentsSql } from "../src/lib/products/registry-writer";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const DETAIL_MAX_CHARS = 300;
// Spaces are allowed: CABINET_NAME is interpolated as one quoted literal and a space cannot end it.
const SQL_SAFE = /^[A-Za-z0-9 @._-]{1,128}$/;

const ADMIN = {
  id: "704e0000-0000-4000-8000-000000000001",
  email: "ra704-admin@example.test",
  sessionId: "704e0000-0000-4000-8000-000000000002",
};
const COMPONENT_ID = "ra-704-ctrl";
const COMPONENT_PRODUCT = "prd_pc_ra-704-ctrl";
const CABINET_NAME = "RA-704 probe cabinet";
const DESCRIPTION = "RA-704 probe description";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${ADMIN.sessionId}`;
const CABINET_CSV_HEADER = "name,category,width_mm,height_mm,depth_mm,review_status";
const CABINET_CSV_ROW = `${CABINET_NAME},telecom,600,2000,600,verified`;

/** The controller row as one CSV line (cell values keyed by column name; empty = schema default/null). */
const CONTROLLER: Readonly<Record<string, string>> = {
  id: COMPONENT_ID,
  component_type: "controller",
  sector: "dc_power",
  tenant_id: "",
  manufacturer: "Eltek",
  model_number: "RA-704-CTRL",
  name: "RA-704 probe controller",
  source_citation: "RA-704 fixture",
  review_status: "verified",
  data_vintage: "ra-2026-11",
};
const COMPONENT_CSV = [
  COMPONENT_CSV_COLUMNS.join(","),
  COMPONENT_CSV_COLUMNS.map((c) => CONTROLLER[c] ?? "").join(","),
].join("\n");

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

/** Deletes every fixture this probe writes, in FK-safe order. Runs before seeding and in `finally`. */
function cleanup(): void {
  runSqlite(`DELETE FROM products WHERE id = ${lit(COMPONENT_PRODUCT)}
   OR (spec_table = 'cabinets' AND spec_id IN (SELECT id FROM cabinets WHERE name = ${lit(CABINET_NAME)}));
DELETE FROM cabinets WHERE name = ${lit(CABINET_NAME)};
DELETE FROM power_components WHERE id = ${lit(COMPONENT_ID)};
DELETE FROM memberships WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM user_sessions WHERE user_id = ${lit(ADMIN.id)};
DELETE FROM users WHERE id = ${lit(ADMIN.id)};`);
}

/** One scalar from the local D1 file (the FIRST column of the first row), or null. */
function scalar(sql: string): string | null {
  const row = runSqlite(sql)[0];
  if (row === undefined) return null;
  const value = Object.values(row)[0];
  return value === null || value === undefined ? null : String(value);
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number,
  name, source_citation, review_status, data_vintage)
VALUES (${lit(COMPONENT_ID)}, 'controller', NULL,
  (SELECT id FROM manufacturers WHERE name = 'Eltek'), 'RA-704-CTRL',
  'RA-704 probe controller', 'RA-704 fixture', 'unreviewed', 'ra-2026-11');
INSERT OR REPLACE INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${lit(ADMIN.id)}, ${lit(ADMIN.email)}, 1, 'example.test', 'business', 'RA', '704', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(ADMIN.id)}, 'org_ebatt', 'admin', 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${lit(ADMIN.sessionId)}, ${lit(ADMIN.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1);`);
  // The same two statements syncProductFromSource runs, so RA-704a has a product to read.
  runSqlite(brandsFromManufacturersSql(
    `m.id = (SELECT manufacturer_id FROM power_components WHERE id = ${lit(COMPONENT_ID)})`));
  runSqlite(productsFromPowerComponentsSql(`pc.id = ${lit(COMPONENT_ID)}`));
}

interface Resp { status: number; json: Record<string, unknown> | null; raw: string }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: the leg reports raw
}

/** One same-origin request (no Origin header). Content-type and cookie only when given. */
async function request(
  path: string,
  init: { method?: string; body?: string; contentType?: string; cookie?: string } = {},
): Promise<Resp> {
  const headers: Record<string, string> = {};
  if (init.contentType) headers["content-type"] = init.contentType;
  if (init.cookie) headers.cookie = init.cookie;
  const method = init.method ?? "GET";
  const r = await probeFetch(`${BASE_URL}${path}`, { method, body: init.body, headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-704 ${method} ${path}` });
  return { status: r.status, json: parseJson(r.text), raw: r.text };
}

const result = (r: Resp): Record<string, unknown> => (r.json?.result ?? {}) as Record<string, unknown>;
const errorMessage = (r: Resp): string => {
  const err = r.json?.error as Record<string, unknown> | undefined;
  return typeof err?.message === "string" ? err.message : "";
};
const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, problem: string | null): void {
  if (problem === null) { console.log(`PASS  ${name}`); return; }
  failures.push(name);
  console.log(`FAIL  ${name}: ${problem}`);
}

/** id → review_status of every global rectifier row, from the public list route. */
async function rectifierBaseline(): Promise<Map<string, string>> {
  const r = await request("/api/v1/components?type=rectifier_module&review_status=all");
  const components = result(r).components;
  if (r.status !== HTTP_OK || !Array.isArray(components)) {
    throw new Error(`rectifier baseline: status ${r.status} ${clip(r.raw)}`);
  }
  return new Map((components as Record<string, unknown>[]).map((c) => [String(c.id), String(c.review_status)]));
}

async function legA(): Promise<string | null> {
  const patched = await request(`/api/v1/admin/components/${COMPONENT_ID}`, {
    method: "PATCH", contentType: "application/json", body: JSON.stringify({ review_status: "verified" }), cookie: COOKIE,
  });
  const status = scalar(`SELECT review_status FROM power_components WHERE id = ${lit(COMPONENT_ID)}`);
  const refused = patched.status === HTTP_BAD_REQUEST && errorMessage(patched).includes("reviewer action");
  if (!refused) return `PATCH ${patched.status} message="${errorMessage(patched)}"; ${clip(patched.raw)}`;
  if (status !== "unreviewed") return `row review_status=${status} after a refused PATCH`;
  return null;
}

async function legB(): Promise<string | null> {
  const patched = await request(`/api/v1/admin/components/${COMPONENT_ID}`, {
    method: "PATCH", contentType: "application/json", body: JSON.stringify({ description: DESCRIPTION }), cookie: COOKIE,
  });
  if (patched.status !== HTTP_OK) return `description PATCH ${patched.status}; ${clip(patched.raw)}`;
  const component = result(patched).component as Record<string, unknown> | undefined;
  if (component?.description !== DESCRIPTION) return `PATCH result.component.description=${String(component?.description)}`;
  const product = await request(`/api/v1/products/${COMPONENT_PRODUCT}`);
  const view = result(product).product as Record<string, unknown> | undefined;
  const spec = result(product).spec as Record<string, unknown> | undefined;
  if (product.status !== HTTP_OK) return `product GET ${product.status}; ${clip(product.raw)}`;
  if (view?.review_status !== "unreviewed") return `product review_status=${String(view?.review_status)}`;
  if (spec?.description !== DESCRIPTION) return `spec.description=${String(spec?.description)}`;
  return null;
}

async function legC(): Promise<string | null> {
  const imported = await request("/api/v1/components/import", {
    method: "POST", contentType: "text/csv", body: COMPONENT_CSV, cookie: COOKIE,
  });
  if (imported.status !== HTTP_OK) return `import ${imported.status}; ${clip(imported.raw)}`;
  const body = result(imported);
  if (body.updated !== 1) return `result.updated=${String(body.updated)}`;
  if (JSON.stringify(body.errors) !== "[]") return `result.errors=${clip(body.errors)}`;
  if (body.ignoredReviewStatus !== 1) return `result.ignoredReviewStatus=${String(body.ignoredReviewStatus)}`;
  const componentStatus = scalar(`SELECT review_status FROM power_components WHERE id = ${lit(COMPONENT_ID)}`);
  if (componentStatus !== "unreviewed") return `row review_status=${componentStatus}`;
  const productStatus = scalar(`SELECT review_status FROM products WHERE id = ${lit(COMPONENT_PRODUCT)}`);
  if (productStatus !== "unreviewed") return `product review_status=${productStatus}`;
  return null;
}

async function legD(): Promise<string | null> {
  const before = scalar(`SELECT COUNT(*) FROM cabinets WHERE name = ${lit(CABINET_NAME)}`);
  if (before !== "0") return `${before} cabinet(s) named ${CABINET_NAME} before the import`;
  const imported = await request("/api/v1/cabinets/import", {
    method: "POST", contentType: "text/csv", body: [CABINET_CSV_HEADER, CABINET_CSV_ROW].join("\n"), cookie: COOKIE,
  });
  if (imported.status !== HTTP_OK) return `import ${imported.status}; ${clip(imported.raw)}`;
  const body = result(imported);
  if (body.imported !== 1) return `result.imported=${String(body.imported)}`;
  if (body.ignoredReviewStatus !== 1) return `result.ignoredReviewStatus=${String(body.ignoredReviewStatus)}`;
  const cabinetId = scalar(`SELECT id FROM cabinets WHERE name = ${lit(CABINET_NAME)}`);
  if (cabinetId === null) return "the imported cabinet is absent from local D1";
  const cabinetStatus = scalar(`SELECT review_status FROM cabinets WHERE id = ${lit(cabinetId)}`);
  if (cabinetStatus !== "unreviewed") return `cabinet review_status=${cabinetStatus}`;
  const productStatus = scalar(`SELECT review_status FROM products WHERE id = ${lit(`prd_cab_${cabinetId}`)}`);
  if (productStatus !== "unreviewed") return `cabinet product review_status=${productStatus}`;
  return null;
}

async function legE(baseline: Map<string, string>): Promise<string | null> {
  const after = await rectifierBaseline();
  if (after.size !== baseline.size) return `rectifier count moved ${baseline.size} -> ${after.size}`;
  for (const [id, status] of baseline) {
    if (!after.has(id)) return `rectifier ${id} disappeared`;
    if (after.get(id) !== status) return `rectifier ${id} status moved ${status} -> ${String(after.get(id))}`;
    if (after.get(id) !== "unreviewed") return `rectifier ${id} status=${String(after.get(id))}`;
  }
  return null;
}

async function main(): Promise<void> {
  try {
    seed();
    console.log(`EBATT-704 seeded ${COMPONENT_ID} + ${COMPONENT_PRODUCT} and admin ${ADMIN.email}; BASE_URL=${BASE_URL}`);
    const product = scalar(`SELECT id FROM products WHERE id = ${lit(COMPONENT_PRODUCT)}`);
    if (product === null) {
      // A7 guard: record the failure and fall through to the exit check after `finally`.
      // No `return` here — leaving `main` from inside the `try` would skip that check.
      check("RA-704a", `${COMPONENT_PRODUCT} absent after seeding`);
    } else {
      const baseline = await rectifierBaseline();
      for (const [name, run] of [
        ["RA-704a", legA], ["RA-704b", legB], ["RA-704c", legC], ["RA-704d", legD],
      ] as const) {
        check(name, await run().catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`));
      }
      check("RA-704e", await legE(baseline).catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`));
    }
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-704: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-704: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-704 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
