import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGES = ["/commercial-licence", "/pricing", "/open-source"] as const;
const BANNED = ["7,000", "live payment catalogue", "October 2026"] as const;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

type Served = { status: number; html: string };
type Pages = Record<string, Served | null>;

function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    const hex = e[1] === "x" || e[1] === "X";
    return String.fromCodePoint(hex ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** What a reader sees of a fragment: scripts, comments and tags dropped, whitespace collapsed. */
const textOf = (fragment: string): string =>
  decode(fragment.replace(COMMENT, "").replace(TAG, "")).replace(/[ \t\r\n]+/g, " ").trim();

async function get(path: string): Promise<Served | null> {
  try {
    const res = await probeFetch(`${BASE_URL}${path}`, { headers: {}, redirect: "manual" },
      { retries: 0, label: `site-truth GET ${path}` });
    return { status: res.status, html: res.text.replace(SCRIPT, "") };
  } catch (error) {
    console.log(`[§8.A] GET ${path} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** The price cell of the row whose first cell reads "Hosted white-label". */
function hostedPrice(html: string): string | null {
  const row = /<tr\b[^>]*>(?:(?!<\/tr>)[\s\S])*?Hosted white-label(?:(?!<\/tr>)[\s\S])*?<\/tr>/i.exec(html)?.[0];
  if (!row) return null;
  const cells = Array.from(row.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi), (m) => textOf(m[1]));
  return cells[1] ?? null;
}

async function main(): Promise<void> {
  const probe = createProbe("site-truth-2026-12 ST_S1");
  const pages: Pages = {};
  for (const path of PAGES) pages[path] = await get(path);
  const html = (path: string): string | null => pages[path]?.html ?? null;

  await probe.leg("STa", async (): Promise<LegVerdict> => {
    const bad = PAGES.filter((p) => pages[p]?.status !== 200);
    return bad.length === 0 ? null : `not 200: ${bad.map((p) => `${p}=${pages[p]?.status ?? "none"}`).join(", ")}`;
  });

  await probe.leg("STb", async (): Promise<LegVerdict> => {
    const hits: string[] = [];
    for (const path of PAGES) {
      const body = html(path);
      if (body === null) { hits.push(`${path}=no response`); continue; }
      const text = textOf(body);
      for (const banned of BANNED) if (text.includes(banned)) hits.push(`${path}="${banned}"`);
    }
    return hits.length === 0 ? null : hits.join("; ");
  });

  await probe.leg("STc", async (): Promise<LegVerdict> => {
    const body = html("/open-source");
    return body !== null && textOf(body).includes("is open source under the GNU Affero General Public License")
      ? null : "/open-source does not say 'is open source under the GNU Affero General Public License'";
  });

  await probe.leg("STd", async (): Promise<LegVerdict> => {
    const bad = ["/pricing", "/commercial-licence"].filter((p) => {
      const body = html(p);
      return body === null || hostedPrice(body) !== "By quote";
    });
    return bad.length === 0 ? null : `hosted white-label price is not "By quote": ${bad.join(", ")}`;
  });

  await probe.leg("STe", async (): Promise<LegVerdict> => {
    const body = html("/commercial-licence");
    if (body === null) return "/commercial-licence=no response";
    const text = textOf(body);
    const missing = ["US$33,000 per year for each instance", "commission routing"].filter((s) => !text.includes(s));
    return missing.length === 0 ? null : `control strings missing: ${missing.join(", ")}`;
  });

  probe.finish();
}

void main();
