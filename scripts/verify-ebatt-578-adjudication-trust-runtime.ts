/**
 * EBATT-578 §8.A Runtime Acceptance — /methodology/adr, its IEEE 485 method detail pages and /trust
 * on a REAL Workers preview, under both UI variants.
 *
 * WHY. src/__tests__/app/methodology-adr-page.test.tsx renders the index in jsdom against the
 * generated module. Only a preview shows that the route is in the Worker build, that the table
 * reaches the served HTML as server-rendered text inside the root layout's one <main>, and that
 * the rows equal the adr/ files of the preview's own checkout. For the detail pages, only a preview
 * shows that notFound() is an HTTP 404 at the edge (not a streamed 200), and that no source comment
 * text reaches the served record.
 *
 * INDEPENDENT EXPECTATIONS (spec §8.A). This probe never imports
 * src/lib/marketing/generated-adr-content.ts or scripts/generate-adr-content.ts. It lists adr/
 * itself and parses each record with scripts/lib/adr-records.ts (pure, no fs), and it spells the
 * IEEE 485 method set out below. It reads the seven method records itself for their H1, their
 * `## ` lines and their HTML comments (lines starting `<!--` outside code fences). For /trust it
 * counts the newlines over the *.ts files under src/lib/calculations/server/ (tests excluded, the
 * rule at scripts/generate-adr-content.ts readInputs) and the `^(N, ` tuples in the DC seed
 * migration itself, read only; an empty count throws rather than pass.
 *
 * Legs (browser-free; anonymous GETs; creates nothing; needs no session; never self-skips):
 *   RA-578a  (Sprint 4) GET /methodology/adr, no cookie and ui=legacy → 200, <html data-ui> matches
 *            the variant, one <main>, one <h1> "Adjudication records" inside it, the <title>,
 *            meta description, canonical URL and the lede as the first <p> in <main>.
 *   RA-578b  (Sprint 4) the one <table> in <main>: thead Number/Title/Status/Date with scope=col,
 *            two <tbody>, the first opening with th[scope=rowgroup] "IEEE 485 method"; the body
 *            rows equal this probe's parse of adr/, newest first, method records then the rest.
 *   RA-578c  (Sprint 5) each of the 7 detail pages: 200, H1, [data-adr-body] headings and safety.
 *   RA-578d  (Sprint 5) unknown, unrendered and bare-number slugs → 404.
 *   RA-578e  (Sprint 5) the comments note, link scope, and no source comment text served.
 *   RA-578f  (Sprint 6) GET /trust on both variants: outline (<h1>, <h2>s), title, description, paragraphs.
 *   RA-578g  (Sprint 6) the /trust evidence table, with the derived engine and record counts.
 *   RA-578h  (Sprint 6) the /trust links, each fetched and 200.
 * RA-578a–h exist at Sprint 6. Pass (spec-level gate): `RA-578: 8/8 passed`.
 *
 * Every <script> is removed before parsing (the RSC flight payload repeats the copy), except for
 * RA-578c's raw [data-adr-body] safety checks, which read the unstripped response (spec §8.A).
 * HTML comments are dropped before text is compared, and entities are decoded, as in
 * scripts/verify-ebatt-577-about-runtime.ts. Legs print `PASS  RA-578<x>` / `FAIL  RA-578<x>` (two
 * spaces: scripts/ra-floor-guard.sh counts them; no floor edit). Every GET is one probeFetch with
 * retries: 0.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-578-adjudication-trust-runtime
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { probeFetch } from "./lib/probe-fetch";
import { isAdrRecordFile, parseAdrRecord, sortNewestFirst, type AdrRow } from "./lib/adr-records";

type Outcome = [boolean, string];
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
type Element = { attrs: string; inner: string };
/** One variant's response: the document with scripts removed, and its single <main> (or null). */
type Served = { variant: Variant; page: Page | null; doc: string; main: string | null };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const INDEX_PATH = "/methodology/adr";
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const RECORD_PREFIX = `${INDEX_PATH}/`;
/** Spec §8.A RA-578e: how much of each source comment is searched for in the served body. */
const PROBE_CHARS = 40;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

// Spec §4.6, by hand: the same strings as the page's unit test.
const TITLE = "Adjudication records";
const DESCRIPTION = "Every contested reading of a standard in eBatt, with its reasoning, published in full.";
const CANONICAL = "https://ebatt.ai/methodology/adr";
const LEDE = "Where a standard admits more than one reading, this is the reading eBatt implements, and why.";
const GROUP_LABEL = "IEEE 485 method";
const COLUMNS = ["col:Number", "col:Title", "col:Status", "col:Date"];
// Spec §4.7, by hand: the same string as the record page's unit test.
const COMMENTS_NOTE = "Working comments in the source record are not rendered here.";
const ADR_028 = "ADR-028-kt-symbol-and-temperature-clause";
const ENGINE_DIR = "src/lib/calculations/server";
const ENGINE_LINES_STEP = 1000; // #1856: /trust publishes "over N lines", rounded down to this step.
const DC_SEED = "migrations/0064_dc-systems-catalog-seed.sql";

// Spec §4.8, by hand: the same strings as the /trust unit test. Derived figures are parameters.
const TRUST_PATH = "/trust";
const TRUST_TITLE = "Trust the numbers";
const TRUST_H1 = "Why you can check this";
const TRUST_DESCRIPTION =
  "How eBatt's IEEE 485 implementation is built, checked and recorded — including what it does not do.";
const TRUST_CANONICAL = "https://ebatt.ai/trust";
const TRUST_LEDE = "Every figure traces to a clause, and every contested reading is written down.";
/** The section <h2>s in <main>, in order; "The project record" is EBATT-590's (corrections §5c). */
const TRUST_H2S = ["The method", "The adjudication record", "The project record", "What it does not do"];
/** Spec D12 / §5b: the one figure that cannot be derived, pinned to one CI run. */
const CI_RUN = "37094348909";
const TESTS_CELL =
  "14,108 passing, 0 failing, 11 skipped, across 1,111 files — the unit-tests run on branch iwo/EBATT-BUGFIX-1289, 3 October 2026";
const ROW_HEADERS = [
  "Engine",
  "Tests",
  "Adjudication records",
  "Stamped on the IEEE 485 compliance certificate",
  "Standards implemented",
];
const FORBIDDEN = ["Twenty-nine", "on main", "Stamped on every output", "catalogue data revision", "2019–2020"];
const TRUST_LINKS = [
  ["/features#not-built", "Features"],
  ["/methodology/adr", "Adjudication records"],
  ["/methodology", "Methodology"],
  ["/open-source", "Open source"],
];
/** Spec D2 / §4.4. Deliberately NOT imported from the generated module: the probe checks it. */
const METHOD_SLUGS = new Set([
  "ADR-015-section-method-adjudication",
  "ADR-016-capacity-rating-factor-kt",
  "ADR-017-temperature-voltage-window-procurement",
  "ADR-018-out-of-range-depth-of-discharge",
  "ADR-019-owner-adjudication-eodv-equalize-voltage-window",
  "ADR-020-kt-long-end-clamp-disclosure",
  "ADR-028-kt-symbol-and-temperature-clause",
]);

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const SVG = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const CELL = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const FENCE = /^\s*(```|~~~)/;
const HREF = /<a\b[^>]*\bhref="([^"]*)"/gi;
const PARA = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
const LINK = /<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
const CI_MARK = /<(\w+)\b[^>]*\bdata-ci-run="([^"]*)"[^>]*>([\s\S]*?)<\/\1>/g;

const LEGS: Array<[string, string]> = [
  ["RA-578a", "GET /methodology/adr → 200 on both variants, one <main>, <h1>, title, description, lede"],
  ["RA-578b", "the one table: thead, rowgroup label, body rows equal the probe's parse of adr/"],
  ["RA-578c", "each of the 7 detail pages: 200, <h1>, [data-adr-body] <h2> count and raw-body safety"],
  ["RA-578d", "unknown, unrendered and bare-number slugs → 404"],
  ["RA-578e", "comments note after the body and before the back link, link scope, no source comment served"],
  ["RA-578f", "GET /trust → 200 on both variants, one <main>, <h1>, title, description, canonical, <h2>s, paragraphs"],
  ["RA-578g", "the /trust evidence table: no thead, derived engine and record counts, pinned CI run, no retired copy"],
  ["RA-578h", "the /trust links, in order, each fetched → 200"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc} — ${detail}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a thrown error becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<Outcome>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** One GET, never following a redirect; a transport failure is null and fails every leg. */
async function get(path: string, cookie: string | null): Promise<Page | null> {
  const label = `GET ${path} ${cookie ?? "(no cookie)"}`;
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-578 ${label}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] ${label} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Entities decoded in one left-to-right pass, so "&amp;#39;" stays "&#39;". */
function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    const hex = e[1] === "x" || e[1] === "X";
    return String.fromCodePoint(hex ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** What a reader sees of a fragment: comments and tags dropped, entities decoded, ASCII whitespace collapsed. */
const textOf = (fragment: string): string =>
  decode(fragment.replace(COMMENT, "").replace(TAG, "")).replace(/[ \t\r\n]+/g, " ").trim();

/** Every `tag` element in `html` (the same tag never nests on this page). */
const elements = (html: string, tag: string): Element[] =>
  Array.from(html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "gi")), (m) => ({
    attrs: m[1],
    inner: m[2],
  }));

const attr = (attrs: string, name: string): string | null => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;

/** One row's cells as `scope:text` (scope "" when absent). */
const cells = (tr: string): string[] =>
  Array.from(tr.matchAll(CELL), (m) => `${attr(m[2], "scope") ?? ""}:${textOf(m[3])}`);

/** `fn` on each variant; a variant without a 200 and exactly one <main> fails without calling it. */
function eachVariant(served: Served[], fn: (s: Served, main: string) => Outcome): Outcome {
  const seen = served.map((s): Outcome =>
    s.main === null ? [false, `${s.variant}: ${statusOf(s.page)}, not exactly one <main>`] : fn(s, s.main),
  );
  return [seen.every(([ok]) => ok), seen.map(([, d]) => d).join("; ")];
}

/** Index of the first difference between two lists, or -1. */
function firstDiff(got: unknown[], want: unknown[]): number {
  for (let i = 0; i < Math.max(got.length, want.length); i += 1) if (!same(got[i], want[i])) return i;
  return -1;
}

/** adr/ on this checkout, parsed and sorted newest first: the probe's own expectation. */
function readRecords(): AdrRow[] {
  const dir = resolve(process.cwd(), "adr");
  const files = readdirSync(dir).filter(isAdrRecordFile);
  return sortNewestFirst(files.map((f) => parseAdrRecord(f, readFileSync(resolve(dir, f), "utf8"))));
}

/** Lines of `md` outside code fences, as [1-based line number, line]; fence lines themselves excluded. */
function unfenced(md: string): Array<[number, string]> {
  let fenced = false;
  const out: Array<[number, string]> = [];
  md.split("\n").forEach((line, i) => {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced) out.push([i + 1, line]);
  });
  return out;
}

const plain = (heading: string): string => heading.replace(/`/g, "").trim();
const collapse = (s: string): string => s.replace(/[ \t\r\n]+/g, " ").trim();

/** The first `# ` line outside fences, without the marker and backticks. */
const sourceH1 = (md: string): string => plain(unfenced(md).find(([, l]) => l.startsWith("# "))?.[1].slice(2) ?? "");

/** The `## ` lines outside fences, without the marker and backticks. */
const sourceH2s = (md: string): string[] => unfenced(md).filter(([, l]) => l.startsWith("## ")).map(([, l]) => plain(l.slice(3)));

type SourceComment = { at: string; probe: string };

/** Each line outside fences that starts `<!--`: the first PROBE_CHARS chars after it, whitespace-collapsed. */
function sourceComments(slug: string, md: string): SourceComment[] {
  const lines = md.split("\n");
  return unfenced(md)
    .filter(([, l]) => l.startsWith("<!--"))
    .map(([n, l]) => ({
      at: `adr/${slug}.md:${n}`,
      probe: collapse([l.slice(4), ...lines.slice(n)].join("\n")).slice(0, PROBE_CHARS),
    }));
}

/** The raw md of each IEEE 485 method record on this checkout. */
function readSources(): Map<string, string> {
  const dir = resolve(process.cwd(), "adr");
  return new Map(Array.from(METHOD_SLUGS, (slug) => [slug, readFileSync(resolve(dir, `${slug}.md`), "utf8")]));
}

/** The [data-adr-body] element of `slug`. No rendered body contains a <div>, so the first </div> closes it. */
const adrBody = (html: string, slug: string): RegExpExecArray | null =>
  new RegExp(`<div\\b[^>]*\\bdata-adr-body="${slug}"[^>]*>([\\s\\S]*?)</div>`).exec(html);

const hrefs = (html: string): string[] => Array.from(html.matchAll(HREF), (m) => m[1]);

const expectedRow = (r: AdrRow): string[] => [`row:ADR-${r.number}`, `:${r.title}`, `:${r.statusSummary}`, `:${r.date ?? ""}`];

function indexMeta(variant: Variant, doc: string, main: string): Outcome {
  const ui = HTML_UI.exec(doc)?.[1] ?? null;
  const h1s = elements(doc, "h1").map((h) => textOf(h.inner));
  const mainH1s = elements(main, "h1").map((h) => textOf(h.inner));
  const titles = elements(doc.replace(SVG, ""), "title").map((t) => textOf(t.inner));
  const descriptions = (doc.match(/<meta\b[^>]*\bname="description"[^>]*>/gi) ?? []).map((m) => decode(attr(m, "content") ?? ""));
  const canonicals = (doc.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []).map((m) => attr(m, "href"));
  const lede = elements(main, "p").map((p) => textOf(p.inner))[0] ?? null;
  const ok =
    ui === variant && same(h1s, [TITLE]) && same(mainH1s, [TITLE]) && same(titles, [TITLE]) &&
    same(descriptions, [DESCRIPTION]) && same(canonicals, [CANONICAL]) && lede === LEDE;
  return [ok, `${variant}: 200, data-ui=${JSON.stringify(ui)}, <main> ×1, <h1> ${JSON.stringify(h1s)} (in <main>: ${mainH1s.length}), <title> ${JSON.stringify(titles)}, description ×${descriptions.length}${same(descriptions, [DESCRIPTION]) ? " matches" : ` ${JSON.stringify(descriptions)}`}, canonical ${JSON.stringify(canonicals)}, lede ${lede === LEDE ? "matches" : JSON.stringify(lede)}`];
}

function indexTable(variant: Variant, main: string, records: AdrRow[]): Outcome {
  const tables = elements(main, "table");
  if (tables.length !== 1) return [false, `${variant}: ${tables.length} <table> in <main>, want 1`];
  const head = elements(tables[0].inner, "thead").flatMap((t) => elements(t.inner, "tr").flatMap((tr) => cells(tr.inner)));
  const bodies = elements(tables[0].inner, "tbody").map((b) => elements(b.inner, "tr").map((tr) => cells(tr.inner)));
  const label = bodies[0]?.[0] ?? [];
  const got = bodies.flatMap((rows, i) => (i === 0 ? rows.slice(1) : rows));
  const want = [...records.filter((r) => METHOD_SLUGS.has(r.slug)), ...records.filter((r) => !METHOD_SLUGS.has(r.slug))].map(expectedRow);
  const twelves = got.filter((row) => row[0] === "row:ADR-012").length;
  const at = firstDiff(got, want);
  const ok = same(head, COLUMNS) && bodies.length === 2 && same(label, [`rowgroup:${GROUP_LABEL}`]) && at < 0 && twelves === 2;
  const rowDetail = at < 0 ? `${got.length} body rows match` : `row #${at} is ${JSON.stringify(got[at] ?? null)}, want ${JSON.stringify(want[at] ?? null)}`;
  return [ok, `${variant}: thead ${JSON.stringify(head)}, <tbody> ×${bodies.length}, label ${JSON.stringify(label)}, ${rowDetail}, ADR-012 rows ×${twelves}, record files ${records.length}`];
}

/** Active content in a raw record body, or null: script, on*= handler, javascript:, comment, unscoped thead th. */
function unsafe(body: string): string | null {
  if (/<script/i.test(body)) return "<script in body";
  if (Array.from(body.matchAll(TAG), (t) => t[0]).some((t) => /\son[a-z]+\s*=/i.test(t))) return "on*= handler in body";
  if (/javascript:/i.test(body)) return "javascript: in body";
  if (body.includes("<!--")) return "<!-- in body";
  // <th\b, never <th: the latter also matches <thead>.
  const ths = elements(body, "thead").flatMap((t) => t.inner.match(/<th\b[^>]*>/g) ?? []);
  const unscoped = ths.filter((th) => !th.includes('scope="col"')).length;
  return unscoped ? `${unscoped} of ${ths.length} thead <th> without scope="col"` : null;
}

/** RA-578c for one record: the first failing check, or null. */
function detailProblem(slug: string, page: Page | null, md: string): string | null {
  if (!ok200(page)) return statusOf(page);
  const h1s = elements(page.html.replace(SCRIPT, ""), "h1").map((h) => textOf(h.inner));
  if (!same(h1s, [sourceH1(md)])) return `<h1> ${JSON.stringify(h1s)}, want ${JSON.stringify(sourceH1(md))}`;
  const body = adrBody(page.html, slug)?.[1];
  if (body === undefined) return "no [data-adr-body]";
  const h2s = elements(body, "h2").map((h) => textOf(h.inner));
  const want = sourceH2s(md);
  if (h2s.length !== want.length) return `${h2s.length} <h2> in body, want ${want.length}`;
  if (slug === ADR_028 && !same(h2s, want)) return `<h2> ${JSON.stringify(h2s)}, want ${JSON.stringify(want)}`;
  return unsafe(body);
}

function detailPages(links: string[], pages: Map<string, Page | null>, sources: Map<string, string>): Outcome {
  const want = Array.from(METHOD_SLUGS).sort();
  if (!same([...links].sort(), want)) return [false, `index table links ${JSON.stringify(links)}, want the 7 method slugs`];
  const problems = want.map((slug) => [slug, detailProblem(slug, pages.get(slug) ?? null, sources.get(slug) ?? "")]);
  const first = problems.find(([, p]) => p !== null);
  return [!first, first ? `${first[0]}: ${first[1]}` : `${want.length} pages: 200, <h1> and <h2> match adr/, raw bodies clean`];
}

async function notFoundPaths(records: AdrRow[]): Promise<Outcome> {
  const unrendered = records.find((r) => !METHOD_SLUGS.has(r.slug));
  if (!unrendered) return [false, "adr/ has no unrendered record"];
  const paths = ["ADR-999-not-a-record", unrendered.slug, "012"].map((s) => `${RECORD_PREFIX}${s}`);
  const seen: Array<[string, Page | null]> = [];
  for (const path of paths) seen.push([path, await get(path, null)]);
  const ok = seen.every(([, page]) => page?.status === HTTP_NOT_FOUND);
  return [ok, seen.map(([path, page]) => `${path} ${statusOf(page)}`).join("; ")];
}

/** RA-578e for one record: the first failing check, or null. Counts the comments checked into `checked`. */
function noteProblem(slug: string, page: Page | null, comments: SourceComment[], checked: { n: number }): string | null {
  if (!ok200(page)) return statusOf(page);
  const mains = elements(page.html.replace(SCRIPT, ""), "main");
  if (mains.length !== 1) return `${mains.length} <main>, want 1`;
  const main = mains[0].inner;
  const body = adrBody(main, slug);
  if (!body) return "no [data-adr-body] in <main>";
  const end = body.index + body[0].length;
  const paras = Array.from(main.matchAll(PARA)).filter((p) => (p.index ?? 0) >= end);
  const notes = Array.from(main.matchAll(PARA)).filter((p) => textOf(p[1]) === COMMENTS_NOTE);
  const back = paras.find((p) => hrefs(p[1]).includes(INDEX_PATH));
  if (notes.length !== 1) return `${notes.length} comments-note <p> in <main>, want 1`;
  if ((notes[0].index ?? 0) < end || !back || (back.index ?? 0) <= (notes[0].index ?? 0)) return "note not between the body and the back link";
  const outside = hrefs(main.slice(0, body.index) + main.slice(end));
  if (!same(outside, [INDEX_PATH])) return `links outside the body ${JSON.stringify(outside)}, want ["${INDEX_PATH}"]`;
  const text = collapse(textOf(body[1]));
  checked.n += comments.length;
  const leaked = comments.find((c) => text.includes(c.probe));
  return leaked ? `source comment ${leaked.at} served: ${JSON.stringify(leaked.probe)}` : null;
}

function commentsNote(pages: Map<string, Page | null>, comments: Map<string, SourceComment[]>): Outcome {
  const checked = { n: 0 };
  const slugs = Array.from(METHOD_SLUGS).sort();
  const problems = slugs.map((slug) => [slug, noteProblem(slug, pages.get(slug) ?? null, comments.get(slug) ?? [], checked)]);
  const first = problems.find(([, p]) => p !== null);
  return [!first, `${first ? `${first[0]}: ${first[1]}` : `${slugs.length} pages: note placed, one link outside the body`}, comments checked: ${checked.n}`];
}

/** The /methodology/adr/<slug> links in the index's one <table>, as slugs. */
function tableLinks(main: string | null): string[] {
  const table = main === null ? undefined : elements(main, "table")[0];
  return hrefs(table?.inner ?? "").filter((h) => h.startsWith(RECORD_PREFIX)).map((h) => h.slice(RECORD_PREFIX.length));
}

/** Each detail page fetched once, no cookie; RA-578c and RA-578e both read this map. */
async function fetchDetails(slugs: string[]): Promise<Map<string, Page | null>> {
  const pages = new Map<string, Page | null>();
  for (const slug of slugs) pages.set(slug, await get(`${RECORD_PREFIX}${slug}`, null));
  return pages;
}

/** `path` fetched once per variant (no cookie, ui=legacy), scripts removed, its one <main> found. */
async function serve(path: string): Promise<Served[]> {
  const fetched: Array<[Variant, Page | null]> = [
    ["cosmic", await get(path, null)],
    ["legacy", await get(path, `${UI_COOKIE}=legacy`)],
  ];
  return fetched.map(([variant, page]) => {
    const doc = ok200(page) ? page.html.replace(SCRIPT, "") : "";
    const mains = elements(doc, "main");
    return { variant, page, doc, main: mains.length === 1 ? mains[0].inner : null };
  });
}

/** Newlines over the engine's *.ts sources, tests excluded: the generator's rule, re-derived. Throws on 0. */
function engineLines(): number {
  const dir = resolve(process.cwd(), ENGINE_DIR);
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .map((f) => f.split(sep).join("/"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.split("/").includes("__tests__"));
  const lines = files.reduce((n, f) => n + (readFileSync(resolve(dir, f), "utf8").match(/\n/g)?.length ?? 0), 0);
  console.log(`[§8.A] engine: ${lines} lines over ${files.length} files`);
  if (files.length === 0 || lines === 0) throw new Error(`empty engine count: ${lines} lines over ${files.length} files`);
  return lines;
}

/** `(N, ` tuples at line start in the DC seed migration. Throws on 0. */
function dcSystems(): number {
  const count = readFileSync(resolve(process.cwd(), DC_SEED), "utf8").match(/^\(\d+, /gm)?.length ?? 0;
  console.log(`[§8.A] DC systems: ${count}`);
  if (count === 0) throw new Error(`empty DC count in ${DC_SEED}`);
  return count;
}

const en = (n: number): string => n.toLocaleString("en-US");
/** The generator's published engine figure (#1856), re-derived independently: the largest multiple of ENGINE_LINES_STEP strictly below the count. */
const over = (n: number): number => Math.floor((n - 1) / ENGINE_LINES_STEP) * ENGINE_LINES_STEP;

/** Spec §4.8's six paragraphs with EBATT-590's three (corrections §5c) after the fourth, by hand; the last carries the probe's own DC count. */
const trustParagraphs = (dc: number): string[] => [
  "IEEE Std 485-2020 is not a formula; it is a procedure with judgement in it. Sizing a battery to it means choosing a reading of §6 — which section of the duty cycle governs, which capacity rating factor applies at which duration, what to do when a duty falls outside the manufacturer's measured range — and a calculator that hides those choices is not simpler, only quieter.",
  "eBatt makes each one explicit. Nothing is hidden. The duty-cycle worksheet prints every period, its current change, its time to the end of the governing section, its capacity rating factor and its section term, and it marks the section the battery was sized on. The compliance notes name the clause behind each step. Where the standard is genuinely ambiguous, we record the reading as an architecture decision record, with its reasoning, and publish it.",
  "Six of those records settle the IEEE 485 questions specifically, ADR-015 to ADR-020: the section-walk method, the capacity rating factor and its long-end clamp, the temperature and voltage window, out-of-range depth of discharge, and end-of-discharge and equalise voltages. A seventh, ADR-028, came later — written on 21 September 2026 after a walkthrough found the symbol Kt attached to two different quantities on one screen. It rules which of them may carry the symbol, records the three alternatives it rejected and the reason for each, and names the mismatch the fix left behind rather than tidying it out of sight.",
  "That last clause is the point of the whole page. An adjudication record listing only the decisions that went well would be marketing.",
  "A requirement confirmed through the requirements path carries its own provenance: the field, the value, where the value came from and the moment it landed. Write the same field later through another path and the entry is dropped, rather than kept as a stale claim. That field then carries no provenance at all, and we would rather leave the gap than keep the lie. Provenance also covers only the requirement inputs an engineer confirms, not the figures a calculation derives from them, so the honest summary is narrower than it first sounds: you can establish where an input came from, and you trace a computed number through its clause and its adjudication record instead.",
  "Stage status works the same way round. The application derives each stage's status on every read from evidence it can point at — a requirements record, a specification document, an IEEE 485 result, a selected battery, a saved layout with its drawings, a request for quotation that somebody actually sent, and a package that reached completion rather than one somebody remembered ticking off on a Friday afternoon — and it never consults the stored status map that earlier versions kept. But the evidence test asks whether a result is present, not whether it is a result. An owner patching their own project can put an empty object where a calculation belongs. The stage counts it. So a project can be made to look further along than its artefacts justify, and that is a limit of an owner-scoped API rather than a claim anyone should read as a guarantee.",
  "The third one is the sentence engineers actually ask for, and it holds without qualification. If the assistant proposes a value that differs from one the engineer has already held in the project, the sizing tool does not quietly take the better guess and compute. It stops, says which value it wanted to change and what it wanted to change it to, waits for an answer, and then replaces only the keys the engineer agreed to in that conversation. It treats a difference of capitalisation as no difference at all. A model that can silently overwrite a held input is a model you have to check line by line, which is the opposite of useful.",
  "The capacity rating factor for VRLA comes from measured manufacturer discharge data in the eBatt catalogue, or from a selected product's own datasheet where its measured range covers the duty. For vented lead-acid it comes from one manufacturer's measured OPzS data. For nickel-cadmium it comes from a generic table nobody has validated against manufacturer data. Lithium is not sized by a rating factor at all: it has its own method, with every default named on the report. Nickel-cadmium and lithium sit outside IEEE 485 altogether. That is a limit, not a defect. The calculator displays the Peukert number because engineers expect to see it, then says on the screen, not in a footnote, that it does not apply it.",
  `The battery catalogue covers few ranges today. The DC system configurator searches an operator catalogue seeded with ${en(dc)} systems from a vendor dataset, plus the systems other publishers list. Prices are indicative, which the configurator says above its own results, and each result names its own data vintage and review status. None of that is a reason to distrust the arithmetic. All of it is a reason to have a result independently verified before it goes into a procurement. What is built, switched off and not built is listed under Features.`,
];

/** The five evidence rows as `scope:text`, with the probe's own engine and record counts. */
function evidenceRows(engine: number, records: number): string[][] {
  const values = [
    `over ${en(over(engine))} lines, server-side only, never sent to the browser`,
    TESTS_CELL,
    `${records}, published at /methodology/adr`,
    "Calculation engine version",
    "IEEE Std 485-2020 · EN 50272-2",
  ];
  return ROW_HEADERS.map((h, i) => [`row:${h}`, `:${values[i]}`]);
}

/** RA-578f for one variant: data-ui, <h1>, <title>, description, canonical and every <p> in <main>. */
function trustMeta(variant: Variant, doc: string, main: string, dc: number): Outcome {
  const ui = HTML_UI.exec(doc)?.[1] ?? null;
  const h1s = elements(doc, "h1").map((h) => textOf(h.inner));
  const mainH1s = elements(main, "h1").map((h) => textOf(h.inner));
  const titles = elements(doc.replace(SVG, ""), "title").map((t) => textOf(t.inner));
  const descriptions = (doc.match(/<meta\b[^>]*\bname="description"[^>]*>/gi) ?? []).map((m) => decode(attr(m, "content") ?? ""));
  const canonicals = (doc.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []).map((m) => attr(m, "href"));
  const paras = elements(main, "p").map((p) => textOf(p.inner));
  const h2s = elements(main, "h2").map((h) => textOf(h.inner));
  const want = [TRUST_LEDE, ...trustParagraphs(dc)];
  const at = firstDiff(paras, want);
  const ok =
    ui === variant && same(h1s, [TRUST_H1]) && same(mainH1s, [TRUST_H1]) && same(titles, [TRUST_TITLE]) &&
    same(descriptions, [TRUST_DESCRIPTION]) && same(canonicals, [TRUST_CANONICAL]) && same(h2s, TRUST_H2S) && at < 0;
  const paraDetail = at < 0 ? `${paras.length} <p> match` : `<p> #${at} is ${JSON.stringify(paras[at] ?? null)}, want ${JSON.stringify(want[at] ?? null)}`;
  return [ok, `${variant}: 200, data-ui=${JSON.stringify(ui)}, <h1> ${JSON.stringify(h1s)} (in <main>: ${mainH1s.length}), <title> ${JSON.stringify(titles)}, description ×${descriptions.length}${same(descriptions, [TRUST_DESCRIPTION]) ? " matches" : ` ${JSON.stringify(descriptions)}`}, canonical ${JSON.stringify(canonicals)}, <h2> ${JSON.stringify(h2s)}, ${paraDetail}`];
}

/** RA-578g for one variant: the first failing check, or every check summarised. */
function trustTable(variant: Variant, main: string, engine: number, records: number): Outcome {
  const tables = elements(main, "table");
  if (tables.length !== 1) return [false, `${variant}: ${tables.length} <table> in <main>, want 1`];
  if (/<thead\b/i.test(tables[0].inner)) return [false, `${variant}: the evidence table has a <thead>`];
  const rows = elements(tables[0].inner, "tr").map((tr) => cells(tr.inner));
  const want = evidenceRows(engine, records);
  const at = firstDiff(rows, want);
  if (at >= 0) return [false, `${variant}: row #${at} is ${JSON.stringify(rows[at] ?? null)}, want ${JSON.stringify(want[at] ?? null)}`];
  const marks = Array.from(main.matchAll(CI_MARK), (m) => ({ run: m[2], text: textOf(m[3]) }));
  if (marks.length !== 1 || marks[0].run !== CI_RUN || marks[0].text !== TESTS_CELL) {
    return [false, `${variant}: data-ci-run ${JSON.stringify(marks)}, want one ${CI_RUN} holding the Tests text`];
  }
  const banned = FORBIDDEN.filter((f) => textOf(main).includes(f));
  for (const f of [en(engine), String(engine)]) if (new RegExp(`(?<![\\d,])${f}(?![\\d,])`).test(textOf(main))) banned.push(f);
  if (banned.length) return [false, `${variant}: <main> contains ${JSON.stringify(banned)}`];
  return [true, `${variant}: ${rows.length} rows match (engine over ${en(over(engine))}, exact ${en(engine)} absent, records ${records}), data-ci-run="${CI_RUN}" ×1 on the Tests text, no retired copy`];
}

/** RA-578h: the cosmic <main>'s links equal TRUST_LINKS in order, and each is fetched once → 200. */
async function trustLinks(s: Served): Promise<Outcome> {
  if (s.main === null) return [false, `${s.variant}: ${statusOf(s.page)}, not exactly one <main>`];
  const links = Array.from(s.main.matchAll(LINK), (m) => [m[1], textOf(m[2])]);
  if (!same(links, TRUST_LINKS)) return [false, `links ${JSON.stringify(links)}, want ${JSON.stringify(TRUST_LINKS)}`];
  const seen: Array<[string, Page | null]> = [];
  for (const [href] of links) seen.push([href, await get(href, null)]);
  return [seen.every(([, page]) => ok200(page)), seen.map(([href, page]) => `${href} ${statusOf(page)}`).join("; ")];
}

/** RA-578f–h against /trust, with the probe's own engine, DC and record counts. */
async function trustLegs(records: AdrRow[], engine: number, dc: number): Promise<void> {
  const served = await serve(TRUST_PATH);
  await leg("RA-578f", async () => eachVariant(served, ({ variant, doc }, main) => trustMeta(variant, doc, main, dc)));
  await leg("RA-578g", async () => eachVariant(served, ({ variant }, main) => trustTable(variant, main, engine, records.length)));
  await leg("RA-578h", () => trustLinks(served[0]));
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-578 /methodology/adr and /trust probe → ${BASE_URL}`);
  const records = readRecords();
  const methodCount = records.filter((r) => METHOD_SLUGS.has(r.slug)).length;
  console.log(`[§8.A] adr/: ${records.length} records (${methodCount} IEEE 485 method)`);
  const sources = readSources();
  const comments = new Map(Array.from(sources, ([slug, md]) => [slug, sourceComments(slug, md)]));
  const where = Array.from(comments.values()).flat().map((c) => c.at);
  console.log(`[§8.A] source comments: ${where.length} (${where.join(", ")})`);
  console.log(`[§8.A] source <h2> counts: ${Array.from(sources, ([s, md]) => `${s.slice(0, 7)} ${sourceH2s(md).length}`).join(", ")}`);
  const engine = engineLines();
  const dc = dcSystems();

  const served = await serve(INDEX_PATH);

  await leg("RA-578a", async () => eachVariant(served, ({ variant, doc }, main) => indexMeta(variant, doc, main)));
  await leg("RA-578b", async () => eachVariant(served, ({ variant }, main) => indexTable(variant, main, records)));

  const links = tableLinks(served[0].main);
  const pages = await fetchDetails(links);
  await leg("RA-578c", async () => detailPages(links, pages, sources));
  await leg("RA-578d", () => notFoundPaths(records));
  await leg("RA-578e", async () => commentsNote(pages, comments));
  await trustLegs(records, engine, dc);

  const total = passed + failures.length;
  console.log(`RA-578: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-578 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
