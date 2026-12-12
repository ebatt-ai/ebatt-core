/**
 * EBATT-892 §8.A Runtime Acceptance — the `tenants.site_settings` column reaches a branded
 * tenant's brand payload on a real Workers preview (port 8788), and a NULL, invalid or `ebatt`
 * tenant keeps today's defaults.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-site-settings.ts
 *   npx tsx scripts/verify-bs-site-settings.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-SS-…` / `FAIL  RA-SS-…`; exit 1 on any FAIL or zero legs):
 *   RA-SS-col  PRAGMA table_info(tenants) has site_settings TEXT, nullable, defaultless; the three
 *              fixtures and the fixture's `kereru` row hold their seeded value or NULL.
 *   RA-SS-a    Host ra-bs-on.test → 200 carrying `"brandedHome":true`.
 *   RA-SS-b    Host ra-bs-null.test → 200 carrying the default brandedHome/homeTools.
 *   RA-SS-c    Host ra-bs-bad.test → 200 (not 500) carrying the default brandedHome.
 *   RA-SS-d    Host kereru.example → 200, D1 site_settings NULL, default brandedHome.
 *   RA-SS-e    Host ebatt.ai → 200 with no brandedHome anywhere (no provider on the default tenant).
 *   RA-SS-cleanup  the finally deleted every ra-bs-* fixture row.
 *
 * What this does NOT prove: a warm KV cache on a second request (the probe is not a cache-refresh
 * test), the `site_settings_parse_failed` log line (unit case 4), or any effect of a setting,
 * because no setting is read yet. It never self-skips: a missing config, unmigrated local D1 or
 * missing kereru row is a leg FAIL. It seeds only its own ra-bs-* rows and deletes them in a
 * finally; it never calls a write route.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const EBATT_HOST = "ebatt.ai";
const DEFAULT_TOOLS = '["dc-system-configurator","ieee-485-battery-sizing","hydrogen-venting-calculator"]';

interface Fixture {
  id: string;
  domain: string;
  productName: string;
  settings: string | null;
}

const FIXTURES: readonly Fixture[] = [
  { id: "ra-bs-on", domain: "ra-bs-on.test", productName: "RA BS On", settings: '{"brandedHome":true}' },
  { id: "ra-bs-null", domain: "ra-bs-null.test", productName: "RA BS Null", settings: null },
  { id: "ra-bs-bad", domain: "ra-bs-bad.test", productName: "RA BS Bad", settings: "not json" },
];

const probe = createProbe("EBATT-892");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const idList = (): string => FIXTURES.map((f) => sqlLit(f.id)).join(", ");

function cleanup(): void {
  runSqlite(`DELETE FROM tenants WHERE id IN (${idList()});`);
}

function seed(): void {
  cleanup();
  for (const fixture of FIXTURES) {
    const settings = fixture.settings === null ? "NULL" : sqlLit(fixture.settings);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.productName)}, ${sqlLit(fixture.domain)},
  ${sqlLit(fixture.productName)}, ${sqlLit(`${fixture.productName} <ra@${fixture.domain}>`)},
  ${sqlLit(`ra@${fixture.domain}`)}, ${sqlLit(`https://${fixture.domain}`)}, ${sqlLit(fixture.domain)},
  ${sqlLit(fixture.productName)}, ${sqlLit(fixture.domain)}, 1, ${sqlLit(fixture.productName)}, ${settings});`);
  }
}

/** The pre-handoff message, or null when the local D1 and the generated preview config are ready. */
function preflight(): string | null {
  if (!existsSync(CONFIG_FILE)) {
    return "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first";
  }
  try {
    const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
    if (!column) {
      return "local D1 `tenants` has no site_settings column — run "
        + "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit("kereru")}`) !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations "
        + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host (WHATWG fetch forbids the header); TIMEOUT_MS is a socket idle timeout. */
function getWithHost(path: string, host: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: base.hostname, port: base.port, path, method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" } },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`RA-SS GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

/** Removes flight-string backslash escapes so the serialized brand object reads as plain JSON. */
const normalise = (html: string): string => html.replace(/\\+/g, "");

async function bodyOf(host: string): Promise<{ status: number; raw: string; flat: string }> {
  const response = await getWithHost("/", host);
  return { status: response.status, raw: response.text, flat: normalise(response.text) };
}

function expectBrand(
  label: string,
  response: { status: number; raw: string; flat: string },
  tenantId: string,
  expected: readonly string[],
): string | null {
  if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
  if (!response.flat.includes(`"tenantId":"${tenantId}"`)) return `${label}: brand payload missing tenantId ${tenantId}`;
  for (const fragment of expected) {
    if (!response.flat.includes(fragment)) return `${label}: normalised body missing ${fragment}`;
  }
  return null;
}

async function legCol(): Promise<string | null> {
  const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
  if (!column) return "PRAGMA table_info(tenants) has no site_settings";
  if (String(column.type).toUpperCase() !== "TEXT") return `site_settings type ${String(column.type)}, expected TEXT`;
  if (Number(column.notnull) !== 0) return `site_settings notnull ${String(column.notnull)}, expected 0`;
  if (column.dflt_value !== null && column.dflt_value !== undefined) {
    return `site_settings has default ${String(column.dflt_value)}`;
  }
  for (const fixture of FIXTURES) {
    const stored = rows(`SELECT site_settings FROM tenants WHERE id = ${sqlLit(fixture.id)}`)[0]?.site_settings;
    const actual = stored === null || stored === undefined ? null : String(stored);
    if (actual !== fixture.settings) return `${fixture.id}: site_settings ${String(actual)}, expected ${String(fixture.settings)}`;
  }
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru' AND site_settings IS NULL`) !== 1) {
    return "kereru site_settings is not NULL";
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("SS-seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      for (const fixture of FIXTURES) {
        const where = fixture.settings === null ? "site_settings IS NULL" : `site_settings = ${sqlLit(fixture.settings)}`;
        if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(fixture.id)} AND ${where}`) !== 1) {
          return `${fixture.id}: seeded site_settings not read back`;
        }
      }
      return null;
    } finally {
      cleanup();
    }
  });
  try {
    probe.check("SS-cleanup", count(`SELECT COUNT(*) AS n FROM tenants WHERE id IN (${idList()})`) === 0, "leftover ra-bs-* rows");
  } catch (error) {
    probe.fail("SS-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-892] seed-only: seeded, read back and cleaned up ${FIXTURES.length} fixture row(s)`);
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  if (problem !== null) {
    probe.fail("SS-setup", problem);
    probe.finish();
    return;
  }
  try {
    // One bounded hostless request: a preview that is not up fails here, not inside a host leg.
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-892 preview liveness" });
    if (ready.status !== 200) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("SS-col", legCol);
    await probe.leg("SS-a", async () => {
      const response = await bodyOf("ra-bs-on.test");
      return expectBrand("ra-bs-on.test", response, "ra-bs-on", ['"brandedHome":true']);
    });
    await probe.leg("SS-b", async () => {
      const response = await bodyOf("ra-bs-null.test");
      return expectBrand("ra-bs-null.test", response, "ra-bs-null", ['"brandedHome":false', `"homeTools":${DEFAULT_TOOLS}`]);
    });
    await probe.leg("SS-c", async () => {
      const response = await bodyOf("ra-bs-bad.test");
      return expectBrand("ra-bs-bad.test", response, "ra-bs-bad", ['"brandedHome":false']);
    });
    await probe.leg("SS-d", async () => {
      const response = await bodyOf(KERERU_HOST);
      if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru' AND site_settings IS NULL`) !== 1) {
        return "kereru site_settings is not NULL";
      }
      return expectBrand(KERERU_HOST, response, "kereru", ['"brandedHome":false']);
    });
    await probe.leg("SS-e", async () => {
      const response = await bodyOf(EBATT_HOST);
      if (response.status !== 200) return `ebatt.ai: HTTP ${response.status}, expected 200`;
      if (response.raw.includes("brandedHome") || response.flat.includes("brandedHome")) {
        return "ebatt.ai body carries brandedHome (provider mounted on the default tenant)";
      }
      if (!response.flat.includes("<title>eBatt.ai")) return "ebatt.ai body lacks the eBatt title";
      return null;
    });
  } catch (error) {
    probe.fail("SS-setup", errorText(error));
  } finally {
    try {
      cleanup();
      probe.check("SS-cleanup", count(`SELECT COUNT(*) AS n FROM tenants WHERE id IN (${idList()})`) === 0, "leftover ra-bs-* rows");
    } catch (error) {
      probe.fail("SS-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-892] site-settings against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("SS-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
