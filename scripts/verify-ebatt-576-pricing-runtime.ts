/**
 * EBATT-576 §8.A Runtime Acceptance — /pricing serves correction 7 on a REAL Workers preview, under
 * both UI variants, with every credit figure equal to the constants checkout charges.
 *
 * WHY. src/__tests__/app/pricing-page.test.tsx renders the page in jsdom. Only a preview shows that
 * the route is in the Worker build, that the figures in src/lib/credits/types.ts reach the
 * server-rendered HTML, that the copy sits inside the root layout's one <main>, and that the title
 * and description a crawler reads are the page's (drawings-500, #304: green CI is not a working edge).
 *
 * Legs (browser-free; two anonymous GET /pricing; creates nothing; needs no session; never
 * self-skips):
 *   RA-576a  no cookie → 200, <html data-ui="cosmic">; ui=legacy → 200, <html data-ui="legacy">.
 *            Each has one <main>, and the document's only <h1>, inside it, reads "Pricing".
 *   RA-576b  the one <table> inside <main> is correction 7's, <th scope> on every heading cell, and
 *            every credit figure in it is computed here from CREDIT_COSTS and CREDIT_PACKS. The
 *            vendors cell's seeding figures come from `schema/config.json` `$defs.seeding` (EBATT-677
 *            A1), read with `readFileSync`; the sentence is pinned by exact match.
 *   RA-576c  the <p> elements inside <main> are the three short-form lines and the link line; the
 *            links are the /vendors row link and /commercial-licence (presence only). PRESENCE ONLY:
 *            P12 owns /commercial-licence and may land later, so the probe never fetches either and
 *            never reports one reachable. Also pins the "Three promises" <h2> and its one <ol>, the
 *            owner's three promises in order (EBATT-881), and that the section sits after the table
 *            and before the first <p>.
 *   RA-576d  the only <title> outside SVG is "Pricing"; the meta description and the canonical URL
 *            are the page's.
 *   RA-576e  the text inside <main> has no refund wording, no "Report ID", no PRODUCT_PRICING figure
 *            (US$19, US$29), and "professional" only inside the one quoted PDF overprint.
 *
 * Every <script> is removed before parsing, so the RSC flight payload, which repeats the copy in
 * chunks split at arbitrary points (verify-ebatt-567 FLIGHT_SEAM), is never read. The superlative
 * pattern is not copied here: the guard walks the page source, and RA-576b/c pin every served string.
 *
 * Legs print `PASS  RA-576<x>` / `FAIL  RA-576<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * them; no floor edit). Every GET is one probeFetch with retries: 0.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-576-pricing-runtime
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { probeFetch } from "./lib/probe-fetch";
import { CREDIT_COSTS, CREDIT_PACKS } from "../src/lib/credits/types";

export {};

/**
 * The /pricing vendors cell's seeding figures come from `schema/config.json`
 * `$defs.seeding` (EBATT-677 A1, Sprint 5). Read with `readFileSync` rather than
 * a JSON import: package.json is `"type": "module"`, so a plain JSON import
 * needs an import attribute, and `seeding-window.ts` is `server-only` and must
 * not be imported by a tsx probe.
 */
interface SeedingFigure {
  default: string | number;
}
interface SeedingConfig {
  endsOn: string;
  maxActivePublishers: number;
  inWindowStarterGrant: number;
}

function readSeedingConfig(): SeedingConfig {
  const path = join(process.cwd(), "schema/config.json");
  const config = JSON.parse(readFileSync(path, "utf8")) as {
    $defs?: { seeding?: { properties?: Record<string, SeedingFigure> } };
  };
  const properties = config.$defs?.seeding?.properties;
  if (!properties) throw new Error(`EBATT-677: ${path} has no $defs.seeding.properties`);
  const value = (key: keyof SeedingConfig): string | number => {
    const entry = properties[key];
    if (!entry || (typeof entry.default !== "string" && typeof entry.default !== "number")) {
      throw new Error(`EBATT-677: ${path} $defs.seeding.properties.${key}.default is missing`);
    }
    return entry.default;
  };
  return {
    endsOn: String(value("endsOn")),
    maxActivePublishers: Number(value("maxActivePublishers")),
    inWindowStarterGrant: Number(value("inWindowStarterGrant")),
  };
}

const SEEDING = readSeedingConfig();
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** `"2027-03-31"` → `"31 March 2027"`, matching `formatSeedingEndsOn` in
 *  `src/lib/credits/seeding-window.ts` (hand-copied: that module is server-only). */
function formatDay(day: string): string {
  const [year, month, date] = day.split("-");
  const monthName = MONTHS[Number(month) - 1];
  if (!monthName) throw new Error(`EBATT-677: seeding.endsOn has an invalid month: ${day}`);
  return `${Number(date)} ${monthName} ${year}`;
}

type Outcome = [boolean, string];
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
/** One variant's response: the document with scripts removed, and the inside of its one <main> (or null). */
type Served = { variant: Variant; page: Page | null; doc: string; main: string | null };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PATH = "/pricing";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

// Correction 7 (APPENDIX-CORRECTIONS-2026-10-03.md §7). Same strings as the page's unit test, by hand.
const TITLE = "Pricing";
const DESCRIPTION =
  "What eBatt costs — reports, credits, expert requests, hosted white-label and the self-host commercial licence.";
const CANONICAL = "https://ebatt.ai/pricing";
/** The PDF overprint the Draft row quotes: WATERMARK_TEXT in src/lib/pdf/watermark.tsx. */
const OVERPRINT = "DRAFT — NOT FOR PROFESSIONAL SUBMISSION";
const PARAGRAPHS = [
  "The hosted white-label fee is one flat annual fee for each branded site; a second brand or a second country is a second site at the same fee.",
  "The self-host licence is US$33,000 a year for each instance: one production copy and one test copy, for one company, one brand and one country. A second brand or a second country is a second instance at the same price, and the price does not move with users, quotes or calculations.",
  "Prices in US dollars, excluding tax.",
  "Commercial licence",
];
const LINKS = [
  ["/vendors", "Vendors and manufacturers"],
  ["/commercial-licence", "Commercial licence"],
];
/** The owner's three promises for /pricing (EBATT-881, PRD §5.1), by hand: importing the page's
 *  source would pin nothing. Same strings as src/__tests__/app/pricing-page.test.tsx. */
const PROMISES = [
  "A hosted white-label licence has no fee for each seat, each quote or each calculation. Nothing you pay for it rises because you used the tool more.",
  "The licence price you sign at is your price for three years.",
  "Hosting the open core yourself is free, and will stay free.",
];

// Every credit figure is computed from the constants createCreditPackCheckout charges and the credit
// manager deducts, so a served page that disagrees with them fails RA-576b.
const PACKS = Object.values(CREDIT_PACKS);
const PER_REPORT = PACKS.map((pack) => pack.per_report_cost);
const credits = (n: number): string => (n === 0 ? "Free" : `${n} credit${n === 1 ? "" : "s"}`);
const withCents = (cents: number): string => `US$${(cents / 100).toFixed(2)}`;
/** Whole dollars, as every pack is priced today; the page prints cents only for a part-dollar price. */
const PACK_PRICES = PACKS.map((pack) => `US$${pack.price_cents / 100} for ${pack.credits}`).join(", ");

/** Correction 7's table, header row first, as TAG/scope:text. */
const TABLE: string[][] = [
  ["TH/col:Tier", "TH/col:Price", "TH/col:What it covers"],
  ["TH/row:Calculators", "TD/:Free", "TD/:IEEE 485 sizing, hydrogen venting, DC system configuration, on screen"],
  [
    "TH/row:Draft report",
    `TD/:${credits(CREDIT_COSTS.draft_pdf)}`,
    `TD/:The complete report, overprinted "${OVERPRINT}" and footed as an evaluation copy, for checking the numbers before you commit`,
  ],
  [
    "TH/row:Submission report",
    `TD/:${credits(CREDIT_COSTS.submission_pdf)}`,
    "TD/:The same content without the draft overprint or the evaluation-copy footer, for client submittals, tenders and compliance packages. IEEE 485 or EN 50272-2",
  ],
  [
    "TH/row:Credits",
    `TD/:${PACK_PRICES}`,
    `TD/:${withCents(Math.max(...PER_REPORT))} down to ${withCents(Math.min(...PER_REPORT))} per submission report`,
  ],
  [
    "TH/row:Document sets and packages",
    `TD/:${credits(CREDIT_COSTS.document_set)} each`,
    "TD/:A collated document-set download, a design-package upgrade, or an assembled project package",
  ],
  [
    "TH/row:Expert request",
    `TD/:${credits(CREDIT_COSTS.expert_request)}`,
    "TD/:An engineer reviews your design and replies in a thread on the project",
  ],
  [
    "TH/row:Vendors and manufacturers",
    "TD/:Free during beta",
    `TD/:Listing, RFQ responses, catalogue presence. Manufacturers approved by ${formatDay(SEEDING.endsOn)} (UTC), while fewer than ${SEEDING.maxActivePublishers} publishers are active, start with ${credits(SEEDING.inWindowStarterGrant)}; otherwise approved manufacturers start with ${CREDIT_COSTS.vendor_lead_starter_grant}. Unlocking a lead's contact details costs ${CREDIT_COSTS.vendor_lead_unlock}`,
  ],
  [
    "TH/row:Self-host the open core",
    "TD/:Free",
    "TD/:The AGPL core on your own server, for any use the licence allows. You publish the changes you serve to others. The code is at github.com/ebatt-ai/ebatt-core",
  ],
  [
    "TH/row:Hosted white-label",
    "TD/:By quote",
    "TD/:Your brand, your catalogue, we host and operate it. One flat annual fee for each branded site",
  ],
  ["TH/row:Self-host commercial licence", "TD/:US$33,000/yr for each instance", "TD/:One instance you host, closed modifications, ee/ layer, support"],
  ["TH/row:OEM or field-of-use", "TD/:By quote", "TD/:Embedding, exclusivity in a defined field, custom development"],
];

const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["refund wording", /refund|never kept|reversed/i],
  ["Report ID", /report id/i],
  ["a PRODUCT_PRICING figure (US$19, US$29)", /US\$(?:19|29)(?![\d.,])/],
];
const PROFESSIONAL = /\bprofessional\b/i;

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const SVG = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const MAIN = /<main\b[^>]*>([\s\S]*?)<\/main>/gi;
const TABLE_EL = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
const ROW = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
const CELL = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const PARA = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const H1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi;
const H2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi;
const OL = /<ol\b[^>]*>([\s\S]*?)<\/ol>/gi;
const LI = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
const TITLE_EL = /<title\b[^>]*>([\s\S]*?)<\/title>/gi;
const META = /<meta\b[^>]*>/gi;
const LINK_EL = /<link\b[^>]*>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const LEGS: Array<[string, string]> = [
  ["RA-576a", "GET /pricing → 200 on both variants, <html data-ui> follows the ui cookie, one <main> holds the only <h1>"],
  ["RA-576b", "the one table in <main> is correction 7's, <th scope> on heading cells, credit figures equal to the constants"],
  ["RA-576c", "the <p> elements in <main> are the three lines and the link line; the links are the /vendors row link and /commercial-licence (presence only); the Three promises section lists the owner's three promises after the table and before the lines"],
  ["RA-576d", "the served <title>, meta description and canonical URL are the page's"],
  ["RA-576e", "no refund wording, no Report ID, no PRODUCT_PRICING figure, 'professional' only in the quoted overprint"],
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
async function leg(id: string, fn: () => Outcome): Promise<void> {
  try {
    const [ok, detail] = fn();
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
      { retries: 0, label: `ebatt-576 ${label}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] ${label} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}

/** Element text: comments and tags removed (tags replaced by `sep`), entities decoded, whitespace collapsed. */
const textOf = (html: string, sep = ""): string =>
  decode(html.replace(COMMENT, "").replace(TAG, sep)).replace(/\s+/g, " ").trim();
const all = (re: RegExp, s: string): RegExpMatchArray[] => Array.from(s.matchAll(re));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? decode(m[1]) : null;
}

async function serve(variant: Variant): Promise<Served> {
  const page = await get(PATH, variant === "legacy" ? `${UI_COOKIE}=legacy` : null);
  const doc = page?.status === HTTP_OK ? page.html.replace(SCRIPT, "") : "";
  const mains = all(MAIN, doc);
  return { variant, page, doc, main: mains.length === 1 ? mains[0][1] : null };
}

/** Applies `fn` to each variant; the leg passes only if both pass. */
function perVariant(served: Served[], fn: (s: Served, main: string) => Outcome): Outcome {
  const seen = served.map((s): Outcome => {
    if (s.main === null) return [false, `${s.variant}: ${s.page ? `status ${s.page.status}` : "no response"}, no single <main>`];
    const [ok, detail] = fn(s, s.main);
    return [ok, `${s.variant}: ${detail}`];
  });
  return [seen.every(([ok]) => ok), seen.map(([, detail]) => detail).join("; ")];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-576 /pricing probe → ${BASE_URL}`);
  const served = [await serve("cosmic"), await serve("legacy")];

  await leg("RA-576a", () =>
    perVariant(served, (s, main) => {
      const ui = HTML_UI.exec(s.page?.html ?? "")?.[1] ?? null;
      const h1s = all(H1, s.doc).map((m) => textOf(m[1]));
      const inMain = all(H1, main).map((m) => textOf(m[1]));
      return [ui === s.variant && same(h1s, [TITLE]) && same(inMain, [TITLE]), `data-ui=${JSON.stringify(ui)}, <h1> ${JSON.stringify(h1s)}, in <main> ×${inMain.length}`];
    }),
  );

  await leg("RA-576b", () =>
    perVariant(served, (_s, main) => {
      const tables = all(TABLE_EL, main);
      if (tables.length !== 1) return [false, `${tables.length} tables in <main>`];
      const rows = all(ROW, tables[0][1]).map((r) =>
        all(CELL, r[1]).map((c) => `${c[1].toUpperCase()}/${attr(c[2], "scope") ?? ""}:${textOf(c[3])}`),
      );
      if (same(rows, TABLE)) return [true, `${rows.length} rows; credits row ${JSON.stringify(rows[4])}`];
      const i = Array.from({ length: Math.max(rows.length, TABLE.length) }, (_, k) => k).find((k) => !same(rows[k], TABLE[k])) ?? 0;
      return [false, `row ${i}: served ${JSON.stringify(rows[i] ?? null)}, expected ${JSON.stringify(TABLE[i] ?? null)}`];
    }),
  );

  await leg("RA-576c", () =>
    perVariant(served, (_s, main) => {
      const paras = all(PARA, main).map((m) => textOf(m[1]));
      const links = all(ANCHOR, main).map((m) => [attr(m[1], "href"), textOf(m[2])]);
      const h2s = all(H2, main).map((m) => textOf(m[1]));
      const lists = all(OL, main);
      const promises = lists.length === 1 ? all(LI, lists[0][1]).map((m) => textOf(m[1])) : [];
      const tableEnd = main.search(/<\/table>/i);
      const listStart = main.search(/<ol\b/i);
      const firstPara = main.search(/<p\b/i);
      const ordered = tableEnd >= 0 && listStart > tableEnd && firstPara > listStart;
      const ok =
        same(paras, PARAGRAPHS) &&
        same(links, LINKS) &&
        same(h2s, ["Three promises"]) &&
        same(promises, PROMISES) &&
        ordered;
      return [
        ok,
        `<p> ×${paras.length}, links ${JSON.stringify(links)} (presence only, not fetched), <h2> ${JSON.stringify(h2s)}, promises ×${promises.length}, ordered ${ordered}`,
      ];
    }),
  );

  await leg("RA-576d", () =>
    perVariant(served, (s) => {
      const titles = all(TITLE_EL, s.doc.replace(SVG, "")).map((m) => textOf(m[1]));
      const descriptions = all(META, s.doc).filter((m) => attr(m[0], "name") === "description").map((m) => attr(m[0], "content"));
      const canonicals = all(LINK_EL, s.doc).filter((m) => attr(m[0], "rel") === "canonical").map((m) => attr(m[0], "href"));
      const ok = same(titles, [TITLE]) && same(descriptions, [DESCRIPTION]) && same(canonicals, [CANONICAL]);
      return [ok, `<title> ${JSON.stringify(titles)}, description ×${descriptions.length}, canonical ${JSON.stringify(canonicals)}`];
    }),
  );

  await leg("RA-576e", () =>
    perVariant(served, (_s, main) => {
      const text = textOf(main, " ");
      const hits = BANNED.filter(([, re]) => re.test(text)).map(([name]) => name);
      const parts = text.split(OVERPRINT);
      if (parts.length !== 2) hits.push(`the quoted overprint ×${parts.length - 1}`);
      if (PROFESSIONAL.test(parts.join(" "))) hits.push("'professional' outside the quoted overprint");
      return [hits.length === 0, hits.length ? `found: ${hits.join(", ")}` : "none found"];
    }),
  );

  const total = passed + failures.length;
  console.log(`RA-576: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-576 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
