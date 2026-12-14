/**
 * EBATT-615 §8.A Runtime Acceptance — on kereru.example the rendered head
 * names no eBatt (its own origin excepted), links the Kereru manifest and
 * carries no OG image; the ebatt.ai head is unchanged.
 *
 * Browser-free, GET-only over HTTP. Runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-615-tenant-metadata-runtime
 *
 * Tag scan: every <title>…</title>, <meta …> and <link …> in the WHOLE document
 * (Next 15.5 may stream metadata after </head> for non-bot user agents, SPEC
 * §2.3). Attributes are read order-independently; a meta's key is its
 * `property` or its `name`. The one allow-list entry is the exact tenant origin
 * `https://kereru.example`, removed from each tag before searching /ebatt/i.
 *
 * Legs:
 *   RA-615a/design-studio, RA-615a/home  GET with Host kereru.example → 200;
 *                   no scanned tag names eBatt; og:site_name = Kereru Power; no
 *                   og:image* / twitter:image* meta; exactly one rel=manifest →
 *                   /tenants/kereru/manifest.json; one rel=canonical: on
 *                   /design-studio it is ^https://kereru\.example/design-studio$
 *                   (EBATT-995), on / the bare origin ^https://kereru\.example/?$;
 *                   on / only, the description is the EBATT-615 branded template.
 *   RA-615b         RA-615a/design-studio with a Slackbot link-expander
 *                   User-Agent (the link-preview path the finding is about).
 *   RA-615c         GET the manifest href RA-615a read, Host kereru.example
 *                   → 200, JSON, short_name Kereru Power, name without eBatt,
 *                   icons[0].src /tenants/kereru/icon.svg.
 *   RA-615c/default-host  the same manifest on the preview's own host through
 *                   the bounded `probeFetch` helper (EBATT-397 guard).
 *   RA-615d         GET /design-studio, Host ebatt.ai → 200; the eBatt head
 *                   is unchanged apart from EBATT-995's own-path canonical
 *                   (^https://ebatt\.ai/design-studio$): og:site_name, manifest,
 *                   og:image, apple-mobile-web-app-title and twitter:card keep
 *                   their values, and the HTML holds no /tenants/kereru/.
 *
 * Every leg prints its detail on PASS too, so the rendered values are on record
 * in the job log.
 *
 * Host-override requests use `node:http` `request()`, which transmits the given
 * `host` header (WHATWG fetch forbids setting it); the helper is the EBATT-610
 * `getWithHost` plus an optional user-agent. PROBE_TIMEOUT_MS is a per-socket
 * idle timeout; the leg file's timeout-minutes bounds the total.
 *
 * Reads the Kereru tenant row scripts/fixtures/test-tenant.sql seeds in the preview's local D1.
 * Seeds nothing, writes nothing, calls no rate-limited route, never self-skips.
 *
 * What it does not prove: how a specific chat client renders the card,
 * unfurl-cache expiry, iOS home-screen behaviour, or the production hosts
 * (SPEC §9 post-deploy check).
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { KERERU_CANONICAL, KERERU_HOST, KERERU_ORIGIN } from "./lib/kereru-host";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;
const EBATT_HOST = "ebatt.ai";
const KERERU_MANIFEST = "/tenants/kereru/manifest.json";
const KERERU_ICON = "/tenants/kereru/icon.svg";
const KERERU_DESCRIPTION = "Kereru Power Standby DC Power System Configurator.";
const SLACKBOT_UA = "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";
const DS_PATH = "/design-studio";
const HOME_PATH = "/";
/** EBATT-995 A3: /design-studio names its own path on the answering host. */
const EBATT_DS_CANONICAL = `https://ebatt.ai${DS_PATH}`;
const KERERU_DS_CANONICAL = `${KERERU_ORIGIN}${DS_PATH}`;
const EBATT_OG_IMAGE = "/images/og-default.png";
const DETAIL_MAX_CHARS = 600;

interface HostResponse { status: number; contentType: string; body: string }

/** One GET with an explicit Host (and optional User-Agent) header. TIMEOUT_MS is a per-socket idle timeout. */
function getWithHost(path: string, host: string, userAgent?: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  const headers: Record<string, string> = { host, "accept-encoding": "identity", connection: "close" };
  if (userAgent) headers["user-agent"] = userAgent;
  return new Promise((resolve, reject) => {
    const req = request({ hostname: base.hostname, port: base.port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode ?? 0,
        contentType: String(res.headers["content-type"] ?? ""),
        body: Buffer.concat(chunks).toString("utf8"),
      }));
      res.on("error", reject);
    });
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-615 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

const ENTITIES: Readonly<Record<string, string>> = { quot: '"', "#x27": "'", "#39": "'", lt: "<", gt: ">", amp: "&" };

/** Undo the attribute escaping React applies, in one pass (so "&amp;quot;" stays "&quot;"). */
function decode(value: string): string {
  return value.replace(/&(quot|#x27|#39|lt|gt|amp);/g, (_, entity: string) => ENTITIES[entity]);
}

/** Every <title>, <meta> and <link> tag anywhere in the document, decoded. */
function scanTags(html: string): string[] {
  return (html.match(/<title\b[^>]*>[\s\S]*?<\/title>|<meta\b[^>]*>|<link\b[^>]*>/gi) ?? []).map(decode);
}

/** An attribute's value, order-independent; "" when absent. Leading whitespace rejects data-name= look-alikes. */
function attr(tag: string, name: string): string {
  return new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? "";
}

/** The content of every meta whose property or name is `key`. */
function metaContents(tags: string[], key: string): string[] {
  return tags.filter((t) => /^<meta\b/i.test(t) && (attr(t, "property") === key || attr(t, "name") === key))
    .map((t) => attr(t, "content"));
}

/** Every meta whose property or name starts with `prefix` (og:image, og:image:alt, …). */
function metaKeysWithPrefix(tags: string[], prefix: string): string[] {
  return tags.filter((t) => /^<meta\b/i.test(t))
    .map((t) => attr(t, "property") || attr(t, "name")).filter((k) => k.startsWith(prefix));
}

/** The href of every <link> whose rel is exactly `rel`. */
function linkHrefs(tags: string[], rel: string): string[] {
  return tags.filter((t) => /^<link\b/i.test(t) && attr(t, "rel") === rel).map((t) => attr(t, "href"));
}

function clip(value: unknown): string {
  const s = JSON.stringify(value);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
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

/** The manifest href RA-615a read from the Kereru HTML; RA-615c requests it. */
let kereruManifestHref = "";

/** RA-615a/b: the Kereru head assertions on one response. */
function kereruHeadChecks(r: HostResponse, path: string): [boolean, string] {
  const tags = scanTags(r.body);
  const offenders = tags.filter((t) => /ebatt/i.test(t.split(KERERU_ORIGIN).join("")));
  const siteName = metaContents(tags, "og:site_name");
  const images = [...metaKeysWithPrefix(tags, "og:image"), ...metaKeysWithPrefix(tags, "twitter:image")];
  const manifests = linkHrefs(tags, "manifest");
  const canonicals = linkHrefs(tags, "canonical");
  const description = metaContents(tags, "description");
  if (manifests.length === 1) kereruManifestHref = manifests[0];
  const descriptionOk = path !== HOME_PATH || (description.length === 1 && description[0] === KERERU_DESCRIPTION);
  const canonicalOk = canonicals.length === 1
    && (path === HOME_PATH ? KERERU_CANONICAL.test(canonicals[0]) : canonicals[0] === KERERU_DS_CANONICAL);
  const ok = r.status === HTTP_OK && tags.length > 0 && offenders.length === 0
    && siteName.length === 1 && siteName[0] === "Kereru Power" && images.length === 0
    && manifests.length === 1 && manifests[0] === KERERU_MANIFEST
    && canonicalOk && descriptionOk;
  return [ok, `status=${r.status} contentType=${r.contentType} tags=${tags.length} offenders=${clip(offenders)} ` +
    `og:site_name=${clip(siteName)} imageMetas=${clip(images)} manifest=${clip(manifests)} ` +
    `canonical=${clip(canonicals)} description=${clip(description)}`];
}

async function kereruHead(path: string, userAgent?: string): Promise<[boolean, string]> {
  return kereruHeadChecks(await getWithHost(path, KERERU_HOST, userAgent), path);
}

/** 200, JSON, the Kereru names and its own SVG mark. `fullCheck` adds the name and icon assertions (RA-615c). */
function manifestChecks(status: number, text: string, fullCheck: boolean): [boolean, string] {
  let parsed: { name?: unknown; short_name?: unknown; icons?: Array<{ src?: unknown }> } | null = null;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return [false, `status=${status} body is not JSON — ${String(err)} body=${clip(text)}`];
  }
  const name = String(parsed?.name ?? "");
  const iconSrc = String(parsed?.icons?.[0]?.src ?? "");
  const namesOk = parsed?.short_name === "Kereru Power";
  const fullOk = !fullCheck || (!/ebatt/i.test(name) && iconSrc === KERERU_ICON);
  const ok = status === HTTP_OK && namesOk && fullOk;
  return [ok, `status=${status} name=${clip(name)} short_name=${clip(parsed?.short_name)} icons[0].src=${clip(iconSrc)}`];
}

async function kereruManifest(): Promise<[boolean, string]> {
  const href = kereruManifestHref || KERERU_MANIFEST;
  const r = await getWithHost(href, KERERU_HOST);
  const [ok, detail] = manifestChecks(r.status, r.body, true);
  return [ok, `href=${href} contentType=${r.contentType} ${detail}`];
}

async function kereruManifestDefaultHost(): Promise<[boolean, string]> {
  const r = await probeFetch(`${BASE_URL}${KERERU_MANIFEST}`, { headers: { "accept-encoding": "identity" } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-615 GET ${KERERU_MANIFEST}` });
  const [ok, detail] = manifestChecks(r.status, r.text, false);
  return [ok, `contentType=${r.headers.get("content-type") ?? ""} ${detail}`];
}

/** RA-615d: the eBatt default head keeps every eBatt-identity field. */
async function ebattHead(): Promise<[boolean, string]> {
  const r = await getWithHost(DS_PATH, EBATT_HOST);
  const tags = scanTags(r.body);
  const canonicals = linkHrefs(tags, "canonical");
  const siteName = metaContents(tags, "og:site_name");
  const manifests = linkHrefs(tags, "manifest");
  const ogImages = metaContents(tags, "og:image");
  const appleTitle = metaContents(tags, "apple-mobile-web-app-title");
  const twitterCard = metaContents(tags, "twitter:card");
  const kereruInHtml = r.body.includes("/tenants/kereru/");
  const ok = r.status === HTTP_OK
    && canonicals.length === 1 && canonicals[0] === EBATT_DS_CANONICAL
    && siteName.length === 1 && siteName[0] === "eBatt.ai"
    && manifests.length === 1 && manifests[0] === "/manifest.json"
    && ogImages.some((c) => c.includes(EBATT_OG_IMAGE))
    && appleTitle.length === 1 && appleTitle[0] === "eBatt.ai"
    && twitterCard.length === 1 && twitterCard[0] === "summary_large_image" && !kereruInHtml;
  return [ok, `status=${r.status} canonical=${clip(canonicals)} og:site_name=${clip(siteName)} ` +
    `manifest=${clip(manifests)} og:image=${clip(ogImages)} apple-mobile-web-app-title=${clip(appleTitle)} ` +
    `twitter:card=${clip(twitterCard)} htmlHasKereruPath=${kereruInHtml}`];
}

async function main(): Promise<void> {
  console.log(`EBATT-615 §8.A white-label tenant metadata probe against ${BASE_URL}`);

  await leg("RA-615a/design-studio Kereru head names no eBatt, own manifest, no OG image", () => kereruHead(DS_PATH));
  await leg("RA-615a/home Kereru head names no eBatt, own manifest and description", () => kereruHead(HOME_PATH));
  await leg("RA-615b Kereru Design Studio head for a Slackbot link expander", () => kereruHead(DS_PATH, SLACKBOT_UA));
  await leg("RA-615c Kereru manifest is its own JSON with no eBatt name", kereruManifest);
  await leg("RA-615c/default-host Kereru manifest served on the preview host (probeFetch)", kereruManifestDefaultHost);
  await leg("RA-615d eBatt Design Studio head is unchanged", ebattHead);

  if (failures.length > 0) {
    console.error(`EBATT-615 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-615 §8.A: all legs passed (RA-615a–d)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
