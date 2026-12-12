/**
 * EBATT-577 §8.A Runtime Acceptance — /about serves plan appendix §8, as corrected by
 * APPENDIX-CORRECTIONS-2026-10-03.md §8a and §8b, on a REAL Workers preview, under both UI variants.
 *
 * WHY. src/__tests__/app/about-page.test.tsx renders the page in jsdom. Only a preview shows that
 * the route is in the Worker build, that the copy reaches the served HTML as server-rendered text,
 * that it sits inside the root layout's one <main>, and that the title and description a crawler
 * reads are the appendix's.
 *
 * Legs (browser-free; two anonymous GET /about; creates nothing; needs no session; sends no mail;
 * never self-skips):
 *   RA-577a  no cookie → 200, <html data-ui="cosmic">; ui=legacy → 200, <html data-ui="legacy">.
 *            Each has one <main> and one <h1>; the headings inside <main> are h1 "About", h2 "Contact".
 *   RA-577b  the <p> elements inside <main>, as text, are the five strings in order: the narrative,
 *            the D4 sentence and the two contact lines.
 *   RA-577c  the links inside <main> are exactly mailto:licensing@ebatt.ai and mailto:info@ebatt.ai,
 *            each labelled with its address, and the one <strong> is "eBatt Limited".
 *            PRESENCE ONLY: a probe cannot show that a mailbox is read.
 *   RA-577d  the only <title> outside SVG is "About"; the meta description and the canonical URL
 *            are the page's.
 *   RA-577e  the text inside <main> has no security address, no superseded §8b wording, no "is open
 *            source", no U+00AE, and none of seamless / unified / end-to-end.
 *
 * Every <script> is removed before parsing, so the RSC flight payload, which repeats the copy in
 * chunks split at arbitrary points (verify-ebatt-567 FLIGHT_SEAM), is never read. What is left is
 * the server-rendered DOM. HTML comments are dropped before text is compared, because React puts
 * <!-- --> between adjacent text nodes. The superlative pattern is not copied here: the guard
 * (src/__tests__/guards/no-superlative-claims.test.ts) walks this page's source and RA-577b pins
 * every served paragraph.
 *
 * Legs print `PASS  RA-577<x>` / `FAIL  RA-577<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * them; no floor edit). Every GET is one probeFetch with retries: 0.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-577-about-runtime
 */
import { probeFetch } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
type Element = { attrs: string; inner: string };
/** One variant's response: the document with scripts removed, and its single <main> (or null). */
type Served = { variant: Variant; page: Page | null; doc: string; main: string | null };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PATH = "/about";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

// Plan appendix §8 with corrections §8a and §8b, and the decision-D4 sentence. Same strings as the
// page's unit test, by hand.
const OUTLINE = ["H1:About", "H2:Contact"];
const TITLE = "About";
const DESCRIPTION = "Who builds eBatt, where, and under what company.";
const CANONICAL = "https://ebatt.ai/about";
const PARAGRAPHS = [
  "eBatt is built by Vanya Smythe, an electrical design and project engineer with more than thirty years in DC power systems, four of them as ABB's sole global specialist in standby DC and AC UPS. It exists because of work he did by hand for three decades: IEEE 485 duty cycles, ventilation to EN 50272-2, and finding a battery in a catalogue nobody can search. A computer should have been doing that, in a way an engineer can audit.",
  "The company behind it is eBatt Limited, a New Zealand company, number 9471791. It owns the platform and the brand, and it is the contracting party on every licence. It is one person, and says so. The open licence, the adjudication record and the roadmap are all built so that nothing here depends on that staying true.",
  "Inside a project, IEEE 485 sizing, hydrogen venting and the DC system configurator open with the project's values, and a document uploaded in the Assistant is filed to the project.",
  "Licensing — licensing@ebatt.ai",
  "Everything else — info@ebatt.ai",
];
const LINKS = [
  ["mailto:licensing@ebatt.ai", "licensing@ebatt.ai"],
  ["mailto:info@ebatt.ai", "info@ebatt.ai"],
];
const STRONG = ["eBatt Limited"];
const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["security address (corrections §8a)", /security@/i],
  ["superseded §8b wording", /\bThe move to an open licence\b|published adjudication record/],
  ["is open source", /\bis open[- ]source\b/i],
  ["U+00AE", /®/],
  ["seamless / unified / end-to-end", /\b(?:seamless|unified|end-to-end)\b/i],
];

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const SVG = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const HEADING = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const LEGS: Array<[string, string]> = [
  ["RA-577a", "GET /about → 200 on both variants, one <main>, outline h1 About / h2 Contact inside it"],
  ["RA-577b", "the <p> elements inside <main> are the five strings, in order"],
  ["RA-577c", "the contact links and the <strong> inside <main> are exactly the page's (presence only)"],
  ["RA-577d", "<title>, meta description and canonical URL are the page's"],
  ["RA-577e", "inside <main>: no security address, no superseded §8b wording, no banned words"],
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
      { retries: 0, label: `ebatt-577 ${label}` },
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

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-577 /about probe → ${BASE_URL}`);
  const fetched: Array<[Variant, Page | null]> = [
    ["cosmic", await get(PATH, null)],
    ["legacy", await get(PATH, `${UI_COOKIE}=legacy`)],
  ];
  const served: Served[] = fetched.map(([variant, page]) => {
    const doc = ok200(page) ? page.html.replace(SCRIPT, "") : "";
    const mains = elements(doc, "main");
    return { variant, page, doc, main: mains.length === 1 ? mains[0].inner : null };
  });

  await leg("RA-577a", async () =>
    eachVariant(served, ({ variant, doc }, main) => {
      const ui = HTML_UI.exec(doc)?.[1] ?? null;
      const h1s = elements(doc, "h1").length;
      const outline = Array.from(main.matchAll(HEADING), (m) => `${m[1].toUpperCase()}:${textOf(m[2])}`);
      const ok = ui === variant && h1s === 1 && same(outline, OUTLINE);
      return [ok, `${variant}: 200, data-ui=${JSON.stringify(ui)}, <main> ×1, <h1> ×${h1s}, outline ${JSON.stringify(outline)}`];
    }),
  );

  await leg("RA-577b", async () =>
    eachVariant(served, ({ variant }, main) => {
      const got = elements(main, "p").map((p) => textOf(p.inner));
      const at = firstDiff(got, PARAGRAPHS);
      return at < 0
        ? [true, `${variant}: ${got.length} paragraphs match`]
        : [false, `${variant}: <p> #${at} is ${JSON.stringify(got[at] ?? null)}, want ${JSON.stringify(PARAGRAPHS[at] ?? null)}`];
    }),
  );

  await leg("RA-577c", async () =>
    eachVariant(served, ({ variant }, main) => {
      const links = elements(main, "a").map((a) => [attr(a.attrs, "href"), textOf(a.inner)]);
      const strong = elements(main, "strong").map((s) => textOf(s.inner));
      const ok = same(links, LINKS) && same(strong, STRONG);
      return [ok, `${variant}: links ${JSON.stringify(links)}, <strong> ${JSON.stringify(strong)} (presence only; no mail sent)`];
    }),
  );

  await leg("RA-577d", async () =>
    eachVariant(served, ({ variant, doc }) => {
      const titles = elements(doc.replace(SVG, ""), "title").map((t) => textOf(t.inner));
      const descriptions = (doc.match(/<meta\b[^>]*\bname="description"[^>]*>/gi) ?? []).map((m) => decode(attr(m, "content") ?? ""));
      const canonicals = (doc.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []).map((m) => attr(m, "href"));
      const ok = same(titles, [TITLE]) && same(descriptions, [DESCRIPTION]) && same(canonicals, [CANONICAL]);
      return [ok, `${variant}: <title> ${JSON.stringify(titles)}, description ×${descriptions.length}${ok ? " matches" : ` ${JSON.stringify(descriptions)}`}, canonical ${JSON.stringify(canonicals)}`];
    }),
  );

  await leg("RA-577e", async () =>
    eachVariant(served, ({ variant }, main) => {
      const text = textOf(main.replace(TAG, " "));
      const hits = BANNED.filter(([, re]) => re.test(text)).map(([name]) => name);
      return [hits.length === 0, `${variant}: ${hits.length ? `found ${hits.join(", ")}` : `none of ${BANNED.length} found`}`];
    }),
  );

  const total = passed + failures.length;
  console.log(`RA-577: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-577 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
