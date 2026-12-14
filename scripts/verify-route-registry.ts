/**
 * EBATT-998 §8.A Runtime Acceptance — against a real Workers preview, /sitemap.xml describes the
 * host that answered and is byte-stable across two requests, every composed adjudication URL
 * answers 200, and /robots.txt is 200 text/plain with the OD-59 Content-Signal and the asking
 * host's Sitemap line.
 *
 * Browser-free, GET-only over HTTP, creates nothing and never notifies a search engine. Runs
 * against `npm run preview:local -- --port 8788` (BASE_URL defaults to http://localhost:8788):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- route-registry
 *
 * Legs (one `PASS  RA-998…`/`FAIL  RA-998…` line each; exit 1 on any FAIL or zero legs):
 *   RA-998default        Host ebatt.ai, /sitemap.xml   → 200 urlset, all locs ebatt.ai, /batteries once, no battery child, control absent
 *   RA-998stable         The same GET twice, 1 s apart → byte-identical bodies
 *   RA-998tenant         fixture; Host kereru.example  → 200, zero ebatt.ai, no /pricing, tenant root and /tools once, no ADR record
 *   RA-998records        Exactly 7 /methodology/adr/ locs, each 200 with Host ebatt.ai
 *   RA-998robots         Host ebatt.ai, /robots.txt    → 200 text/plain, Content-Signal header and A1 body line, eight disallows, default Sitemap
 *   RA-998robots-tenant  Host kereru.example           → Content-Signal header and A1 body line, tenant Sitemap, no ebatt.ai Sitemap
 *   RA-998reach          Host ebatt.ai, /batteries     → 200
 *
 * The tenant fixture is re-applied inside RA-998tenant with the shared `runSqlite` helper, so a
 * missing local D1 is a recorded leg failure, never a pre-leg throw. It deletes nothing: the
 * fixture is additive and idempotent, and the workflow applies it before the legs. Host-override
 * requests use `node:http` `request()` (WHATWG fetch forbids setting Host); the hostless readiness
 * preflight uses the bounded `probeFetch` helper (EBATT-397 / #557).
 *
 * The total loc count is deliberately NOT pinned: the unit test pins today's 32 (25 registry rows
 * + 7 records); SA-6 will add public battery ids and updates this leg's battery-child assertion.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { request, type IncomingHttpHeaders } from "node:http";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { KERERU_HOST, KERERU_ORIGIN } from "./lib/kereru-host";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;
const EBATT_HOST = "ebatt.ai";
const EBATT_ORIGIN = "https://ebatt.ai";
const CONTROL_URL = `${EBATT_ORIGIN}/__ebatt-998-control`;
const ADR_PREFIX = "/methodology/adr/";
const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";
const DISALLOWS = [
  "/admin-13/",
  "/admin-atlas-7/",
  "/admin-catalogue-review/",
  "/admin-interviews/",
  "/auth/",
  "/api/",
  "/purchase/",
  "/offline",
].map((prefix) => `Disallow: ${prefix}`);
const fixtureSql = (): string =>
  readFileSync(join(process.cwd(), "scripts/fixtures/test-tenant.sql"), "utf8");
const probe = createProbe("EBATT-998");

interface HostResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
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
        let body = "";
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-998 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

/** Every `<loc>` value in the served sitemap. */
function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

/** Joins the non-null problems, or null when the leg held. */
function verdict(problems: Array<string | null>): string | null {
  const failed = problems.filter((problem): problem is string => problem !== null);
  return failed.length === 0 ? null : failed.join("; ");
}

/** 200 plus a `<urlset>` body, or the reason the response is unusable. */
function usableSitemap(r: HostResponse): string | null {
  if (r.status !== HTTP_OK) return `status=${r.status}`;
  return r.body.includes("<urlset") ? null : "body is not a <urlset>";
}

async function main(): Promise<void> {
  // Bounded, hostless readiness preflight (EBATT-397 / #557).
  const ready = await probeFetch(`${BASE_URL}/`, {}, {
    timeoutMs: TIMEOUT_MS,
    label: "EBATT-998 preview preflight",
  });
  if (ready.status !== HTTP_OK) {
    throw new Error(`GET ${BASE_URL}/ answered ${ready.status} — is the preview running?`);
  }

  const defaultSitemap = await getWithHost("/sitemap.xml", EBATT_HOST);
  const defaultLocs = locs(defaultSitemap.body);

  await probe.leg("998default", async () => {
    return verdict([
      usableSitemap(defaultSitemap),
      defaultLocs.length === 0 ? "no <loc> entries" : null,
      defaultLocs.every((loc) => loc.startsWith(EBATT_ORIGIN))
        ? null
        : `loc(s) outside ${EBATT_ORIGIN}: ${defaultLocs.filter((loc) => !loc.startsWith(EBATT_ORIGIN)).join(", ")}`,
      defaultLocs.filter((loc) => loc === `${EBATT_ORIGIN}/batteries`).length === 1
        ? null
        : `/batteries not listed exactly once`,
      defaultLocs.some((loc) => loc.startsWith(`${EBATT_ORIGIN}/batteries/`))
        ? "a /batteries/ child URL is listed"
        : null,
      defaultLocs.includes(CONTROL_URL) ? "the control URL is listed" : null,
    ]);
  });

  await probe.leg("998stable", async () => {
    const first = await getWithHost("/sitemap.xml", EBATT_HOST);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const second = await getWithHost("/sitemap.xml", EBATT_HOST);
    return verdict([
      usableSitemap(first),
      usableSitemap(second),
      first.body === second.body ? null : "two sitemap bodies differ",
    ]);
  });

  await probe.leg("998tenant", async () => {
    runSqlite(fixtureSql());
    const r = await getWithHost("/sitemap.xml", KERERU_HOST);
    const tenantLocs = locs(r.body);
    return verdict([
      usableSitemap(r),
      tenantLocs.some((loc) => loc.startsWith(EBATT_ORIGIN))
        ? `ebatt.ai loc(s): ${tenantLocs.filter((loc) => loc.startsWith(EBATT_ORIGIN)).join(", ")}`
        : null,
      tenantLocs.some((loc) => loc === `${KERERU_ORIGIN}/pricing`) ? "/pricing is listed" : null,
      tenantLocs.filter((loc) => loc === KERERU_ORIGIN).length === 1 ? null : "tenant root not listed exactly once",
      tenantLocs.filter((loc) => loc === `${KERERU_ORIGIN}/tools`).length === 1
        ? null
        : "tenant /tools not listed exactly once",
      tenantLocs.some((loc) => loc.includes(ADR_PREFIX)) ? "an ADR record is listed" : null,
    ]);
  });

  await probe.leg("998records", async () => {
    const records = defaultLocs.filter((loc) => loc.includes(ADR_PREFIX));
    if (records.length !== 7) return `records=${records.length} expected 7`;
    const failed: string[] = [];
    for (const loc of records) {
      const path = new URL(loc).pathname;
      const r = await getWithHost(path, EBATT_HOST);
      if (r.status !== HTTP_OK) failed.push(`${path}=${r.status}`);
    }
    return failed.length === 0 ? null : `record URL(s) not 200: ${failed.join(", ")}`;
  });

  await probe.leg("998robots", async () => {
    const r = await getWithHost("/robots.txt", EBATT_HOST);
    const contentType = String(r.headers["content-type"] ?? "");
    const lines = r.body.trimEnd().split("\n");
    return verdict([
      r.status === HTTP_OK ? null : `status=${r.status}`,
      contentType.startsWith("text/plain") ? null : `content-type=${JSON.stringify(contentType)}`,
      r.headers["content-signal"] === CONTENT_SIGNAL
        ? null
        : `content-signal header=${JSON.stringify(r.headers["content-signal"])}`,
      lines[0] === "User-agent: *" ? null : `body line 1=${JSON.stringify(lines[0])}`,
      lines[1] === `Content-Signal: ${CONTENT_SIGNAL}`
        ? null
        : `body line 2=${JSON.stringify(lines[1])}`,
      JSON.stringify(lines.filter((line) => line.startsWith("Disallow:"))) ===
      JSON.stringify(DISALLOWS)
        ? null
        : `disallows=${JSON.stringify(lines.filter((line) => line.startsWith("Disallow:")))}`,
      lines.includes(`Sitemap: ${EBATT_ORIGIN}/sitemap.xml`)
        ? null
        : "default Sitemap line missing",
    ]);
  });

  await probe.leg("998robots-tenant", async () => {
    const r = await getWithHost("/robots.txt", KERERU_HOST);
    const lines = r.body.trimEnd().split("\n");
    return verdict([
      r.status === HTTP_OK ? null : `status=${r.status}`,
      r.headers["content-signal"] === CONTENT_SIGNAL
        ? null
        : `content-signal header=${JSON.stringify(r.headers["content-signal"])}`,
      lines[1] === `Content-Signal: ${CONTENT_SIGNAL}`
        ? null
        : `body line 2=${JSON.stringify(lines[1])}`,
      r.body.includes(`Sitemap: ${KERERU_ORIGIN}/sitemap.xml`)
        ? null
        : "tenant Sitemap line missing",
      r.body.includes(`Sitemap: ${EBATT_ORIGIN}`) ? "an ebatt.ai Sitemap line is present" : null,
    ]);
  });

  await probe.leg("998reach", async () => {
    const r = await getWithHost("/batteries", EBATT_HOST);
    return r.status === HTTP_OK ? null : `status=${r.status}`;
  });

  probe.finish();
}

main().catch((err) => {
  probe.fail("998probe", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
