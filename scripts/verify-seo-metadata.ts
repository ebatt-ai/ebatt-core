/**
 * EBATT-995 §8.A Runtime Acceptance — against a real Workers preview, every page's served <head>
 * declares exactly one canonical for the host that answered, the company pages keep eBatt's
 * canonical on a tenant host, and the signed-in/utility pages are noindex with none.
 *
 * Browser-free, GET-only over HTTP. Runs against `npm run preview` (BASE_URL defaults to
 * http://localhost:8788):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- seo-metadata
 *
 * Legs (one `PASS  RA-995…`/`FAIL  RA-995…` line each; exit 1 on any FAIL or zero legs):
 *   RA-995home      Host ebatt.ai, /                           → one canonical https://ebatt.ai (A1)
 *   RA-995features  Host ebatt.ai, /features                   → one canonical https://ebatt.ai/features, no noindex
 *   RA-995search    Host ebatt.ai, /battery-search             → one canonical https://ebatt.ai/battery-search
 *   RA-995quotes    Host ebatt.ai, /quotes (no cookie)         → 200, robots contains noindex
 *   RA-995studio    Host ebatt.ai, /design-studio (A7)         → one canonical https://ebatt.ai/design-studio, no noindex
 *   RA-995noindex   Host ebatt.ai, /batteries/1 (A7)           → 200, noindex, zero canonicals
 *   RA-995tenant    fixture; Host kereru.example, / and /about → canonical https://kereru.example and https://ebatt.ai/about
 *   RA-995alias     Host kr.example, /                         → canonical https://kereru.example
 *   RA-995product   Host kereru.example, /tools                → canonical https://kereru.example/tools
 *
 * The tenant fixture is re-applied inside RA-995tenant with the shared `runSqlite` helper, so a
 * missing local D1 is a recorded leg failure, never a pre-leg throw. It deletes nothing: the
 * fixture is additive and idempotent, and the workflow applies it before the legs. It reads only
 * HTTP responses and never notifies a search engine.
 *
 * Host-override requests use `node:http` `request()` (WHATWG fetch forbids setting Host); the
 * hostless readiness preflight uses the bounded `probeFetch` helper (EBATT-397 / #557).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { request } from "node:http";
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
const ALIAS_HOST = "kr.example";
const CANONICAL = /<link rel="canonical" href="([^"]+)"/g;
const ROBOTS = /<meta name="robots" content="([^"]+)"/g;
const fixtureSql = (): string =>
  readFileSync(join(process.cwd(), "scripts/fixtures/test-tenant.sql"), "utf8");
const probe = createProbe("EBATT-995");

interface HostResponse { status: number; body: string }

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
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-995 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

/** Every `<link rel="canonical">` href in the served document. */
function canonicalHrefs(html: string): string[] {
  return [...html.matchAll(CANONICAL)].map((match) => match[1]);
}

/** Every `<meta name="robots">` content value in the served document. */
function robotsContents(html: string): string[] {
  return [...html.matchAll(ROBOTS)].map((match) => match[1]);
}

/** Whether any served robots rule says noindex. */
function noindex(html: string): boolean {
  return robotsContents(html).some((content) => /noindex/i.test(content));
}

/** null when the response is 200 with exactly one canonical equal to `expected`. */
function canonicalProblem(r: HostResponse, expected: string): string | null {
  if (r.status !== HTTP_OK) return `status=${r.status}`;
  const hrefs = canonicalHrefs(r.body);
  if (hrefs.length !== 1) return `canonicals=${JSON.stringify(hrefs)}`;
  return hrefs[0] === expected
    ? null
    : `canonical=${JSON.stringify(hrefs[0])} expected ${JSON.stringify(expected)}`;
}

/** Joins the non-null problems, or null when the leg held. */
function verdict(problems: Array<string | null>): string | null {
  const failed = problems.filter((problem): problem is string => problem !== null);
  return failed.length === 0 ? null : failed.join("; ");
}

async function main(): Promise<void> {
  // Bounded, hostless readiness preflight (EBATT-397 / #557).
  const ready = await probeFetch(`${BASE_URL}/`, {}, { timeoutMs: TIMEOUT_MS, label: "EBATT-995 preview preflight" });
  if (ready.status !== HTTP_OK) throw new Error(`GET ${BASE_URL}/ answered ${ready.status} — is the preview running?`);

  await probe.leg("995home", async () => canonicalProblem(await getWithHost("/", EBATT_HOST), EBATT_ORIGIN));

  await probe.leg("995features", async () => {
    const r = await getWithHost("/features", EBATT_HOST);
    return verdict([
      canonicalProblem(r, `${EBATT_ORIGIN}/features`),
      noindex(r.body) ? "robots contains noindex" : null,
    ]);
  });

  await probe.leg("995search", async () =>
    canonicalProblem(await getWithHost("/battery-search", EBATT_HOST), `${EBATT_ORIGIN}/battery-search`));

  await probe.leg("995quotes", async () => {
    const r = await getWithHost("/quotes", EBATT_HOST);
    if (r.status !== HTTP_OK) return `status=${r.status}`;
    return noindex(r.body) ? null : `robots=${JSON.stringify(robotsContents(r.body))}`;
  });

  await probe.leg("995studio", async () => {
    const r = await getWithHost("/design-studio", EBATT_HOST);
    return verdict([
      canonicalProblem(r, `${EBATT_ORIGIN}/design-studio`),
      noindex(r.body) ? "robots contains noindex" : null,
    ]);
  });

  await probe.leg("995noindex", async () => {
    const r = await getWithHost("/batteries/1", EBATT_HOST);
    if (r.status !== HTTP_OK) return `status=${r.status}`;
    const hrefs = canonicalHrefs(r.body);
    return verdict([
      noindex(r.body) ? null : "robots missing noindex",
      hrefs.length === 0 ? null : `canonicals=${JSON.stringify(hrefs)}`,
    ]);
  });

  await probe.leg("995tenant", async () => {
    runSqlite(fixtureSql());
    return verdict([
      canonicalProblem(await getWithHost("/", KERERU_HOST), KERERU_ORIGIN),
      canonicalProblem(await getWithHost("/about", KERERU_HOST), `${EBATT_ORIGIN}/about`),
    ]);
  });

  await probe.leg("995alias", async () =>
    canonicalProblem(await getWithHost("/", ALIAS_HOST), KERERU_ORIGIN));

  await probe.leg("995product", async () =>
    canonicalProblem(await getWithHost("/tools", KERERU_HOST), `${KERERU_ORIGIN}/tools`));

  probe.finish();
}

main().catch((err) => {
  probe.fail("995probe", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
