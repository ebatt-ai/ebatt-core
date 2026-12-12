/**
 * EBATT-585 (DSC-PW-S1) §8.A Runtime Acceptance — tenant branding resolves per
 * request Host on a real Workers preview, the default tenant is unchanged, and
 * the fixture's kereru row (scripts/fixtures/test-tenant.sql) resolves on kereru.example.
 *
 * Browser-free, GET-only over HTTP. Runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- dsc-pw-tenant-brand
 *
 * Legs:
 *   RA-PW-seed  The two fixture tenants and the fixture component row read back
 *               from local D1.
 *   RA-PW-a     GET / with Host pw-fixture.test → 200, `--brand-primary: #123456`
 *               on <body> and `<title>RA PW Fixture</title>`.
 *   RA-PW-b     GET / (Host localhost:8788, the id short-circuit) → 200, none of
 *               the fixture strings, the eBatt title.
 *   RA-PW-c     As RA-PW-b with Host ebatt.ai (the domain → KV → D1 path).
 *   RA-PW-d     GET / with Host pw-unsafe.test → 200, `<title>RA PW Unsafe</title>`,
 *               and neither the unsafe logo/colour values nor `--brand-primary`
 *               (runtime validation, SPEC §2.5).
 *   RA-PW-e     GET /design-studio with Host pw-fixture.test, once per header
 *               variant (cookie ui=legacy; no cookie = cosmic) → 200,
 *               `<title>Design Studio | RA PW Fixture</title>`, the tenant logo src
 *               with that variant's img class, and product name in the SSR HTML.
 *   RA-PW-f     GET /design-studio (Host localhost:8788) per variant → 200, the
 *               eBatt Design Studio title, none of the fixture strings, and the
 *               variant's header-only unbranded literal and not the other variant's
 *               (proves the cookie switched it; the Footer is in both variants).
 *   RA-PW-g     GET /api/v1/components with Host pw-fixture.test (tenant_only) →
 *               200, total ≥ 1, every row's tenant_id is ra-pw-fixture, and the
 *               fixture row ra-pw-fixture-dist is listed.
 *   RA-PW-h     GET /api/v1/components (Host localhost:8788, default tenant) → 200,
 *               no ra-pw-fixture* id, total = the local D1 count of dc_power rows
 *               that are global or ebatt's (the default catalogue is unchanged).
 *   RA-PW-i     GET /api/v1/components with Host pw-unsafe.test (bogus_scope) → 200,
 *               no ra-pw-fixture* id, total = the global dc_power count: an unknown
 *               scope neither errors nor hides the catalogue. ra-pw-unsafe owns no
 *               rows, so this leg cannot tell global from tenant_plus_global; unit
 *               case S4-3 (catalog-scope.test.ts) covers that.
 *   RA-PW-j     the fixture's kereru row (scripts/fixtures/test-tenant.sql), not seeded
 *               here: j/row: local D1 holds exactly one `kereru` row with domain
 *               kereru.example, #2f6f5e and tenant_plus_global (a failure here
 *               means the fixture was not applied); j/home: GET / with Host
 *               kereru.example → 200, the owner's product title and
 *               `--brand-primary: #2f6f5e`; j/logo: GET /tenants/kereru/logo.svg
 *               → 200 (the owner's asset is served); j/catalogue: GET
 *               /api/v1/components with that Host → total = the global + kereru
 *               dc_power count (I4 = tenant_plus_global), no ra-pw-fixture* id.
 *   RA-PW-k     EBATT-596 (#1409): GET /design-studio per header variant. With Host
 *               pw-fixture.test (#123456) and Host kereru.example (#2f6f5e), both
 *               below 4.5:1 on either header → 200, no inline `color: var(--brand-primary)`
 *               anywhere in the HTML, and exactly one `data-brand-accent` bar. With the
 *               default Host (localhost:8788) → 200, no accent bar and no brand text colour.
 *
 * Host-override requests use `node:http` `request()`, which transmits the given
 * `host` header (WHATWG fetch forbids setting it). They use the same PROBE_TIMEOUT_MS
 * value as probeFetch, but as a socket idle timeout: a stall at connect, headers or
 * body fails the leg, and the leg file's timeout-minutes bounds the total. Requests
 * without an override use probeFetch.
 *
 * Seed: INSERT OR REPLACE of two `.test`-domain tenant rows and the component
 * fixture row (a copy of the global seed row eltek-dist-1u-19in-12way-cb-90a as
 * ra-pw-fixture-dist, tenant ra-pw-fixture) through scripts/lib/local-d1-sqlite.ts —
 * the preview's local D1 only, never production. The component row persists in
 * that local D1 after this leg (no later leg counts power_components unfiltered).
 * All SQL literals are fixed constants. No rate-limited write route is called.
 * The probe never self-skips.
 *
 * What it does not prove: the KV cache path on a warm second request (a re-run
 * against the same preview within 1 h reads the cached tenant JSON), or the
 * client-side hydration of the branded headers (legs e/f read SSR HTML only).
 * Nor does it prove the ≥ 4.5:1 branch at runtime (the name in the brand colour, no bar):
 * no seeded tenant has a high-contrast colour, so unit case 9 in tenant-header.test.tsx
 * covers it and the seed leg stays unchanged. Nor the translucent-header limit (EBATT-596
 * SPEC §7, D4): the gate uses the opaque header token, and light content scrolled under the
 * 85 % / 95 % sticky header lightens the real background behind the name.
 */
import { request } from "node:http";
import { probeFetch } from "./lib/probe-fetch";
import { resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST } from "./lib/kereru-host";
import { POWER_COMPONENT_COLUMNS } from "../src/lib/components/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;

const FIXTURE_HOST = "pw-fixture.test";
const FIXTURE_TENANT = "ra-pw-fixture";
const FIXTURE_COMPONENT_ID = "ra-pw-fixture-dist";
const SOURCE_COMPONENT_ID = "eltek-dist-1u-19in-12way-cb-90a";
const COMPONENTS_PATH = "/api/v1/components";
const UNSAFE_HOST = "pw-unsafe.test";
const KERERU_TENANT = "kereru";
const KERERU_TITLE = "<title>Kereru Power Standby DC Power System Configurator</title>";
const KERERU_LOGO = "/tenants/kereru/logo.svg";
const DEFAULT_DOMAIN_HOST = "ebatt.ai";
const EBATT_TITLE = "eBatt.ai - Professional Battery Sizing";
const FIXTURE_STRINGS = ["--brand-primary", "RA PW Fixture", "/icons/icon-192x192.png"];
const DS_PATH = "/design-studio";
const EBATT_DS_TITLE = "<title>Design Studio | eBatt.ai</title>";
const FIXTURE_DS_STRINGS = ["<title>Design Studio | RA PW Fixture</title>", 'src="/icons/icon-192x192.png"', "RA PW Fixture"];
// No ui cookie = cosmic (DEFAULT_FLAG, src/lib/flags/ui-flag.ts). Each literal occurs only in that
// variant's header: `marker` is the unbranded logo (the Footer's span is text-lg, not text-xl),
// `brandedImg` the tenant logo's class, `absent` the other variant's marker.
const UI_VARIANTS = [
  { name: "legacy", cookie: "ui=legacy", marker: 'text-xl font-bold text-gradient">eBatt.ai',
    brandedImg: 'class="h-8 w-auto"', absent: "data-ebatt-size" },
  { name: "cosmic", cookie: undefined, marker: 'data-ebatt-size="md"',
    brandedImg: 'class="h-6 w-auto"', absent: 'text-xl font-bold text-gradient">eBatt.ai' },
] as const;
// #1409 (EBATT-596): neither colour reaches 4.5:1 on either header (#123456 1.52/1.40,
// #2f6f5e ≈3.0–3.3:1 on #060d1f/#0f172a), so neither may colour the name text; one accent bar
// carries it instead. The lookbehind stops the bar's own background-color from matching.
const BRAND_TEXT_COLOUR = /(?<![\w-])color:\s*var\(--brand-primary\)/;
const BRAND_ACCENT = "data-brand-accent";
const LOW_CONTRAST_HOSTS = [FIXTURE_HOST, KERERU_HOST] as const;

function countOf(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function seed(): Array<Record<string, unknown>> {
  return runSqlite(`
INSERT OR REPLACE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active,
   logo_url, primary_color_hex, product_name, catalog_scope)
VALUES
  ('ra-pw-fixture', 'RA PW Fixture', '${FIXTURE_HOST}', 'RA PW Fixture Ltd',
   'RA PW <ra@pw-fixture.test>', 'ra@pw-fixture.test',
   'https://pw-fixture.test', 'pw-fixture.test', 'RA PW', 'pw-fixture.test', 1,
   '/icons/icon-192x192.png', '#123456', 'RA PW Fixture', 'tenant_only'),
  ('ra-pw-unsafe', 'RA PW Unsafe', '${UNSAFE_HOST}', 'RA PW Unsafe Ltd',
   'RA PW <ra@pw-unsafe.test>', 'ra@pw-unsafe.test',
   'https://pw-unsafe.test', 'pw-unsafe.test', 'RA PW', 'pw-unsafe.test', 1,
   'javascript:alert(1)', '#123456;background:url(x)', 'RA PW Unsafe', 'bogus_scope');
SELECT id, domain FROM tenants WHERE id LIKE 'ra-pw-%' ORDER BY id;`);
}

/** Copies the global seed row into a tenant-owned row; only id and tenant_id change. Fixed literals only. */
function seedComponent(): Array<Record<string, unknown>> {
  const exprs = POWER_COMPONENT_COLUMNS.map((c) =>
    c === "id" ? `'${FIXTURE_COMPONENT_ID}'` : c === "tenant_id" ? `'${FIXTURE_TENANT}'` : c);
  return runSqlite(`
INSERT OR REPLACE INTO power_components (${POWER_COMPONENT_COLUMNS.join(", ")})
SELECT ${exprs.join(", ")} FROM power_components WHERE id = '${SOURCE_COMPONENT_ID}' AND tenant_id IS NULL;
SELECT id, tenant_id FROM power_components WHERE id = '${FIXTURE_COMPONENT_ID}';`);
}

/** Raw dc_power row count under a fixed WHERE literal (never request data). */
function countSql(where: string): number {
  return Number(runSqlite(`SELECT COUNT(*) AS n FROM power_components WHERE sector = 'dc_power' AND ${where};`)[0]?.n);
}

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host header, fully buffered. TIMEOUT_MS is a per-socket idle timeout, not a total deadline. */
function getWithHost(path: string, host: string, cookie?: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  const headers: Record<string, string> = { host, "accept-encoding": "identity", connection: "close" };
  if (cookie) headers.cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: base.hostname,
        port: base.port,
        path,
        method: "GET",
        headers,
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
      req.destroy(new Error(`DSC-PW GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function leg(name: string, run: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await run();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `transport error — ${String(err)}`);
  }
}

interface ComponentList {
  status: number;
  ids: string[];
  tenantIds: Array<string | null>;
  total: number;
}

/** GET /api/v1/components with a Host header; a non-JSON body throws (the leg FAILs with its head). */
async function getComponents(host: string): Promise<ComponentList> {
  const r = await getWithHost(COMPONENTS_PATH, host);
  let body: { result?: { components?: Array<{ id: string; tenant_id: string | null }>; total?: number } };
  try {
    body = JSON.parse(r.text);
  } catch {
    throw new Error(`status=${r.status} non-JSON body: ${r.text.slice(0, 200)}`);
  }
  const components = body.result?.components ?? [];
  return {
    status: r.status,
    ids: components.map((c) => c.id),
    tenantIds: components.map((c) => c.tenant_id),
    total: Number(body.result?.total),
  };
}

/** API total vs the raw SQL count; no fixture id. A total below the count with no fixture id
 *  points to an unmappable row (the API drops them, plan F4-3), so both numbers are reported. */
function matchesCount(list: ComponentList, where: string): [boolean, string] {
  const expected = countSql(where);
  const fixtureIds = list.ids.filter((id) => id.startsWith(FIXTURE_TENANT));
  const ok = list.status === HTTP_OK && fixtureIds.length === 0 && list.total === expected;
  return [ok, `status=${list.status} total=${list.total} sqlCount=${expected} fixtureIds=${JSON.stringify(fixtureIds)}`];
}

/** The page title text, for failure details. */
function titleOf(text: string): string {
  return /<title>([^<]*)<\/title>/.exec(text)?.[1] ?? "-";
}

/** 200, the eBatt title, and none of the fixture strings. */
function isDefaultBrand(r: HostResponse): [boolean, string] {
  const leaked = FIXTURE_STRINGS.filter((s) => r.text.includes(s));
  const ok = r.status === HTTP_OK && leaked.length === 0 && r.text.includes(EBATT_TITLE);
  return [ok, `status=${r.status} title=${titleOf(r.text)} leaked=${JSON.stringify(leaked)}`];
}

async function main(): Promise<void> {
  console.log(`EBATT-585 §8.A tenant brand probe against ${BASE_URL}`);

  let seeded = false;
  await leg("RA-PW-seed fixture tenants read back from local D1", async () => {
    const rows = seed();
    const ids = rows.map((r) => r.id).join(",");
    const componentRows = seedComponent();
    const componentOk = componentRows.length === 1 && componentRows[0].tenant_id === FIXTURE_TENANT;
    seeded = ids === "ra-pw-fixture,ra-pw-unsafe" && componentOk;
    return [seeded, `rows=${JSON.stringify(rows)} componentRows=${JSON.stringify(componentRows)}`];
  });
  if (!seeded) {
    console.error("EBATT-585 §8.A: seed failed; HTTP legs not run");
    process.exit(1);
  }

  await leg("RA-PW-a branded tenant gets --brand-primary and its product title", async () => {
    const r = await getWithHost("/", FIXTURE_HOST);
    const ok =
      r.status === HTTP_OK &&
      /--brand-primary:\s*#123456/.test(r.text) &&
      r.text.includes("<title>RA PW Fixture</title>");
    return [ok, `status=${r.status} title=${titleOf(r.text)} brandVar=${r.text.includes("--brand-primary")}`];
  });

  await leg("RA-PW-b default tenant (localhost) HTML carries no brand", async () => {
    const res = await probeFetch(`${BASE_URL}/`, { redirect: "manual" }, { label: "EBATT-585 GET /" });
    return isDefaultBrand({ status: res.status, text: res.text });
  });

  await leg("RA-PW-c default tenant (Host ebatt.ai, D1 domain path) HTML carries no brand", async () =>
    isDefaultBrand(await getWithHost("/", DEFAULT_DOMAIN_HOST)),
  );

  await leg("RA-PW-d unsafe brand values are dropped at runtime", async () => {
    const r = await getWithHost("/", UNSAFE_HOST);
    const leaked = ["javascript:alert", "background:url(x)", "--brand-primary"].filter((s) => r.text.includes(s));
    const ok = r.status === HTTP_OK && r.text.includes("<title>RA PW Unsafe</title>") && leaked.length === 0;
    return [ok, `status=${r.status} title=${titleOf(r.text)} leaked=${JSON.stringify(leaked)}`];
  });

  for (const v of UI_VARIANTS) {
    await leg(`RA-PW-e/${v.name} branded tenant gets its Design Studio title, logo and name`, async () => {
      const r = await getWithHost(DS_PATH, FIXTURE_HOST, v.cookie);
      const missing = [...FIXTURE_DS_STRINGS, v.brandedImg].filter((s) => !r.text.includes(s));
      return [r.status === HTTP_OK && missing.length === 0,
        `status=${r.status} title=${titleOf(r.text)} missing=${JSON.stringify(missing)}`];
    });
  }

  for (const v of UI_VARIANTS) {
    await leg(`RA-PW-f/${v.name} default tenant Design Studio is unbranded`, async () => {
      const r = await getWithHost(DS_PATH, new URL(BASE_URL).host, v.cookie);
      const leaked = FIXTURE_STRINGS.filter((s) => r.text.includes(s));
      const ok = r.status === HTTP_OK && r.text.includes(EBATT_DS_TITLE) && leaked.length === 0 &&
        r.text.includes(v.marker) && !r.text.includes(v.absent);
      return [ok, `status=${r.status} title=${titleOf(r.text)} leaked=${JSON.stringify(leaked)} ` +
        `marker=${r.text.includes(v.marker)} otherVariant=${r.text.includes(v.absent)}`];
    });
  }

  await leg("RA-PW-g tenant_only tenant lists only its own components", async () => {
    const list = await getComponents(FIXTURE_HOST);
    const foreign = list.tenantIds.filter((t) => t !== FIXTURE_TENANT).slice(0, 3);
    const ok = list.status === HTTP_OK && list.total >= 1 && foreign.length === 0 &&
      list.ids.includes(FIXTURE_COMPONENT_ID);
    return [ok, `status=${list.status} total=${list.total} foreignTenantIds=${JSON.stringify(foreign)} ` +
      `hasFixture=${list.ids.includes(FIXTURE_COMPONENT_ID)}`];
  });

  await leg("RA-PW-h default tenant (localhost) catalogue is global + ebatt rows", async () =>
    matchesCount(await getComponents(new URL(BASE_URL).host), "(tenant_id IS NULL OR tenant_id = 'ebatt')"),
  );

  await leg("RA-PW-i unknown catalog_scope falls back to the default and keeps the catalogue", async () =>
    matchesCount(await getComponents(UNSAFE_HOST), "tenant_id IS NULL"),
  );

  // RA-PW-j reads the row scripts/fixtures/test-tenant.sql seeds; seeding it here would prove nothing about the fixture.
  await leg("RA-PW-j/row Kereru tenant row (scripts/fixtures/test-tenant.sql) is in local D1", async () => {
    const rows = runSqlite(
      `SELECT id, domain, primary_color_hex, product_name, catalog_scope FROM tenants WHERE id = '${KERERU_TENANT}';`);
    const row = rows[0];
    const ok = rows.length === 1 && row.domain === KERERU_HOST &&
      row.catalog_scope === "tenant_plus_global" && row.primary_color_hex === "#2f6f5e";
    return [ok, `rows=${JSON.stringify(rows)} (0 rows = fixture not applied; apply scripts/fixtures/test-tenant.sql after migrations ` +
      "(`npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql`))"];
  });

  await leg("RA-PW-j/home Kereru host gets its product title and brand colour", async () => {
    const r = await getWithHost("/", KERERU_HOST);
    const brand = /--brand-primary:\s*#2f6f5e/i.test(r.text);
    return [r.status === HTTP_OK && r.text.includes(KERERU_TITLE) && brand,
      `status=${r.status} title=${titleOf(r.text)} brandVar=${brand}`];
  });

  await leg("RA-PW-j/logo Kereru logo asset is served", async () => {
    const res = await probeFetch(`${BASE_URL}${KERERU_LOGO}`, { redirect: "manual" }, { label: "EBATT-585 GET logo" });
    return [res.status === HTTP_OK, `status=${res.status}`];
  });

  await leg("RA-PW-j/catalogue Kereru (tenant_plus_global) lists global + kereru rows", async () =>
    matchesCount(await getComponents(KERERU_HOST), `(tenant_id IS NULL OR tenant_id = '${KERERU_TENANT}')`),
  );

  for (const host of LOW_CONTRAST_HOSTS) {
    for (const v of UI_VARIANTS) {
      await leg(`RA-PW-k/${host}/${v.name} low-contrast brand colour is off the name and on one accent bar`, async () => {
        const r = await getWithHost(DS_PATH, host, v.cookie);
        const nameColoured = BRAND_TEXT_COLOUR.test(r.text);
        const accents = countOf(r.text, BRAND_ACCENT);
        return [r.status === HTTP_OK && !nameColoured && accents === 1,
          `status=${r.status} title=${titleOf(r.text)} nameInBrandColour=${nameColoured} accents=${accents}`];
      });
    }
  }

  for (const v of UI_VARIANTS) {
    await leg(`RA-PW-k/default/${v.name} default tenant header has no accent bar`, async () => {
      const r = await getWithHost(DS_PATH, new URL(BASE_URL).host, v.cookie);
      const accents = countOf(r.text, BRAND_ACCENT);
      const nameColoured = BRAND_TEXT_COLOUR.test(r.text);
      return [r.status === HTTP_OK && accents === 0 && !nameColoured,
        `status=${r.status} accents=${accents} nameInBrandColour=${nameColoured}`];
    });
  }

  if (failures.length > 0) {
    console.error(`EBATT-585 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-585 §8.A: all EBATT-585 Sprint 2–5 and EBATT-596 legs passed (RA-PW-a–k)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
