/**
 * EBATT-922 §8.A Runtime Acceptance — the fictional tenant serves by Host on a real Workers
 * preview, and the hostless preflight bounds a stalled preview. Browser-free, GET-only over HTTP.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- 4940-test-tenant-host
 *
 * Legs (each prints `PASS  RA-4940x` / `FAIL  RA-4940x`; exit 1 on any FAIL):
 *   RA-4940a  Applying scripts/fixtures/test-tenant.sql to the preview's local D1 leaves exactly
 *             the §2.4 row set, including the fixture's icon and manifest: one `kereru` tenant,
 *             two domains, one `org_kereru` and the five active grants C1/C2/C3/C5/C6.
 *   RA-4940b  GET / with Host: kereru.example is 200 and carries the Kereru title, colour, logo,
 *             icon, manifest and canonical.
 *   RA-4940c  The same request with Host: kr.example resolves the same tenant.
 *
 * Host-override requests use `node:http` `request()` (WHATWG fetch forbids setting Host),
 * following scripts/verify-dsc-pw-tenant-brand.ts. Every request is bounded: probeFetch covers
 * the hostless preflight, and getWithHost applies the same PROBE_TIMEOUT_MS as a socket idle
 * timeout. The leg file's timeout-minutes bounds the total.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { request } from "node:http";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;

const TENANT_ID = "kereru";
const ORG_ID = "org_kereru";
const HOST_PRIMARY = "kereru.example";
const HOST_ALIAS = "kr.example";
const TITLE = "<title>Kereru Power Standby DC Power System Configurator</title>";
const COLOUR = /--brand-primary:\s*#2f6f5e/i;
const LOGO = "/tenants/kereru/logo.svg";
const ICON = "/tenants/kereru/icon.svg";
const MANIFEST = "/tenants/kereru/manifest.json";
// The shipped extraction shape (scripts/verify-mt-p1b-hostname.ts:177): rel first, href second.
const CANONICAL = /<link rel="canonical" href="https:\/\/kereru\.example"/;
const EXPECTED_TENANT: Readonly<Record<string, string>> = {
  name: "Kereru Power",
  domain: HOST_PRIMARY,
  display_name: "Kereru Power",
  logo_url: LOGO,
  icon_url: ICON,
  manifest_url: MANIFEST,
  primary_color_hex: "#2f6f5e",
  product_name: "Kereru Power Standby DC Power System Configurator",
  owner_org_id: ORG_ID,
};
const EXPECTED_GRANTS = ["C1", "C2", "C3", "C5", "C6"];
// Read lazily so a missing fixture is a recorded 4940a FAIL (SPEC §8.A), not a pre-leg throw.
const fixtureSql = (): string =>
  readFileSync(join(process.cwd(), "scripts/fixtures/test-tenant.sql"), "utf8");
const probe = createProbe("EBATT-922");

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
      req.destroy(new Error(`EBATT-922 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

/** The §2.4 row set problems after re-applying the fixture; empty when the fixture is exact. */
function fixtureProblems(): string[] {
  runSqlite(fixtureSql());
  const problems: string[] = [];

  const tenants = runSqlite(
    `SELECT id, name, domain, display_name, logo_url, icon_url, manifest_url,
            primary_color_hex, product_name, owner_org_id
     FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`,
  );
  if (tenants.length !== 1) {
    problems.push(`tenants=${JSON.stringify(tenants)}`);
  } else {
    for (const [key, value] of Object.entries(EXPECTED_TENANT)) {
      if (tenants[0][key] !== value) {
        problems.push(`${key}=${JSON.stringify(tenants[0][key])} expected ${JSON.stringify(value)}`);
      }
    }
  }

  const domains = runSqlite(
    `SELECT host, tenant_id, is_primary FROM tenant_domains WHERE tenant_id = ${sqlLit(TENANT_ID)} ORDER BY host;`,
  );
  const expectedDomains = [
    { host: HOST_PRIMARY, tenant_id: TENANT_ID, is_primary: 1 },
    { host: HOST_ALIAS, tenant_id: TENANT_ID, is_primary: 0 },
  ];
  if (JSON.stringify(domains) !== JSON.stringify(expectedDomains)) {
    problems.push(`domains=${JSON.stringify(domains)}`);
  }

  const orgs = runSqlite(
    `SELECT id, slug, kind, name FROM organisations WHERE id = ${sqlLit(ORG_ID)};`,
  );
  if (
    orgs.length !== 1 ||
    orgs[0]?.slug !== "kereru" ||
    orgs[0]?.kind !== "business" ||
    orgs[0]?.name !== "Kereru Power"
  ) {
    problems.push(`orgs=${JSON.stringify(orgs)}`);
  }

  const grants = runSqlite(
    `SELECT capability, status FROM capability_grants WHERE org_id = ${sqlLit(ORG_ID)} ORDER BY capability;`,
  );
  const capabilities = grants.map((row) => row.capability);
  if (JSON.stringify(capabilities) !== JSON.stringify(EXPECTED_GRANTS)) {
    problems.push(`capabilities=${JSON.stringify(capabilities)}`);
  }
  if (grants.length !== EXPECTED_GRANTS.length || grants.some((row) => row.status !== "active")) {
    problems.push(`grantStatuses=${JSON.stringify(grants.map((row) => row.status))}`);
  }

  return problems;
}

/** What a Kereru-branded response must carry; empty when every assertion holds. */
function brandProblems(r: HostResponse): string[] {
  if (r.status !== HTTP_OK) {
    return [`status=${r.status} body=${r.text.slice(0, 300)}`];
  }
  const problems: string[] = [];
  if (!r.text.includes(TITLE)) problems.push(`missing ${TITLE}`);
  if (!COLOUR.test(r.text)) problems.push("missing --brand-primary:#2f6f5e");
  if (!r.text.includes(LOGO)) problems.push(`missing ${LOGO}`);
  if (!r.text.includes(ICON)) problems.push(`missing ${ICON}`);
  if (!r.text.includes(MANIFEST)) problems.push(`missing ${MANIFEST}`);
  if (!CANONICAL.test(r.text)) problems.push("missing canonical https://kereru.example");
  return problems;
}

async function main(): Promise<void> {
  // F16: a bounded, hostless readiness preflight; the guard requires a live use of probeFetch.
  const ready = await probeFetch(`${BASE_URL}/`, {}, { timeoutMs: TIMEOUT_MS, label: "EBATT-922 preview preflight" });
  if (ready.status !== HTTP_OK) throw new Error(`GET ${BASE_URL}/ answered ${ready.status} — is the preview running?`);

  await probe.leg("4940a", async () => {
    const problems = fixtureProblems();
    return problems.length === 0 ? null : problems.join("; ");
  });

  await probe.leg("4940b", async () => {
    const problems = brandProblems(await getWithHost("/", HOST_PRIMARY));
    return problems.length === 0 ? null : `${HOST_PRIMARY}: ${problems.join("; ")}`;
  });
  await probe.leg("4940c", async () => {
    const problems = brandProblems(await getWithHost("/", HOST_ALIAS));
    return problems.length === 0 ? null : `${HOST_ALIAS}: ${problems.join("; ")}`;
  });

  probe.finish();
}

main().catch((err) => {
  probe.fail("4940c", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
