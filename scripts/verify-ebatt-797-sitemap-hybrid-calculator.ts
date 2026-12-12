import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
/** `BASE_URL` in src/app/sitemap.ts: the <loc>s are production URLs whatever host serves the file. */
const SITEMAP_BASE = "https://ebatt.ai";
const HYBRID_PATH = "/hybrid-calculator";
const HYBRID_LOC = `<loc>${SITEMAP_BASE}${HYBRID_PATH}</loc>`;
/** The entries that were in the sitemap before this change and must survive it. */
const KEPT_PATHS = [
  "/tools/ieee-485-battery-sizing",
  "/tools/hydrogen-venting-calculator",
  "/tools/dc-system-configurator",
  "/tools",
] as const;
/** A URL no route serves: the counting rule must report 0 for it, or a leg could pass by accident. */
const CONTROL_LOC = `<loc>${SITEMAP_BASE}/__ebatt-797-control</loc>`;
const HTTP_OK = 200;

const probe = createProbe("EBATT-797");

const countOf = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

/** The `<url>` block holding `loc`, or null. Splits on the tag: no indentation or attribute order is pinned. */
function urlBlock(xml: string, loc: string): string | null {
  return xml.split("<url>").slice(1).find((block) => block.includes(loc)) ?? null;
}

/** The text of the first `<tag>` inside `block`, or null. */
function field(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(block);
  return match === null ? null : match[1];
}

async function main(): Promise<void> {
  let sitemapStatus = 0;
  let xml = "";

  await probe.leg("797a", async () => {
    const res = await probeFetch(
      `${BASE_URL}/sitemap.xml`,
      { headers: {}, redirect: "manual" },
      { retries: 0, label: "ebatt-797 GET /sitemap.xml" },
    );
    sitemapStatus = res.status;
    xml = res.text;
    if (sitemapStatus !== HTTP_OK) return `GET /sitemap.xml → ${sitemapStatus}`;
    if (!xml.includes("<urlset")) return "the body is not a sitemap document (no <urlset)";
    const count = countOf(xml, HYBRID_LOC);
    if (count !== 1) return `${HYBRID_PATH} <loc> count ${count} (want 1)`;
    const block = urlBlock(xml, HYBRID_LOC);
    if (block === null) return `${HYBRID_PATH} is not inside a <url> block`;
    const frequency = field(block, "changefreq");
    const priority = field(block, "priority");
    if (frequency !== "monthly") return `${HYBRID_PATH} changefreq ${frequency} (want monthly)`;
    return priority !== null && Number(priority) === 0.9 ? null : `${HYBRID_PATH} priority ${priority} (want 0.9)`;
  });

  await probe.leg("797b", async () => {
    if (sitemapStatus !== HTTP_OK) return "RA-797a produced no sitemap document";
    const counts = KEPT_PATHS.map((path) => [path, countOf(xml, `<loc>${SITEMAP_BASE}${path}</loc>`)] as const);
    const bad = counts.filter(([, count]) => count !== 1);
    return bad.length === 0 ? null : bad.map(([path, count]) => `${path} ×${count}`).join(", ");
  });

  await probe.leg("797c", async () => {
    if (sitemapStatus !== HTTP_OK) return "RA-797a produced no sitemap document";
    const count = countOf(xml, CONTROL_LOC);
    return count === 0 ? null : `the control URL is in the sitemap ${count} time(s)`;
  });

  await probe.leg("797d", async () => {
    const res = await probeFetch(
      `${BASE_URL}${HYBRID_PATH}`,
      { headers: {}, redirect: "manual" },
      { retries: 0, label: `ebatt-797 GET ${HYBRID_PATH}` },
    );
    if (res.status !== HTTP_OK) return `GET ${HYBRID_PATH} → ${res.status}`;
    return /content="[^"]*noindex/i.test(res.text) ? `GET ${HYBRID_PATH} is marked noindex` : null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("797-main", errorText(err));
  probe.finish();
});
