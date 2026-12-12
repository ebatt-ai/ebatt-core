/**
 * EBATT-688 §8.A Runtime Acceptance — organisation overlays on a real preview.
 *
 * Browser-free. Runs against `npm run preview` (BASE_URL defaults to
 * http://localhost:8788) whose local D1 is migrated through 0098:
 *
 *   npm run verify -- org-overlays
 *
 * The probe writes exactly ONE row through the shared local-D1 handle
 * (`scripts/lib/local-d1-sqlite.ts` `runSqlite`):
 * (`org_kereru`, `prd_pc_eltek-flatpack-s-48-1800-he`, `hidden = 1`), and deletes it in a
 * `finally`. It never overwrites another row: the preconditions refuse to run when that pair
 * already has one.
 *
 * Legs (each prints `PASS  RA-688x — …` / `FAIL  RA-688x — …`; exit 1 on any FAIL):
 *   RA-688-pre the product row exists; no overlay row exists for the pair; both hosts answer the
 *              anonymous rectifier list 200 with the module present; snapshots are captured.
 *   RA-688a    after the insert (confirmed in local D1) the Kereru-host rectifier list is 200 and
 *              equals the before snapshot minus HIDDEN — exactly one id fewer.
 *   RA-688b    the same request on the default host (tenant `ebatt`, owner `org_ebatt`) is 200 and
 *              equals its before snapshot, HIDDEN included: the control host is unchanged.
 *   RA-688c    anonymous POST /api/v1/equipment-racks/optimize with the hidden module on the
 *              Kereru host is 400 `validation_error`, `details.code` `unknown_component`, the id
 *              in `details.componentIds`; the same body on the default host is 200 `success: true`.
 *   RA-688d    after the delete (0 rows) each host's full anonymous component list equals its
 *              before snapshot AND the pre-migration ADR-026 rule computed from local D1 with the
 *              probe's own copy of the three clauses.
 *
 * The probe imports nothing from `src/lib/components/visibility.ts`, so a resolver defect cannot
 * also bend the expectation. Ids are compared as SORTED arrays: the route orders by
 * (component_type, id) while the D1 rule query orders by id. If the two disagree the differing
 * ids are printed and the leg FAILS — never filter the D1 side to make it match.
 *
 * Kereru-host requests use `node:http` `request()` (WHATWG fetch drops an explicit `host`
 * header). The leg is self-contained, so the manifest carries no `# ra-shard: all`.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-688-probe", "x-forwarded-for": "127.0.0.1",
};

const HIDDEN = "eltek-flatpack-s-48-1800-he";
const PRODUCT = `prd_pc_${HIDDEN}`;
const SHELF = "eltek-flatpack-s-shelf-1u-19in-6pos";
const OVERLAY_ORG = "org_kereru";
const RECTIFIER_PATH = "/api/v1/components?type=rectifier_module";
const FULL_PATH = "/api/v1/components";
const OPTIMIZE_PATH = "/api/v1/equipment-racks/optimize";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const DETAIL_MAX_CHARS = 300;
/** Cap on the ids quoted when two id sets differ, so a broken leg stays readable. */
const DIFF_IDS_SHOWN = 12;

/** host null = the preview's own host (localhost → tenant `ebatt`). */
type Host = "kereru" | "ebatt";

const HOSTS: Record<Host, string | null> = { kereru: KERERU_HOST, ebatt: null };
/** Host → tenant id the route resolves (kereru.example via scripts/fixtures/test-tenant.sql; localhost via tenant.ts). */
const TENANT: Record<Host, string> = { kereru: "kereru", ebatt: "ebatt" };

/** The request body RA-688c posts: a valid 6 kW n+1 demand naming the hidden module. */
const OPTIMIZE_BODY = {
  demand: {
    derived: {
      rectificationKw: 6,
      voltageDc: 48,
      redundancy: "n+1",
      moduleComponentId: HIDDEN,
      subrackComponentId: SHELF,
    },
  },
};

interface HostResponse { status: number; json: Record<string, unknown> | null; raw: string }
interface CallOptions { method?: string; body?: unknown }
interface ComponentList { status: number; ids: string[]; raw: string }
interface Snapshot { rectifiers: string[]; full: string[] }

function parseJson(raw: string): Record<string, unknown> | null {
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; } // non-JSON: legs report raw
}

/** A request with an explicit Host (null = the preview's own host via probeFetch). */
async function call(path: string, host: string | null, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...CLIENT_HEADERS, "accept-encoding": "identity" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  const method = opts.method ?? "GET";
  if (host === null) {
    const r = await probeFetch(`${BASE_URL}${path}`, { method, body: payload, headers },
      { timeoutMs: TIMEOUT_MS, label: `EBATT-688 ${method} ${path}` });
    return { status: r.status, json: parseJson(r.text), raw: r.text };
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: BASE.hostname, port: BASE.port, path, method,
      headers: { ...headers, host, connection: "close" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, json: parseJson(raw), raw });
      });
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-688 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

/** Component ids in the GET /api/v1/components envelope's `result.components`. */
function componentIds(json: Record<string, unknown> | null): string[] {
  const body = (json?.result ?? {}) as Record<string, unknown>;
  const components = Array.isArray(body.components) ? body.components : [];
  return components.map((c) => String((c as Record<string, unknown>).id));
}

async function list(path: string, host: Host): Promise<ComponentList> {
  const r = await call(path, HOSTS[host]);
  return { status: r.status, ids: componentIds(r.json), raw: r.raw };
}

const sorted = (ids: readonly string[]): string[] => [...ids].sort();
const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** Ids in `actual` but not `expected`, plus the reverse, capped for the detail line. */
function diff(actual: readonly string[], expected: readonly string[]): string {
  const a = sorted(actual);
  const e = sorted(expected);
  const missing = e.filter((id) => !a.includes(id));
  const extra = a.filter((id) => !e.includes(id));
  return `missing=[${missing.slice(0, DIFF_IDS_SHOWN).join(",")}] extra=[${extra.slice(0, DIFF_IDS_SHOWN).join(",")}]`;
}

/** SQL-safe literal: every value the probe interpolates is a validated constant. */
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  return `'${value}'`;
}

function productExists(): boolean {
  const rows = runSqlite(`SELECT id FROM products
 WHERE id = ${lit(PRODUCT)} AND spec_table = 'power_components' AND spec_id = ${lit(HIDDEN)}`);
  return rows.length === 1;
}
function pairOverlayCount(): number {
  const rows = runSqlite(`SELECT COUNT(*) AS n FROM org_overlays
 WHERE org_id = ${lit(OVERLAY_ORG)} AND product_id = ${lit(PRODUCT)}`);
  return Number(rows[0]?.n ?? 0);
}
function totalOverlayCount(): number {
  const rows = runSqlite("SELECT COUNT(*) AS n FROM org_overlays");
  return Number(rows[0]?.n ?? 0);
}
/** Insert/update the one fixture row. The probe only writes this pair. */
function seedOverlay(): void {
  runSqlite(`INSERT INTO org_overlays (org_id, product_id, hidden) VALUES (${lit(OVERLAY_ORG)}, ${lit(PRODUCT)}, 1)
 ON CONFLICT (org_id, product_id) DO UPDATE SET hidden = 1, updated_at = datetime('now')`);
}
/** Delete the one fixture row; idempotent, so `finally` can always call it. */
function deleteOverlay(): void {
  runSqlite(`DELETE FROM org_overlays WHERE org_id = ${lit(OVERLAY_ORG)} AND product_id = ${lit(PRODUCT)}`);
}

/** The tenant's catalog_scope from local D1; unknown values fall back to the column default. */
function catalogScope(tenantId: string): string {
  const rows = runSqlite(`SELECT catalog_scope FROM tenants WHERE id = ${lit(tenantId)}`);
  const value = String(rows[0]?.catalog_scope ?? "");
  return value === "global" || value === "tenant_only" || value === "tenant_plus_global"
    ? value : "tenant_plus_global";
}

/**
 * The pre-migration ADR-026 rule for one tenant, run against local D1: the probe's OWN copy of the
 * three clauses (SPEC §8.A), never imported from `src/lib/components/*`. The route's default filter
 * is `sector = 'dc_power'` with no type and `review_status = 'all'`.
 */
function preMigrationIds(tenantId: string): string[] {
  const scope = catalogScope(tenantId);
  const clause = scope === "global" ? "pc.tenant_id IS NULL"
    : scope === "tenant_only" ? `pc.tenant_id = ${lit(tenantId)}`
    : `(pc.tenant_id IS NULL OR pc.tenant_id = ${lit(tenantId)})`;
  return runSqlite(`SELECT pc.id FROM power_components pc
 WHERE ${clause} AND pc.sector = 'dc_power' ORDER BY pc.id`).map((row) => String(row.id));
}

/** Preconditions and the before snapshots; throws once the FAIL line is printed. */
async function preconditions(): Promise<Record<Host, Snapshot>> {
  const productOk = productExists();
  const pairEmpty = pairOverlayCount() === 0;
  const pbRect = await list(RECTIFIER_PATH, "kereru");
  const ebRect = await list(RECTIFIER_PATH, "ebatt");
  const pbFull = await list(FULL_PATH, "kereru");
  const ebFull = await list(FULL_PATH, "ebatt");
  const listsOk = [pbRect, ebRect, pbFull, ebFull].every((r) => r.status === HTTP_OK);
  const moduleVisible = pbRect.ids.includes(HIDDEN) && ebRect.ids.includes(HIDDEN);
  check("RA-688-pre", productOk && pairEmpty && listsOk && moduleVisible,
    `product=${productOk}, pair-overlays=${pairEmpty ? "0" : "present"}, ` +
    `rect kereru ${pbRect.status}/${pbRect.ids.length} ebatt ${ebRect.status}/${ebRect.ids.length}, ` +
    `full kereru ${pbFull.status}/${pbFull.ids.length} ebatt ${ebFull.status}/${ebFull.ids.length}, ` +
    `hidden-visible=${moduleVisible}`);
  if (!(productOk && pairEmpty && listsOk && moduleVisible)) throw new Error("RA-688 preconditions failed");
  return {
    kereru: { rectifiers: pbRect.ids, full: pbFull.ids },
    ebatt: { rectifiers: ebRect.ids, full: ebFull.ids },
  };
}

/** RA-688a: after the insert, the Kereru list drops exactly the hidden module. */
async function legA(before: Record<Host, Snapshot>): Promise<void> {
  seedOverlay();
  const after = await list(RECTIFIER_PATH, "kereru");
  const expected = before.kereru.rectifiers.filter((id) => id !== HIDDEN);
  const ok = after.status === HTTP_OK && pairOverlayCount() === 1 &&
    sameIds(after.ids, expected) && !after.ids.includes(HIDDEN) &&
    after.ids.length === before.kereru.rectifiers.length - 1;
  check("RA-688a", ok,
    `row=${pairOverlayCount()}, list ${after.status}/${after.ids.length} ` +
    `(before ${before.kereru.rectifiers.length}), hidden-present=${after.ids.includes(HIDDEN)}` +
    (ok ? "" : `; ${diff(after.ids, expected)}`));
}

/** RA-688b: the control host is unchanged and still lists the module. */
async function legB(before: Record<Host, Snapshot>): Promise<void> {
  const after = await list(RECTIFIER_PATH, "ebatt");
  const ok = after.status === HTTP_OK && sameIds(after.ids, before.ebatt.rectifiers) &&
    after.ids.includes(HIDDEN);
  check("RA-688b", ok,
    `list ${after.status}/${after.ids.length} (before ${before.ebatt.rectifiers.length}), ` +
    `hidden-present=${after.ids.includes(HIDDEN)}` + (ok ? "" : `; ${diff(after.ids, before.ebatt.rectifiers)}`));
}

/** RA-688c: the hidden module is rejected by optimise on its own site, accepted on the control. */
async function legC(): Promise<void> {
  const hiddenSide = await call(OPTIMIZE_PATH, HOSTS.kereru, { method: "POST", body: OPTIMIZE_BODY });
  const error = (hiddenSide.json?.error ?? {}) as Record<string, unknown>;
  const details = (error.details ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(details.componentIds) ? details.componentIds.map(String) : [];
  const rejected = hiddenSide.status === HTTP_BAD_REQUEST && error.type === "validation_error" &&
    details.code === "unknown_component" && ids.includes(HIDDEN);
  const control = await call(OPTIMIZE_PATH, HOSTS.ebatt, { method: "POST", body: OPTIMIZE_BODY });
  const accepted = control.status === HTTP_OK && control.json?.success === true;
  check("RA-688c", rejected && accepted,
    `kereru ${hiddenSide.status} type=${String(error.type)} code=${String(details.code)} ids=[${ids.join(",")}]; ` +
    `ebatt ${control.status} success=${String(control.json?.success)}` +
    (rejected ? "" : `; ${clip(hiddenSide.raw)}`) +
    (accepted ? "" : `; ${clip(control.raw)}`));
}

/** RA-688d: with the row deleted, both hosts match their snapshots and the pre-migration rule. */
async function legD(before: Record<Host, Snapshot>): Promise<void> {
  deleteOverlay();
  const remaining = totalOverlayCount();
  const pb = await list(FULL_PATH, "kereru");
  const eb = await list(FULL_PATH, "ebatt");
  const pbExpected = preMigrationIds(TENANT.kereru);
  const ebExpected = preMigrationIds(TENANT.ebatt);
  const pbOk = pb.status === HTTP_OK && sameIds(pb.ids, before.kereru.full) && sameIds(pb.ids, pbExpected);
  const ebOk = eb.status === HTTP_OK && sameIds(eb.ids, before.ebatt.full) && sameIds(eb.ids, ebExpected);
  check("RA-688d", remaining === 0 && pbOk && ebOk,
    `org_overlays=${remaining}, kereru list ${pb.status}/${pb.ids.length} ` +
    `(before ${before.kereru.full.length}, d1 ${pbExpected.length}), ` +
    `ebatt list ${eb.status}/${eb.ids.length} (before ${before.ebatt.full.length}, d1 ${ebExpected.length})` +
    (pbOk ? "" : `; kereru ${diff(pb.ids, before.kereru.full)} vs d1 ${diff(pb.ids, pbExpected)}`) +
    (ebOk ? "" : `; ebatt ${diff(eb.ids, before.ebatt.full)} vs d1 ${diff(eb.ids, ebExpected)}`));
}

async function main(): Promise<void> {
  try {
    const before = await preconditions();
    console.log(`EBATT-688 overlays: one hidden row on ${PRODUCT}; BASE_URL=${BASE_URL}`);
    await legA(before);
    await legB(before);
    await legC();
    await legD(before);
  } finally {
    // The probe's only write; idempotent, so it runs whether or not a leg threw.
    try { deleteOverlay(); } catch (err) {
      console.error(`EBATT-688 cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failures.length > 0) {
    console.error(`EBATT-688: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-688: all legs passed");
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-688 — probe aborted: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
