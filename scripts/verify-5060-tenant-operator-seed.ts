/**
 * EBATT-960 §8.A Runtime Acceptance — the operator tenant seed makes its host serve the seeded
 * brand on a real Workers preview, and the host falls back to the default site without it.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- 5060-tenant-operator-seed
 *   OPERATOR_TENANT_SEED="$(ls scripts/ops/tenants/*.sql)" \
 *     npx tsx scripts/verify-5060-tenant-operator-seed.ts --seed-only
 *
 * Browser-free, GET-only. The probe contains no customer token: `OPERATOR_TENANT_SEED` names the
 * seed file, and the id, organisation, hosts and brand values are derived from that file and the
 * preview's local D1. `5060a` runs before the seed because the resolver caches a Host in AI_CACHE;
 * the cache keys are cleared before it and in `finally`, so a rerun inside the cache hour still
 * proves the fallback. The local R2 put/get idiom is `wrangler r2 object … --local`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

// Force module scope (no shared global with sibling scripts/ files).
export {};

type Row = Record<string, unknown>;

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SUBPROCESS_TIMEOUT_MS = 120_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const WRANGLER_CONFIG = "wrangler.jsonc";
const LOGO_BUCKET = "ebatt-user-logos";
const RA_ASSET = "ra-5060";
const ASSET_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>\n';
const SEED_ONLY = process.argv.includes("--seed-only");
const probe = createProbe("EBATT-960");

const seedPath = (process.env.OPERATOR_TENANT_SEED ?? "").trim();
const seedSql = (): string => readFileSync(seedPath, "utf8");

interface SeedShape {
  id: string;
  org: string;
  domains: { host: string; primary: boolean }[];
  primary: string;
  alias: string;
  displayName: string;
  productName: string;
  colour: string;
  icon: string;
  manifest: string;
}

/** The tenant INSERT's 17 quoted values, in column order (the seed file's shape). */
function tenantValues(sql: string): string[] {
  const statement = /INSERT\s+INTO\s+tenants\b[\s\S]*?;/i.exec(sql)?.[0];
  if (statement === undefined) return [];
  return [...statement.matchAll(/'((?:[^']|'')*)'/g)].map((match) => match[1].replace(/''/g, "'"));
}

/** `null` when the env var names exactly one readable seed; otherwise the recorded reason. */
function parseProblems(): string | null {
  if (seedPath === "") return "OPERATOR_TENANT_SEED is empty";
  if (/\s/.test(seedPath)) return `OPERATOR_TENANT_SEED names more than one path: ${seedPath}`;
  let sql: string;
  try {
    sql = seedSql();
  } catch (err) {
    return `cannot read ${seedPath}: ${errorText(err)}`;
  }
  if (ID === null) return "the seed has no INSERT INTO tenants row";
  if (ORG === null) return "the seed has no INSERT INTO organisations row";
  if (DOMAINS.length !== 2) return `expected two domain rows for ${ID}, found ${DOMAINS.length}`;
  const primary = DOMAINS.filter((domain) => domain.primary);
  if (primary.length !== 1) return `expected exactly one primary domain, found ${primary.length}`;
  const values = tenantValues(sql);
  if (values.length !== 17) return `expected 17 tenant values, found ${values.length}`;
  return null;
}

/** The seed's id, organisation and domain rows, parsed from the seed SQL (no literals here). */
const ID: string | null =
  /INSERT\s+INTO\s+tenants[\s\S]*?VALUES\s*\(\s*'([^']+)'/i.exec(
    (() => {
      try {
        return seedPath === "" || /\s/.test(seedPath) ? "" : seedSql();
      } catch {
        return "";
      }
    })(),
  )?.[1] ?? null;
const ORG: string | null =
  /INSERT\s+INTO\s+organisations[\s\S]*?VALUES\s*\(\s*'([^']+)'/i.exec(
    (() => {
      try {
        return seedPath === "" || /\s/.test(seedPath) ? "" : seedSql();
      } catch {
        return "";
      }
    })(),
  )?.[1] ?? null;
const DOMAINS: { host: string; primary: boolean }[] = (() => {
  try {
    const sql = seedPath === "" || /\s/.test(seedPath) ? "" : seedSql();
    return [...sql.matchAll(/VALUES\s*\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*([01])\s*\)/g)]
      .filter((row) => row[2] === ID)
      .map((row) => ({ host: row[1], primary: row[3] === "1" }));
  } catch {
    return [];
  }
})();

const PRIMARY = DOMAINS.find((domain) => domain.primary)?.host ?? "";
const ALIAS = DOMAINS.find((domain) => !domain.primary)?.host ?? "";
const seedBrand = (): Pick<SeedShape, "displayName" | "productName" | "colour" | "icon" | "manifest"> => {
  let values: string[] = [];
  try {
    values = tenantValues(seedSql());
  } catch {
    values = [];
  }
  const at = (index: number): string => values[index] ?? "";
  return {
    displayName: at(3),
    productName: at(12),
    colour: at(11),
    icon: at(15),
    manifest: at(16),
  };
};

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host header, fully buffered. TIMEOUT_MS is a per-socket idle timeout. */
function getWithHost(path: string, host: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: base.hostname,
        port: base.port,
        path,
        method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" },
      },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-960 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

/** Runs one `wrangler …` subprocess with a bounded timeout; output is captured, never inherited. */
function wrangler(args: readonly string[]): void {
  execFileSync("npx", ["wrangler", ...args, "--local", "--config", WRANGLER_CONFIG], {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

/** Deletes the tenant cache keys; a missing key is success, any other failure only warns. */
export function clearCache(): void {
  if (ID === null) return;
  let warned = false;
  for (const key of [...DOMAINS.map((domain) => `tenant:${domain.host}`), `tenant:id:${ID}`]) {
    try {
      wrangler(["kv", "key", "delete", "--binding", "AI_CACHE", key]);
    } catch (err) {
      const failure = err as { status?: unknown; stderr?: unknown };
      const output = String(failure.stderr ?? "");
      if (/not found|does not exist|no such key|HTTP 404/i.test(output)) continue;
      if (!warned) {
        warned = true;
        console.warn(`EBATT-960: could not clear local AI_CACHE key ${key}: ${errorText(err)}`);
      }
    }
  }
}

/** Cleans the seeded rows in foreign-key order; failures are reported, never thrown. */
export function cleanup(): void {
  if (ID === null) return;
  try {
    runSqlite(`DELETE FROM tenant_domains WHERE tenant_id = ${sqlLit(ID)};`);
    if (ORG !== null) {
      runSqlite(`DELETE FROM memberships WHERE org_id = ${sqlLit(ORG)};`);
      runSqlite(`DELETE FROM capability_grants WHERE org_id = ${sqlLit(ORG)};`);
    }
    runSqlite(`DELETE FROM tenants WHERE id = ${sqlLit(ID)};`);
    if (ORG !== null) runSqlite(`DELETE FROM organisations WHERE id = ${sqlLit(ORG)};`);
  } catch (err) {
    console.warn(`EBATT-960: seed cleanup failed: ${errorText(err)}`);
  }
}

/** Applies the seed and returns its tenant row. Exported for the preview/test callers. */
export function seed(): Row {
  if (ID === null) throw new Error("OPERATOR_TENANT_SEED did not yield a tenant id");
  runSqlite(seedSql());
  const rows = runSqlite(`SELECT * FROM tenants WHERE id = ${sqlLit(ID)};`);
  return rows[0] ?? {};
}

function rowCount(query: string): number {
  const row = runSqlite(query)[0];
  return Number(row?.n ?? -1);
}

/** The problems with the seeded row set; empty when it is exactly the seed's shape. */
function seededProblems(row: Row): string[] {
  const problems: string[] = [];
  const expected = seedBrand();
  if (ID === null) return ["no seed id"];
  if (rowCount(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(ID)};`) !== 1) {
    problems.push(`tenants row count is not 1`);
  }
  for (const key of ["display_name", "primary_color_hex", "icon_url", "manifest_url"]) {
    const value = row[key];
    if (typeof value !== "string" || value.trim() === "") problems.push(`${key} is empty`);
  }
  if (String(row.display_name ?? "") !== expected.displayName) {
    problems.push(`display_name=${JSON.stringify(row.display_name)}`);
  }
  if (String(row.product_name ?? "") !== expected.productName) {
    problems.push(`product_name=${JSON.stringify(row.product_name)}`);
  }
  if (String(row.primary_color_hex ?? "") !== expected.colour) {
    problems.push(`primary_color_hex=${JSON.stringify(row.primary_color_hex)}`);
  }
  const domains = runSqlite(
    `SELECT host, tenant_id, is_primary FROM tenant_domains WHERE tenant_id = ${sqlLit(ID)} ORDER BY host;`,
  );
  const expectedDomains = [...DOMAINS]
    .sort((a, b) => a.host.localeCompare(b.host))
    .map((domain) => ({ host: domain.host, tenant_id: ID, is_primary: domain.primary ? 1 : 0 }));
  if (JSON.stringify(domains) !== JSON.stringify(expectedDomains)) {
    problems.push(`domains=${JSON.stringify(domains)}`);
  }
  if (ORG === null) {
    problems.push("no seed organisation id");
  } else {
    const grants = runSqlite(
      `SELECT capability, status FROM capability_grants WHERE org_id = ${sqlLit(ORG)} ORDER BY capability;`,
    );
    if (grants.length !== 5) problems.push(`grants=${grants.length}`);
    if (grants.some((grant) => grant.status !== "active")) {
      problems.push(`inactive grants=${JSON.stringify(grants.map((grant) => grant.status))}`);
    }
  }
  return problems;
}

/** The branded response's missing pieces; empty when every assertion holds. */
function brandProblems(response: HostResponse, row: Row): string[] {
  if (response.status !== HTTP_OK) {
    return [`status=${response.status} body=${response.text.slice(0, 300)}`];
  }
  const expected = seedBrand();
  const productName = String(row.product_name ?? expected.productName);
  const colour = String(row.primary_color_hex ?? expected.colour);
  const icon = String(row.icon_url ?? expected.icon);
  const manifest = String(row.manifest_url ?? expected.manifest);
  const escapedPrimary = PRIMARY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const canonical = new RegExp(`<link rel="canonical" href="https://${escapedPrimary}"`);
  const problems: string[] = [];
  if (!response.text.includes(`<title>${productName}</title>`)) {
    problems.push(`missing <title>${productName}</title>`);
  }
  const escapedColour = colour.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!new RegExp(`--brand-primary:\\s*${escapedColour}`, "i").test(response.text)) {
    problems.push(`missing --brand-primary: ${colour}`);
  }
  if (!response.text.includes(icon)) problems.push(`missing ${icon}`);
  if (!response.text.includes(manifest)) problems.push(`missing ${manifest}`);
  if (!canonical.test(response.text)) problems.push(`missing canonical https://${PRIMARY}`);
  return problems;
}

/** Runs `--seed-only` outside a preview: seed, assert, clean up, and record the result. */
async function seedOnly(): Promise<void> {
  try {
    await probe.leg("5060b", async () => {
      const row = seed();
      const problems = seededProblems(row);
      return problems.length === 0 ? null : problems.join("; ");
    });
  } finally {
    cleanup();
  }
  probe.finish();
}

async function main(): Promise<void> {
  const parseProblem = parseProblems();
  if (parseProblem !== null) {
    probe.fail("5060a", parseProblem);
    return;
  }

  const readiness = await probeFetch(`${BASE_URL}/`, {}, { timeoutMs: TIMEOUT_MS, label: "EBATT-960 preview preflight" });
  if (readiness.status !== HTTP_OK) {
    throw new Error(`GET ${BASE_URL}/ answered ${readiness.status} — is the preview running?`);
  }

  clearCache();

  await probe.leg("5060a", async () => {
    if (ID === null) return "no seed id";
    const count = rowCount(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(ID)};`);
    if (count !== 0) return `tenants row for ${ID} exists before the seed (${count})`;
    const response = await getWithHost("/", PRIMARY);
    if (response.status !== HTTP_OK) return `status=${response.status} body=${response.text.slice(0, 300)}`;
    const expected = seedBrand();
    if (response.text.includes(expected.productName)) return "fallback already carries the seeded title";
    if (/--brand-primary:/i.test(response.text)) return "fallback carries a brand colour";
    return null;
  });

  await probe.leg("5060b", async () => {
    const row = seed();
    const problems = seededProblems(row);
    return problems.length === 0 ? null : problems.join("; ");
  });

  const row = ID === null ? {} : (runSqlite(`SELECT * FROM tenants WHERE id = ${sqlLit(ID)};`)[0] ?? {});

  await probe.leg("5060c", async () => {
    if (PRIMARY === "") return "no primary domain parsed from the seed";
    const problems = brandProblems(await getWithHost("/", PRIMARY), row);
    return problems.length === 0 ? null : `${PRIMARY}: ${problems.join("; ")}`;
  });

  await probe.leg("5060d", async () => {
    if (ALIAS === "") return "no alias domain parsed from the seed";
    const problems = brandProblems(await getWithHost("/", ALIAS), row);
    return problems.length === 0 ? null : `${ALIAS}: ${problems.join("; ")}`;
  });

  await probe.leg("5060e", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ebatt-960-r2-"));
    const file = join(dir, "icon.svg");
    writeFileSync(file, ASSET_SVG);
    try {
      wrangler(["r2", "object", "put", `${LOGO_BUCKET}/tenants/${RA_ASSET}/icon.svg`, "--file", file, "--content-type", "image/svg+xml"]);
      const present = await getWithHost(`/tenants/${RA_ASSET}/icon.svg`, PRIMARY);
      const missing = await getWithHost(`/tenants/${RA_ASSET}/logo.svg`, PRIMARY);
      const problems: string[] = [];
      if (present.status !== HTTP_OK) problems.push(`icon status=${present.status}`);
      if (missing.status !== HTTP_NOT_FOUND) problems.push(`logo status=${missing.status}`);
      if (present.status === 500 || missing.status === 500) problems.push("route answered 500");
      const headers = await headWithHost(`/tenants/${RA_ASSET}/icon.svg`, PRIMARY);
      if (headers["content-type"] !== "image/svg+xml") {
        problems.push(`content-type=${JSON.stringify(headers["content-type"])}`);
      }
      if (headers["x-content-type-options"] !== "nosniff") {
        problems.push(`x-content-type-options=${JSON.stringify(headers["x-content-type-options"])}`);
      }
      return problems.length === 0 ? null : problems.join("; ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      try {
        wrangler(["r2", "object", "delete", `${LOGO_BUCKET}/tenants/${RA_ASSET}/icon.svg`]);
      } catch (err) {
        console.warn(`EBATT-960: could not delete the local R2 probe object: ${errorText(err)}`);
      }
    }
  });

}

/** One GET's lower-cased response headers, for the content-type/nosniff assertions. */
function headWithHost(path: string, host: string): Promise<Record<string, string | undefined>> {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: base.hostname,
        port: base.port,
        path,
        method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.headers as Record<string, string | undefined>));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-960 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

const invokedDirectly = (process.argv[1] ?? "").endsWith("verify-5060-tenant-operator-seed.ts");
if (invokedDirectly) {
  if (SEED_ONLY) {
    seedOnly().catch((err) => {
      probe.fail("5060b", `seed-only crashed: ${errorText(err)}`);
      probe.finish();
    });
  } else {
    main()
      .catch((err) => {
        probe.fail("5060e", `probe crashed: ${errorText(err)}`);
      })
      .finally(() => {
        clearCache();
        cleanup();
        probe.finish();
      });
  }
}
