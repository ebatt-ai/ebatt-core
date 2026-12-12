/**
 * EBATT-610 §8.A Runtime Acceptance — /favicon.ico is served on both hosts, and
 * each tenant's HTML links its own icons (eBatt's set by default, only the
 * Kereru SVG mark on kereru.example).
 *
 * Browser-free, GET-only over HTTP. Runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-610-favicon-runtime
 *
 * Legs:
 *   RA-610a/<host>  GET /favicon.ico with Host ebatt.ai and with Host
 *                   kereru.example → 200, content-type image/*, ICO magic
 *                   00000100 (the asset layer serves public/ for every host).
 *   RA-610a/default-host  the same GET on the preview's own host (no override),
 *                   through the bounded `probeFetch` helper — the one request
 *                   here that fetch can make. Additive to the SPEC §8.A table.
 *   RA-610b         GET /design-studio, Host ebatt.ai → 200; icon-family links
 *                   rel=icon → /favicon.ico, rel="shortcut icon" → /favicon.ico,
 *                   rel=apple-touch-icon → /icons/icon-512x512.png; the HTML has
 *                   neither /tenants/kereru/ nor /icons/icon-192x192.png (the
 *                   EBATT-585 RA-PW-b/c/f fixture string).
 *   RA-610c         GET /design-studio, Host kereru.example → 200; a rel=icon
 *                   link → /tenants/kereru/icon.svg and no icon-family link
 *                   whose href is /favicon.ico or starts with /icons/.
 *   RA-610d         GET /tenants/kereru/icon.svg, Host kereru.example → 200,
 *                   content-type image/svg+xml.
 *
 * Every leg prints its detail on PASS too, so the content-type the Workers asset
 * layer serves for /favicon.ico is on record in the job log.
 *
 * Host-override requests use `node:http` `request()`, which transmits the given
 * `host` header (WHATWG fetch forbids setting it); the helper is the EBATT-585
 * `getWithHost` (verify-dsc-pw-tenant-brand.ts) buffered as bytes so the ICO
 * header can be read. PROBE_TIMEOUT_MS is a per-socket idle timeout; the leg
 * file's timeout-minutes bounds the total.
 *
 * Reads the Kereru tenant row scripts/fixtures/test-tenant.sql seeds in the preview's local D1.
 * Seeds nothing, writes nothing, calls no rate-limited route, never self-skips.
 *
 * What it does not prove: which linked icon a real browser displays when several
 * rel=icon links exist (SPEC §7.2 item 4), or the production hosts (SPEC §9).
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { KERERU_HOST } from "./lib/kereru-host";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;
const EBATT_HOST = "ebatt.ai";
const DS_PATH = "/design-studio";
const FAVICON = "/favicon.ico";
const EBATT_APPLE_ICON = "/icons/icon-512x512.png";
const KERERU_ICON = "/tenants/kereru/icon.svg";
const ICO_MAGIC = "00000100";
const ICO_MAGIC_BYTES = 4;
const ICON_RELS = ["icon", "shortcut icon", "apple-touch-icon"];
const EBATT_HTML_ABSENT = ["/tenants/kereru/", "/icons/icon-192x192.png"];

interface HostResponse { status: number; contentType: string; body: Buffer }

/** One GET with an explicit Host header, buffered as bytes. TIMEOUT_MS is a per-socket idle timeout. */
function getWithHost(path: string, host: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: base.hostname, port: base.port, path, method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({
          status: res.statusCode ?? 0,
          contentType: String(res.headers["content-type"] ?? ""),
          body: Buffer.concat(chunks),
        }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-610 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

interface LinkTag { rel: string; href: string }

/** The icon-family <link>s in the HTML, attribute order-independent. */
function iconLinks(html: string): LinkTag[] {
  return (html.match(/<link\b[^>]*>/g) ?? [])
    .map((tag) => ({ rel: /\brel="([^"]*)"/.exec(tag)?.[1] ?? "", href: /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "" }))
    .filter((l) => ICON_RELS.includes(l.rel));
}

function hasLink(links: LinkTag[], rel: string, href: string): boolean {
  return links.some((l) => l.rel === rel && l.href === href);
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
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

/** 200, an image/* content-type and the ICO magic bytes. */
async function faviconServed(host: string): Promise<[boolean, string]> {
  const r = await getWithHost(FAVICON, host);
  const magic = icoMagic(r.body);
  const ok = r.status === HTTP_OK && r.contentType.startsWith("image/") && magic === ICO_MAGIC;
  return [ok, `status=${r.status} contentType=${r.contentType} magic=${magic} bytes=${r.body.length}`];
}

/** Hex of the first ICO_MAGIC_BYTES bytes, or "" when the body is shorter. */
function icoMagic(bytes: ArrayLike<number>): string {
  return Array.from({ length: Math.min(ICO_MAGIC_BYTES, bytes.length) }, (_, i) =>
    bytes[i].toString(16).padStart(2, "0")).join("");
}

/**
 * RA-610a on the preview's own host via probeFetch. `text` is UTF-8 decoded, and
 * the ICO magic bytes are all ASCII, so their char codes are the wire bytes; a
 * non-ASCII lead byte decodes to U+FFFD and fails the comparison, never passes it.
 */
async function faviconServedDefaultHost(): Promise<[boolean, string]> {
  const r = await probeFetch(`${BASE_URL}${FAVICON}`, { headers: { "accept-encoding": "identity" } },
    { timeoutMs: TIMEOUT_MS, label: "EBATT-610 GET /favicon.ico" });
  const contentType = r.headers.get("content-type") ?? "";
  const magic = icoMagic(Array.from(r.text.slice(0, ICO_MAGIC_BYTES), (c) => c.charCodeAt(0)));
  const ok = r.status === HTTP_OK && contentType.startsWith("image/") && magic === ICO_MAGIC;
  return [ok, `status=${r.status} contentType=${contentType} magic=${magic} bytes=${r.bytes}`];
}

async function ebattDesignStudio(): Promise<[boolean, string]> {
  const r = await getWithHost(DS_PATH, EBATT_HOST);
  const html = r.body.toString("utf8");
  const links = iconLinks(html);
  const missing = [
    ["icon", FAVICON], ["shortcut icon", FAVICON], ["apple-touch-icon", EBATT_APPLE_ICON],
  ].filter(([rel, href]) => !hasLink(links, rel, href)).map(([rel, href]) => `${rel}→${href}`);
  const leaked = EBATT_HTML_ABSENT.filter((s) => html.includes(s));
  const ok = r.status === HTTP_OK && missing.length === 0 && leaked.length === 0;
  return [ok, `status=${r.status} contentType=${r.contentType} missing=${JSON.stringify(missing)} ` +
    `leaked=${JSON.stringify(leaked)} iconLinks=${JSON.stringify(links)}`];
}

async function kereruDesignStudio(): Promise<[boolean, string]> {
  const r = await getWithHost(DS_PATH, KERERU_HOST);
  const links = iconLinks(r.body.toString("utf8"));
  const hasOwn = hasLink(links, "icon", KERERU_ICON);
  const ebattLinks = links.filter((l) => l.href === FAVICON || l.href.startsWith("/icons/"));
  const ok = r.status === HTTP_OK && hasOwn && ebattLinks.length === 0;
  return [ok, `status=${r.status} contentType=${r.contentType} hasKereruIcon=${hasOwn} ` +
    `ebattLinks=${JSON.stringify(ebattLinks)} iconLinks=${JSON.stringify(links)}`];
}

async function kereruIconServed(): Promise<[boolean, string]> {
  const r = await getWithHost(KERERU_ICON, KERERU_HOST);
  const ok = r.status === HTTP_OK && r.contentType.startsWith("image/svg+xml");
  return [ok, `status=${r.status} contentType=${r.contentType} bytes=${r.body.length}`];
}

async function main(): Promise<void> {
  console.log(`EBATT-610 §8.A favicon / tenant icon probe against ${BASE_URL}`);

  for (const host of [EBATT_HOST, KERERU_HOST]) {
    await leg(`RA-610a/${host} GET /favicon.ico is an ICO image`, () => faviconServed(host));
  }
  await leg("RA-610a/default-host GET /favicon.ico is an ICO image (probeFetch)", faviconServedDefaultHost);
  await leg("RA-610b eBatt Design Studio links the eBatt icons and no Kereru or 192 px path", ebattDesignStudio);
  await leg("RA-610c Kereru Design Studio links only its own SVG mark", kereruDesignStudio);
  await leg("RA-610d Kereru icon.svg is served as SVG", kereruIconServed);

  if (failures.length > 0) {
    console.error(`EBATT-610 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-610 §8.A: all legs passed (RA-610a–d)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
