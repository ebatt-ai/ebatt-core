/**
 * EBATT-881 §8.A Runtime Acceptance — the three edited pages, the new /vendors page and
 * /sitemap.xml serve the owner's 4 December 2026 copy on a REAL Workers preview.
 *
 * Browser-free and anonymous: five idempotent GETs, each with retries: 2. Creates nothing, needs no
 * session and never self-skips. Every <script> is removed before reading text, so the RSC flight
 * payload is never parsed. Legs print `PASS  RA-CM1x` / `FAIL  RA-CM1x` through probe-kit.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- cm-ruled-pages
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGES = ["/pricing", "/commercial-licence", "/open-source", "/vendors"] as const;
const HTTP_OK = 200;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const ANCHOR = /<a\b[^>]*\bhref="([^"]*)"/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

type Served = { status: number; html: string };

function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    const hex = e[1].toLowerCase() === "x";
    return String.fromCodePoint(hex ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** What a reader sees: scripts, comments and tags dropped, entities decoded, whitespace collapsed. */
function textOf(html: string): string {
  return decode(html.replace(SCRIPT, "").replace(COMMENT, "").replace(TAG, " ")).replace(/\s+/g, " ").trim();
}

function hrefs(html: string): string[] {
  return Array.from(html.replace(SCRIPT, "").matchAll(ANCHOR), (m) => decode(m[1]));
}

async function get(path: string): Promise<Served | null> {
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: {}, redirect: "manual" },
      { retries: 2, label: `cm-ruled-pages GET ${path}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] GET ${path} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** The visible text, or the reason the page cannot be read. */
function visible(served: Served | null, path: string): { text: string } | { error: string } {
  if (served === null) return { error: `${path}=no response` };
  if (served.status !== HTTP_OK) return { error: `${path}=${served.status}` };
  return { text: textOf(served.html) };
}

async function main(): Promise<void> {
  const probe = createProbe("cm-ruled-pages EBATT-881");
  const pages: Record<string, Served | null> = {};
  for (const path of PAGES) pages[path] = await get(path);
  const sitemap = await get("/sitemap.xml");

  await probe.leg("CM1a", async (): Promise<LegVerdict> => {
    const got = visible(pages["/pricing"], "/pricing");
    if ("error" in got) return got.error;
    const missing = ["Three promises", "Self-host the open core", "One flat annual fee for each branded site", "By quote"]
      .filter((s) => !got.text.includes(s));
    const banned = ["more users", "7,000"].filter((s) => got.text.includes(s));
    if (missing.length) return `/pricing missing: ${missing.join(", ")}`;
    return banned.length ? `/pricing contains banned: ${banned.join(", ")}` : null;
  });

  await probe.leg("CM1b", async (): Promise<LegVerdict> => {
    const got = visible(pages["/commercial-licence"], "/commercial-licence");
    if ("error" in got) return got.error;
    const missing = ["commission routing (planned)", "US$33,000 per year for each instance"].filter((s) => !got.text.includes(s));
    if (missing.length) return `/commercial-licence missing: ${missing.join(", ")}`;
    return got.text.includes("tenancy administration") ? "/commercial-licence still contains 'tenancy administration'" : null;
  });

  await probe.leg("CM1c", async (): Promise<LegVerdict> => {
    const got = visible(pages["/open-source"], "/open-source");
    if ("error" in got) return got.error;
    const missing = ["today it holds one feature, quote acceptance", "is open source under the GNU Affero General Public License"]
      .filter((s) => !got.text.includes(s));
    return missing.length ? `/open-source missing: ${missing.join(", ")}` : null;
  });

  await probe.leg("CM1d", async (): Promise<LegVerdict> => {
    const served = pages["/vendors"];
    if (served === null) return "/vendors=no response";
    if (served.status !== HTTP_OK) return `/vendors=${served.status}`;
    if (textOf(served.html).includes("Each month we show you which of your quotes buyers accepted")) {
      return "/vendors states the statement paragraph while the switch is off";
    }
    const missing: string[] = [];
    if (!textOf(served.html).includes("we do not take a commission")) missing.push("the no-commission sentence");
    if (!hrefs(served.html).includes("/manufacturer/register")) missing.push('href="/manufacturer/register"');
    return missing.length ? `/vendors missing: ${missing.join(", ")}` : null;
  });

  await probe.leg("CM1e", async (): Promise<LegVerdict> => {
    if (sitemap === null) return "/sitemap.xml=no response";
    if (sitemap.status !== HTTP_OK) return `/sitemap.xml=${sitemap.status}`;
    const count = sitemap.html.split("<loc>https://ebatt.ai/vendors</loc>").length - 1;
    return count === 1 ? null : `/sitemap.xml has ${count} /vendors <loc> entries`;
  });

  probe.finish();
}

void main();
