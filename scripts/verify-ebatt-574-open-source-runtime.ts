/**
 * EBATT-574 §8.A Runtime Acceptance — /open-source serves its ruled copy on a REAL Workers
 * preview, under both UI variants. The copy is scripts/lib/open-source-page-copy.ts, shared with
 * the page's unit test and never imported by the page (rewritten for issue #3381).
 *
 * WHY. src/__tests__/app/open-source-page.test.tsx renders the page in jsdom. Only a preview shows
 * that the route is in the Worker build, that the copy reaches the served HTML as server-rendered
 * text, that it sits inside the root layout's one <main>, and that the title and description a
 * crawler reads are the ruled ones.
 *
 * Legs (browser-free; two anonymous GET /open-source and one per picture; creates nothing; needs no session; never
 * self-skips):
 *   RA-574a  no cookie → 200, <html data-ui="cosmic">; ui=legacy → 200, <html data-ui="legacy">.
 *            Each has one <main>, and the page's only <h1>, inside it, reads "Open source".
 *   RA-574b  the headings, the <p> and the <li> elements inside <main>, as text, are the ruled copy,
 *            in order.
 *   RA-574c  the one table inside <main> is the ruled table, <th scope> on every heading cell.
 *   RA-574d  the only <title> outside SVG is "Open source"; the meta description and the canonical
 *            URL are the page's.
 *   RA-574e  the text inside <main> has no announcement of an opening, no U+00AE, and none of seamless /
 *            unified / end-to-end.
 *   RA-574f  the links inside <main>, with their labels, are exactly the ruled list, in order.
 *            PRESENCE ONLY: the probe never fetches them and never reports them reachable.
 *   RA-574g  the <img> elements inside <main> are the ruled diagrams and screenshots with their
 *            descriptions, and each file, with the two narrow drawings, is served as an image.
 *
 * Every <script> is removed before parsing, so the RSC flight payload, which repeats the copy in
 * chunks split at arbitrary points (verify-ebatt-567 FLIGHT_SEAM), is never read. What is left is
 * the server-rendered DOM. The superlative pattern is not copied here: the guard
 * (src/__tests__/guards/no-superlative-claims.test.ts) walks this page's source and RA-574b pins
 * every served paragraph, so a third copy would only drift when P08 widens the other two.
 *
 * Legs print `PASS  RA-574<x>` / `FAIL  RA-574<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * them; no floor edit). Every GET is one probeFetch with retries: 0.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-574-open-source-runtime
 */
import {
  CANONICAL, CAPTION, CAPTIONS, DESCRIPTION, HEADINGS, IMAGES, LINKS, LIST_ITEMS, NARROW_IMAGES, PARAGRAPHS, TABLE, TITLE,
} from "./lib/open-source-page-copy";
import { probeFetch } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
type Element = { attrs: string; inner: string };
/** One variant's response: the document with scripts removed, and its single <main> (or null). */
type Served = { variant: Variant; page: Page | null; doc: string; main: string | null };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PATH = "/open-source";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

const H1 = "Open source";
const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["announces an opening", /opens in December|not public yet|will publish/i],
  ["U+00AE", /®/],
  ["seamless / unified / end-to-end", /\b(?:seamless|unified|end-to-end)\b/i],
];

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const SVG = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const HEADING = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
const CELL = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const LEGS: Array<[string, string]> = [
  ["RA-574a", "GET /open-source → 200 on both variants, one <main>, its one <h1> inside it"],
  ["RA-574b", "the <p> elements inside <main> and the headings and list items, are the ruled copy, in order"],
  ["RA-574c", "the table inside <main> is the ruled table, <th scope> on every heading cell"],
  ["RA-574d", "<title>, meta description and canonical URL are the page's"],
  ["RA-574e", "inside <main>: no announcement of an opening, no U+00AE, no seamless / unified / end-to-end"],
  ["RA-574f", "the links inside <main> are exactly the ruled list, in order (presence only)"],
  ["RA-574g", "the pictures inside <main> are the ruled ones, described, and every file is served as an image"],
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
      { retries: 0, label: `ebatt-574 ${label}` },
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
  console.log(`[§8.A] EBATT-574 /open-source probe → ${BASE_URL}`);
  const fetched: Array<[Variant, Page | null]> = [
    ["cosmic", await get(PATH, null)],
    ["legacy", await get(PATH, `${UI_COOKIE}=legacy`)],
  ];
  const served: Served[] = fetched.map(([variant, page]) => {
    const doc = ok200(page) ? page.html.replace(SCRIPT, "") : "";
    const mains = elements(doc, "main");
    return { variant, page, doc, main: mains.length === 1 ? mains[0].inner : null };
  });

  await leg("RA-574a", async () =>
    eachVariant(served, ({ variant, doc }, main) => {
      const ui = HTML_UI.exec(doc)?.[1] ?? null;
      const all = elements(doc, "h1").map((h) => textOf(h.inner));
      const inMain = elements(main, "h1").map((h) => textOf(h.inner));
      const ok = ui === variant && all.length === 1 && same(inMain, [H1]);
      return [ok, `${variant}: 200, data-ui=${JSON.stringify(ui)}, <main> ×1, <h1> ${JSON.stringify(all)}`];
    }),
  );

  await leg("RA-574b", async () =>
    eachVariant(served, ({ variant }, main) => {
      const lists: Array<[string, string[], readonly string[]]> = [
        ["heading", Array.from(main.matchAll(HEADING), (m) => `H${m[1]}:${textOf(m[2])}`), HEADINGS],
        ["<p>", elements(main, "p").map((p) => textOf(p.inner)), PARAGRAPHS],
        ["<li>", elements(main, "li").map((li) => textOf(li.inner)), LIST_ITEMS],
        ["<figcaption>", elements(main, "figcaption").map((c) => textOf(c.inner)), CAPTIONS],
      ];
      for (const [name, got, want] of lists) {
        const at = firstDiff(got, [...want]);
        if (at >= 0) return [false, `${variant}: ${name} #${at} is ${JSON.stringify(got[at] ?? null)}, want ${JSON.stringify(want[at] ?? null)}`];
      }
      return [true, `${variant}: ${lists.map(([name, got]) => `${got.length} ${name}`).join(", ")} match`];
    }),
  );

  await leg("RA-574c", async () =>
    eachVariant(served, ({ variant }, main) => {
      const tables = elements(main, "table");
      if (tables.length !== 1) return [false, `${variant}: ${tables.length} <table> inside <main>`];
      const rows = elements(tables[0].inner, "tr").map((tr) =>
        Array.from(tr.inner.matchAll(CELL), (m) => `${m[1].toUpperCase()}/${attr(m[2], "scope") ?? ""}:${textOf(m[3])}`),
      );
      const caption = elements(tables[0].inner, "caption").map((c) => textOf(c.inner));
      const at = firstDiff(rows, [...TABLE]);
      const ok = at < 0 && same(caption, [CAPTION]);
      return [ok, ok ? `${variant}: ${rows.length} rows match` : `${variant}: caption ${JSON.stringify(caption)}, row #${at} ${JSON.stringify(rows[at] ?? null)}`];
    }),
  );

  await leg("RA-574d", async () =>
    eachVariant(served, ({ variant, doc }) => {
      const titles = elements(doc.replace(SVG, ""), "title").map((t) => textOf(t.inner));
      const descriptions = (doc.match(/<meta\b[^>]*\bname="description"[^>]*>/gi) ?? []).map((m) => decode(attr(m, "content") ?? ""));
      const canonicals = (doc.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []).map((m) => attr(m, "href"));
      const ok = same(titles, [TITLE]) && same(descriptions, [DESCRIPTION]) && same(canonicals, [CANONICAL]);
      return [ok, `${variant}: <title> ${JSON.stringify(titles)}, description ×${descriptions.length}${ok ? " matches" : ` ${JSON.stringify(descriptions)}`}, canonical ${JSON.stringify(canonicals)}`];
    }),
  );

  await leg("RA-574e", async () =>
    eachVariant(served, ({ variant }, main) => {
      const text = textOf(main.replace(TAG, " "));
      const hits = BANNED.filter(([, re]) => re.test(text)).map(([name]) => name);
      return [hits.length === 0, `${variant}: ${hits.length ? `found ${hits.join(", ")}` : `none of ${BANNED.length} found`}`];
    }),
  );

  await leg("RA-574f", async () =>
    eachVariant(served, ({ variant }, main) => {
      const links = elements(main, "a").map((a) => [attr(a.attrs, "href"), textOf(a.inner)]);
      return [same(links, LINKS), `${variant}: ${JSON.stringify(links)} (presence only; targets not fetched)`];
    }),
  );

  await leg("RA-574g", async () => {
    const onPage = eachVariant(served, ({ variant }, main) => {
      const got = (main.match(/<img\b[^>]*>/gi) ?? []).map((m) => [attr(m, "src"), decode(attr(m, "alt") ?? "")]);
      return [same(got, IMAGES), `${variant}: ${got.length} pictures`];
    });
    const broken: string[] = [];
    for (const src of [...IMAGES.map(([path]) => path), ...NARROW_IMAGES]) {
      const res = await probeFetch(`${BASE_URL}${src}`, { redirect: "manual" }, { retries: 0, label: `ebatt-574 GET ${src}` });
      const type = res.headers.get("content-type") ?? "";
      if (res.status !== HTTP_OK || !type.startsWith("image/")) broken.push(`${src} ${res.status} ${type}`);
    }
    return [onPage[0] && broken.length === 0, `${onPage[1]}; ${broken.length ? `not served: ${broken.join(", ")}` : "every file served"}`];
  });

  const total = passed + failures.length;
  console.log(`RA-574: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-574 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
