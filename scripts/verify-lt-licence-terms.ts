/**
 * EBATT-891 §8.A Runtime Acceptance — the self-host licence terms on a REAL Workers preview.
 *
 * Browser-free and anonymous: three idempotent GETs, each with retries: 2. Creates nothing, needs no
 * session and never self-skips. Scripts and comments are removed before text is read, so the RSC
 * flight payload is never parsed. Legs print `PASS  RA-LT1x` / `FAIL  RA-LT1x` through probe-kit.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- lt-licence-terms
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGES = ["/pricing", "/commercial-licence", "/open-source"] as const;
const HTTP_OK = 200;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** A phrase to look for: a plain fragment, or a regex when the retired wording must not be spelled. */
type Pattern = string | RegExp;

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

/** Cell 1 of the row whose first cell is `label` (the hosted-price check). */
function priceCell(html: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const row = new RegExp(`<tr\\b[^>]*>(?:(?!</tr>)[\\s\\S])*?${escaped}(?:(?!</tr>)[\\s\\S])*?</tr>`, "i").exec(html)?.[0];
  if (!row) return null;
  const cells = Array.from(row.matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi), (m) => textOf(m[1]));
  return cells[1] ?? null;
}

async function get(path: string): Promise<Served | null> {
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: {}, redirect: "manual" },
      { retries: 2, label: `lt-licence-terms GET ${path}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] GET ${path} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Whether `pattern` is present in `text`. RegExp patterns carry no `g` flag, so test() is stateless. */
function present(text: string, pattern: Pattern): boolean {
  return typeof pattern === "string" ? text.includes(pattern) : pattern.test(text);
}

/** A pattern's source spelling, for a failure detail. */
function spell(pattern: Pattern): string {
  return typeof pattern === "string" ? pattern : String(pattern);
}

function pageVerdict(
  served: Served | null,
  path: string,
  required: ReadonlyArray<Pattern>,
  banned: ReadonlyArray<Pattern>,
): LegVerdict {
  if (served === null) return `${path}=no response`;
  if (served.status !== HTTP_OK) return `${path}=${served.status}`;
  const text = textOf(served.html);
  const missing = required.filter((pattern) => !present(text, pattern)).map(spell);
  const hits = banned.filter((pattern) => present(text, pattern)).map(spell);
  if (missing.length) return `${path} missing: ${missing.join(", ")}`;
  return hits.length ? `${path} contains banned: ${hits.join(", ")}` : null;
}

async function main(): Promise<void> {
  const probe = createProbe("lt-licence-terms EBATT-891");
  const pages: Record<string, Served | null> = {};
  for (const path of PAGES) pages[path] = await get(path);

  await probe.leg("LT1a", async (): Promise<LegVerdict> =>
    pageVerdict(pages["/pricing"], "/pricing",
      ["US$33,000/yr for each instance", "one company, one brand and one country"],
      ["13,000", /\bentry\s+price\b/]));

  await probe.leg("LT1b", async (): Promise<LegVerdict> =>
    pageVerdict(pages["/commercial-licence"], "/commercial-licence",
      ["US$33,000 per year for each instance", "What the price does not include", "If you stop paying",
        "You keep the code we developed for you and you paid for"],
      ["13,000", /\bnamed\s+users\b/]));

  await probe.leg("LT1c", async (): Promise<LegVerdict> =>
    pageVerdict(pages["/open-source"], "/open-source",
      ["US$33,000 per year for each instance", "Free tier, then a charge for each report"],
      ["13,000"]));

  await probe.leg("LT1d", async (): Promise<LegVerdict> => {
    const wrong = ["/pricing", "/commercial-licence"].filter((path) => {
      const served = pages[path];
      return served === null || served.status !== HTTP_OK || priceCell(served.html, "Hosted white-label") !== "By quote";
    });
    return wrong.length === 0 ? null : `hosted white-label price is not "By quote": ${wrong.join(", ")}`;
  });

  probe.finish();
}

void main();
