/**
 * EBATT-919 §8.A Runtime Acceptance — the /features page on a real Workers preview.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- features-page
 *
 *   RA-4970-seed     — the throwaway branded tenant reads back from local D1.
 *   RA-4970-home     — GET /features (home host, no session) is 200 text/html with the
 *                      owner's h1, the switched-off names and the checked line.
 *   RA-4970-targets  — every try target, demo href and closing link answers per its rule.
 *   RA-4970-branded  — GET /features with Host: features-fixture.test is 404 and carries
 *                      no feature copy.
 *   RA-4970-cleanup  — the seeded tenant row is deleted again.
 *
 * Browser-free, GET-only, seeds only its own fixed row and deletes it in a finally.
 */
import { request } from "node:http";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FEATURE_ENTRIES } from "../src/lib/marketing/features/index";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

const TENANT_ID = "ra-features-fixture";
const FIXTURE_HOST = "features-fixture.test";
const H1 = "What it does, and what it does not";
const CLOSING_LINKS = ["/trust", "/pricing", "/open-source", "/commercial-licence", "/features/issues"] as const;
const SWITCHED_OFF_NAMES = [
  "Engineering charge",
  "Letter of intent on acceptance",
  "Monthly statement of accepted orders",
  "Reviewed design",
] as const;

const probe = createProbe("EBATT-919");

interface HostResponse {
  status: number;
  text: string;
}

function seedSql(): string {
  return `
INSERT OR REPLACE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  (${sqlLit(TENANT_ID)}, ${sqlLit("RA Features Fixture")}, ${sqlLit(FIXTURE_HOST)},
   ${sqlLit("RA Features Fixture Ltd")},
   ${sqlLit("RA Features <ra@features-fixture.test>")}, ${sqlLit("ra@features-fixture.test")},
   ${sqlLit("https://features-fixture.test")}, ${sqlLit("features-fixture.test")},
   ${sqlLit("RA Features")}, ${sqlLit("features-fixture.test")}, 1);
SELECT id, domain FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`;
}

async function seedLeg(): Promise<string | null> {
  const rows = runSqlite(seedSql());
  const row = rows[0];
  if (!row) return "the fixture row did not read back from local D1";
  if (row.id !== TENANT_ID) return `id=${String(row.id)} (expected ${TENANT_ID})`;
  if (row.domain !== FIXTURE_HOST) return `domain=${String(row.domain)} (expected ${FIXTURE_HOST})`;
  return null;
}

async function cleanupLeg(): Promise<string | null> {
  runSqlite(`DELETE FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`);
  const rows = runSqlite(`SELECT id FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`);
  return rows.length === 0 ? null : "the fixture row is still present after DELETE";
}

/** One GET that can set the Host header (WHATWG fetch forbids it). Fully buffered. */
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
      req.destroy(new Error(`GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

async function homeLeg(): Promise<string | null> {
  const res = await probeFetch(
    `${BASE_URL}/features`,
    { redirect: "manual" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4970-home GET /features" },
  );
  if (res.status !== 200) return `status=${res.status} (expected 200)`;
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) return `content-type=${contentType} (expected text/html)`;
  const missing = [H1, "<title>Features</title>", "Built, switched off", "Not built",
    "Checked against the code on", ...SWITCHED_OFF_NAMES].filter((needle) => !res.text.includes(needle));
  if (missing.length > 0) return `page body is missing: ${missing.join(", ")}`;
  if (!res.text.includes('href="/features/issues"')) return "the page does not link to /features/issues";
  if (/coming\s+soon/i.test(res.text)) return "page contains the phrase 'coming soon'";
  return null;
}

/** Every href the page offers, with the rule its answer must satisfy. */
function targets(): Map<string, "open" | "account" | "link"> {
  const found = new Map<string, "open" | "account" | "link">();
  for (const entry of FEATURE_ENTRIES) {
    if (entry.tryIt !== null) {
      const access = entry.access === "open" ? "open" : "account";
      if (found.get(entry.tryIt.href) !== "open") found.set(entry.tryIt.href, access);
    }
    if (entry.action === "demo") found.set(entry.actionHref ?? "/contact", "link");
  }
  for (const href of CLOSING_LINKS) found.set(href, "link");
  return found;
}

/**
 * Resolve a redirect `Location` to a same-origin URL, or null when it is cross-origin.
 *
 * The probe follows a product redirect (today /h2-zones -> /design-studio,
 * LEGACY_2D_REDIRECTS_ENABLED) only when it stays on BASE_URL's origin. A root-relative
 * path is same-origin; `//host` is scheme-relative and therefore NOT (WHATWG URL would
 * resolve it against another host), so it is rejected here.
 */
function sameOriginUrl(location: string): string | null {
  if (location.startsWith("//")) return null;
  if (location.startsWith("/")) return `${BASE_URL}${location}`;
  try {
    const url = new URL(location);
    return url.origin === new URL(BASE_URL).origin ? url.href : null;
  } catch {
    return null;
  }
}

async function targetsLeg(): Promise<string | null> {
  // One entry per href so the detail lists every href=status exactly once (the followed
  // product redirect overwrites its manual 3xx entry with the arrow form).
  const details = new Map<string, string>();
  const failures: string[] = [];
  for (const [href, rule] of targets()) {
    const res = await probeFetch(
      new URL(href, BASE_URL).toString(),
      { redirect: "manual" },
      { timeoutMs: TIMEOUT_MS, retries: 0, label: `RA-4970-targets GET ${href}` },
    );
    details.set(href, `${href}=${res.status}`);
    if (rule === "open") {
      if (res.status !== 200) failures.push(`${href} status=${res.status} (open target must be 200)`);
      continue;
    }
    if (rule === "account") {
      const location = res.headers.get("location") ?? "";
      if (res.status === 200) continue;
      if (res.status >= 300 && res.status < 400 && location.startsWith("/auth/login")) {
        // Amendment 6: list each account route that redirects to sign-in, and where it goes.
        details.set(href, `${href}=${res.status}->${location}`);
        continue;
      }
      // A product redirect is acceptable only when it is same-origin and following it reaches
      // a 200 HTML page: a dead link or a cross-origin hop still fails.
      if (res.status >= 300 && res.status < 400) {
        const destination = sameOriginUrl(location);
        if (destination === null) {
          failures.push(`${href} status=${res.status} location=${location} (redirect is not same-origin)`);
          continue;
        }
        const followed = await probeFetch(
          destination,
          {},
          { timeoutMs: TIMEOUT_MS, retries: 0, label: `RA-4970-targets follow ${href}` },
        );
        const followedType = followed.headers.get("content-type") ?? "";
        if (followed.status === 200 && followedType.includes("text/html")) {
          details.set(href, `${href}=${res.status}->${location}=200`);
          continue;
        }
        failures.push(`${href} status=${res.status} location=${location} followed to ${followed.status} (expected a 200 HTML destination)`);
        continue;
      }
      failures.push(`${href} status=${res.status} (account target must be 200 or a redirect)`);
      continue;
    }
    if (res.status !== 200) {
      failures.push(`${href} status=${res.status} (link must be 200)`);
      continue;
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) failures.push(`${href} content-type=${contentType} (expected text/html)`);
  }
  // SPEC §8.A leg 3 requires the detail to list every href=status, on a pass as well as a
  // fail. probe-kit drops a passing leg's detail and truncates any detail past 300 chars, so
  // print the full list on its own line before the marker.
  const detail = [...details.values()].join(", ");
  console.log(`RA-4970-targets detail: ${detail}`);
  if (failures.length > 0) return `${failures.join("; ")} — ${detail}`;
  return null;
}

/** A path that must 404 on the fixture host; used to measure what the site shell alone renders. */
const BASELINE_404_PATH = "/ra-4970-no-such-page";

async function brandedLeg(): Promise<string | null> {
  const res = await getWithHost("/features", FIXTURE_HOST);
  if (res.status !== 404) return `status=${res.status} (expected 404)`;
  const leaked = [H1, "Checked against the code on", "Built, switched off", "Not built"]
    .filter((needle) => res.text.includes(needle));
  if (leaked.length > 0) return `the 404 body carries feature copy: ${leaked.join(", ")}`;
  if (res.text.includes("<table")) return "the 404 body renders the feature tables";
  // The site shell (header/footer) can legitimately name a tool, byte-identical to one entry
  // name ("DC System Configurator"), so measure the shell with a baseline 404 on the same host
  // and exclude only the names it renders. Every other entry name must be absent (amendment 5).
  const baseline = await getWithHost(BASELINE_404_PATH, FIXTURE_HOST);
  if (baseline.status !== 404) {
    return `baseline GET ${BASELINE_404_PATH} status=${baseline.status} (expected 404 to measure the site shell)`;
  }
  const shellNames = new Set(
    FEATURE_ENTRIES.filter((entry) => baseline.text.includes(entry.name)).map((entry) => entry.name),
  );
  const named = FEATURE_ENTRIES.filter(
    (entry) => !shellNames.has(entry.name) && res.text.includes(entry.name),
  );
  if (named.length > 0) {
    const excluded = shellNames.size > 0 ? [...shellNames].join(", ") : "none";
    return `the 404 body serves the entry name(s) ${named.map((entry) => entry.id).join(", ")} (shell names excluded: ${excluded})`;
  }
  const copied = FEATURE_ENTRIES.filter((entry) => res.text.includes(entry.what));
  if (copied.length > 0) return `the 404 body serves the entry copy for ${copied[0].id}`;
  if (shellNames.size > 0) {
    console.log(`RA-4970-branded detail: shell entry names excluded: ${[...shellNames].join(", ")}`);
  }
  return null;
}

async function main(): Promise<void> {
  try {
    const seeded = await probe.leg("4970-seed", seedLeg);
    if (seeded) {
      await probe.leg("4970-home", homeLeg);
      await probe.leg("4970-targets", targetsLeg);
      await probe.leg("4970-branded", brandedLeg);
    }
  } finally {
    await probe.leg("4970-cleanup", cleanupLeg);
    probe.finish();
  }
}

void main().catch((err) => {
  probe.fail("4970x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
