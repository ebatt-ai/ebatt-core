/**
 * Page legs RA-822p1 … RA-822p6 and the comparator RA-822pneg for the EBATT-823 §8.A probe
 * (scripts/verify-en50272-worked-cases.ts). Split out only to keep that probe under the 300-line
 * cap; part of the same §8.A artefact, no other caller (the scripts/lib/ebatt-817-browser-legs.ts and
 * scripts/lib/ebatt-816-browser-legs.ts precedent).
 *
 * Imports nothing from src/: every expected string and number is a literal copied from the public
 * page and the programme PRD, never imported from the code under test (the rule the EBATT-822 probe
 * states at scripts/verify-en50272-worked-cases.ts:29-31).
 *
 *   RA-822p1    GET /trust/en-50272-2 → 200; the clause table (caption-anchored) carries the eleven
 *               clause-cell needles and exactly 11 body rows; the first <h1> equals PAGE_H1.
 *   RA-822p2    the robots/googlebot metas grant no `index` token, at least one carries
 *               `noindex` + `follow`, and exactly one canonical <link> points at the page.
 *   RA-822p3    the case table carries exactly 10 rows; each row's numCells, capacityC10, q, a and d
 *               are numerically equal to the probe's own literals, and W09/W10 carry their
 *               pre-#2587 history cells.
 *   RA-822p4    the body carries the three disclosure markers and the 2001 edition.
 *   RA-822p5    GET /sitemap.xml → 200, has <urlset, omits en-50272-2, and lists /trust once.
 *   RA-822p6    GET /trust/en-50272-2 → 200 and the exact badge sentence after dash normalisation.
 *   RA-822pneg  the shared predicates accept a matching body/row and reject a non-matching one,
 *               including a wrong d and a near-miss claim, so p1–p6 can fail.
 *
 * Every page leg parses `visible(body)` — the document with every <script>…</script> removed — because
 * the App Router RSC flight payload repeats the page copy inside `self.__next_f.push(…)` chunks split
 * at arbitrary points (the verify-ebatt-574 / verify-ebatt-579 lesson). Reading the raw body could
 * match a caption or a needle inside a payload chunk.
 *
 * Each leg records its own verdict through `probe.leg` AND pushes it into `opts.verdicts`, so the
 * probe's `RESULT: PASS` line can never print over a page FAIL (spec Operator amendment 10).
 */
import { probeFetch } from "./probe-fetch";
import type { LegVerdict, Probe } from "./probe-kit";

export interface PageCaseLiteral {
  /** Page row id: W01 … W10. */
  pageRow: string;
  numCells: number;
  capacityC10: number;
  q: number;
  a: number;
  d: number;
}

export interface PageLegOpts {
  baseUrl: string;
  /** The probe's verdict accumulator; every page leg pushes its result here. */
  verdicts: boolean[];
  cases: readonly PageCaseLiteral[];
}

const PAGE_PATH = "/trust/en-50272-2";
const PAGE_H1 = "EN 50272-2:2001 verification: the hydrogen venting calculator";
const CANONICAL = "https://ebatt.ai/trust/en-50272-2";
const CLAUSE_CAPTION =
  "Each engine element, the EN 50272-2:2001 clause it rests on, and how it stands after this programme";
const CASE_CAPTION =
  "The ten worked cases, their expected values and the production capture of 26 November 2026";
const CLAUSE_NEEDLES = [
  "0.05 coefficient", "Q = 0.05", "Table 1 gas-evolution currents", "A = 28",
  "100 cm² minimum free area", "C_rt basis", "Qh2", "Stack-effect aperture",
  "Safety distance d", "recombination vent plugs", "fault-current sizing",
] as const;
const DISCLOSURE_MARKERS = ["as its own floor", "sets no minimum", "stack effect", "cube root of N", "2001"] as const;
const HISTORY: Readonly<Record<string, string>> = { W09: "Q 18.4, A 515.2", W10: "Q 0.1, A 100" };
/** The RSC flight payload repeats the copy in <script> chunks; strip it before ANY HTML parse. */
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
/** The served document with every <script>…</script> removed (RA-574 / RA-579 precedent). */
const visible = (html: string): string => html.replace(SCRIPT, "");

/** The badge sentence the page must state (P04). A literal, never imported from src/. */
export const BADGE_CLAIM =
  "Calculated per EN 50272-2:2001 — verified against 10 worked cases";
/** U+2013/U+2014 and their \\u201x escape spellings, both normalised to ASCII hyphen. */
const DASH_OR_ESCAPE = /[\u2013\u2014]|\\u201[34]/g;
export const normaliseClaim = (s: string): string => s.replace(DASH_OR_ESCAPE, "-");

/** null iff `body` carries the badge claim after dash normalisation. */
export function claimVerdict(body: string): LegVerdict {
  return normaliseClaim(body).includes(normaliseClaim(BADGE_CLAIM))
    ? null
    : "badge claim missing";
}

/** One attribute value from an open tag; attribute order is never assumed. */
function attr(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

/** Every <meta> that carries both a name and a content attribute, lower-cased names. */
function metaTags(html: string): Array<{ name: string; content: string }> {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const out: Array<{ name: string; content: string }> = [];
  for (const tag of tags) {
    const name = attr(tag, "name");
    const content = attr(tag, "content");
    if (name !== null && content !== null) out.push({ name: name.toLowerCase(), content });
  }
  return out;
}

/** Comma-separated directive tokens, trimmed and lower-cased. */
const tokens = (content: string): string[] =>
  content.split(",").map((token) => token.trim().toLowerCase()).filter(Boolean);

/** Text of an HTML fragment: tags stripped, the common entities decoded, whitespace collapsed. */
function textOf(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** The inner HTML of the first <h1>, or null when the page has none. */
function firstH1Inner(html: string): string | null {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  return match ? match[1] : null;
}

/** The table whose accessible name (wrapper aria-label) or <caption> is `caption`, to its </table>. */
function tableSlice(html: string, caption: string): string | null {
  const start = html.indexOf(caption);
  if (start < 0) return null;
  const end = html.indexOf("</table>", start);
  return end < 0 ? null : html.slice(start, end + "</table>".length);
}

/** Body rows of a table slice: everything after the last </thead>, cells' text in order. */
function bodyRows(slice: string): string[][] {
  const thead = slice.lastIndexOf("</thead>");
  const body = thead >= 0 ? slice.slice(thead + "</thead>".length) : slice;
  return (body.match(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi) ?? []).map((row) =>
    (row.match(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi) ?? []).map((cell) => textOf(cell)),
  );
}

/** null iff the body carries every needle; otherwise the list of missing needles. */
function pageFails(body: string, needles: readonly string[]): string | null {
  const missing = needles.filter((needle) => !body.includes(needle));
  return missing.length === 0 ? null : `missing needle(s): ${missing.join(" | ")}`;
}

/** null iff one case-table row matches its literal on numCells, capacityC10, q, a, d and history. */
function caseRowVerdict(cells: readonly string[], c: PageCaseLiteral): string | null {
  if (cells.length !== 11) return `${c.pageRow} has ${cells.length} cells, want 11`;
  if (cells[0] !== c.pageRow) return `row 0 is ${JSON.stringify(cells[0])}, want ${c.pageRow}`;
  const numeric: ReadonlyArray<[number, number, string]> = [
    [3, c.numCells, "numCells"], [4, c.capacityC10, "capacityC10"], [6, c.q, "q"],
    [7, c.a, "a"], [8, c.d, "d"],
  ];
  for (const [index, expected, column] of numeric) {
    const actual = Number.parseFloat(cells[index]);
    if (actual !== expected) return `${c.pageRow} ${column} ${cells[index]} (want ${expected})`;
  }
  const history = HISTORY[c.pageRow];
  if (history !== undefined && cells[9] !== history) {
    return `${c.pageRow} history ${JSON.stringify(cells[9])} (want ${JSON.stringify(history)})`;
  }
  return null;
}

/** One anonymous GET; a transport throw becomes the leg's verdict string, never a stack dump. */
async function getPage(url: string, label: string): Promise<{ status: number; body: string } | string> {
  try {
    const r = await probeFetch(url, { headers: {} }, { retries: 0, label });
    return { status: r.status, body: r.text };
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** RA-822p1: 200, the eleven clause rows inside the clause table, and the expected <h1>. */
async function clauseLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}${PAGE_PATH}`, "EBATT-823 GET /trust/en-50272-2");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  const html = visible(got.body);
  const slice = tableSlice(html, CLAUSE_CAPTION);
  if (slice === null) return "clause table not found";
  const missing = pageFails(slice, CLAUSE_NEEDLES);
  if (missing !== null) return missing;
  const rows = bodyRows(slice);
  if (rows.length !== 11) return `clause table has ${rows.length} body rows, want 11`;
  const h1 = textOf(firstH1Inner(html) ?? "");
  return h1 === PAGE_H1 ? null : `first <h1> is ${JSON.stringify(h1)}`;
}

/** RA-822p2: no meta grants index, one carries noindex+follow, one canonical link to the page. */
async function robotsLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}${PAGE_PATH}`, "EBATT-823 GET /trust/en-50272-2");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  const html = visible(got.body);
  const metas = metaTags(html).filter((meta) => meta.name === "robots" || meta.name === "googlebot");
  if (metas.length === 0) return "no robots or googlebot meta";
  const granting = metas.filter((meta) => tokens(meta.content).includes("index"));
  if (granting.length > 0) return `${granting.length} meta(s) grant index`;
  const noindexFollow = metas.some(
    (meta) => tokens(meta.content).includes("noindex") && tokens(meta.content).includes("follow"),
  );
  if (!noindexFollow) return "no meta carries both noindex and follow";
  const canonicals = (html.match(/<link\b[^>]*>/gi) ?? []).filter(
    (tag) => (attr(tag, "rel") ?? "").toLowerCase() === "canonical" && attr(tag, "href") === CANONICAL,
  );
  return canonicals.length === 1 ? null : `${canonicals.length} canonical link(s), want 1`;
}

/** RA-822p3: ten case rows numerically equal to the probe's literals, plus W09/W10 history. */
async function casesLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}${PAGE_PATH}`, "EBATT-823 GET /trust/en-50272-2");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  const html = visible(got.body);
  const slice = tableSlice(html, CASE_CAPTION);
  if (slice === null) return "case table not found";
  const rows = bodyRows(slice);
  if (rows.length !== 10) return `case table has ${rows.length} body rows, want 10`;
  for (const [index, literal] of opts.cases.entries()) {
    const verdict = caseRowVerdict(rows[index], literal);
    if (verdict !== null) return verdict;
  }
  return null;
}

/** RA-822p4: the three disclosure markers and the 2001 edition are on the page. */
async function disclosuresLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}${PAGE_PATH}`, "EBATT-823 GET /trust/en-50272-2");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  return pageFails(visible(got.body), DISCLOSURE_MARKERS);
}

/** RA-822p5: sitemap 200, <urlset, no en-50272-2, and /trust listed exactly once. */
async function sitemapLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}/sitemap.xml`, "EBATT-823 GET /sitemap.xml");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  const xml = got.body;
  if (!xml.includes("<urlset")) return "body has no <urlset";
  if (xml.includes("en-50272-2")) return "sitemap mentions en-50272-2";
  const trust = (xml.match(/<loc>https:\/\/ebatt\.ai\/trust<\/loc>/g) ?? []).length;
  return trust === 1 ? null : `/trust listed ${trust} time(s), want 1`;
}

/** RA-822p6: GET /trust/en-50272-2 → 200 and the exact badge sentence. */
async function badgeLeg(opts: PageLegOpts): Promise<LegVerdict> {
  const got = await getPage(`${opts.baseUrl}${PAGE_PATH}`, "EBATT-823 GET /trust/en-50272-2");
  if (typeof got === "string") return got;
  if (got.status !== 200) return `status ${got.status}`;
  return claimVerdict(visible(got.body));
}

/** RA-822pneg: the predicates accept a match and reject a near miss, including a wrong d. */
function comparatorLeg(cases: readonly PageCaseLiteral[]): LegVerdict {
  if (pageFails("<p>needle</p>", ["needle"]) !== null) return "pageFails rejected a present needle";
  if (pageFails("<p>other</p>", ["needle"]) === null) return "pageFails accepted an absent needle";
  const literal = cases[0];
  if (literal === undefined) return "no case literal to compare";
  const cells = [
    literal.pageRow, "VRLA", "Float", String(literal.numCells), String(literal.capacityC10),
    "1", String(literal.q), String(literal.a), String(literal.d), "match", "Q, A and d match",
  ];
  const accepted = caseRowVerdict(cells, literal);
  if (accepted !== null) return `caseRowVerdict rejected the correct row: ${accepted}`;
  const wrongD = cells.map((cell, index) => (index === 8 ? String(literal.d + 1) : cell));
  if (caseRowVerdict(wrongD, literal) === null) return `caseRowVerdict accepted a wrong d (${literal.d + 1})`;
  if (claimVerdict(`<p>${BADGE_CLAIM}</p>`) !== null) return "claimVerdict rejected the claim";
  if (claimVerdict(`<p>${BADGE_CLAIM.replace("10 worked", "9 worked")}</p>`) === null) {
    return "claimVerdict accepted 9 worked cases";
  }
  return null;
}

/** Runs the seven recorded legs, recording each through the probe and into `opts.verdicts`. */
export async function runPageLegs(probe: Probe, opts: PageLegOpts): Promise<void> {
  opts.verdicts.push(await probe.leg("822p1", () => clauseLeg(opts)));
  opts.verdicts.push(await probe.leg("822p2", () => robotsLeg(opts)));
  opts.verdicts.push(await probe.leg("822p3", () => casesLeg(opts)));
  opts.verdicts.push(await probe.leg("822p4", () => disclosuresLeg(opts)));
  opts.verdicts.push(await probe.leg("822p5", () => sitemapLeg(opts)));
  opts.verdicts.push(await probe.leg("822p6", () => badgeLeg(opts)));
  opts.verdicts.push(await probe.leg("822pneg", async () => comparatorLeg(opts.cases)));
}
