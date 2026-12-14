/**
 * EBATT-572 §8.A Runtime Acceptance — the 'first web-based' hydrogen claim is gone from both home
 * pages, the corrected hydrogen sentence is served in its place, and the claim the owner retained is
 * still served, on a REAL Workers preview.
 * Extended by EBATT-583 (programme item P08) with RA-567f and two pattern alternatives.
 *
 * NAME. Programme eboss-site-2026-10 fixes this path, its leg file
 * .github/ra-legs/1510-ebatt-567-claims-retired-runtime.sh and the leg ids RA-567a–e (plan revision 6
 * D13, carried by revision 7), and item P08 extends all three by name. "567" is a file-name slug, not
 * this spec's number.
 *
 * WHY. The guard (src/__tests__/guards/no-superlative-claims.test.ts) reads source lines. A visitor
 * gets something else: JSX joins wrapped lines with a space and serves &nbsp; as U+00A0, React writes
 * ' as &#x27;, and the RSC payload repeats every server-rendered string with a raw apostrophe. Only a
 * real response shows it.
 *
 * Legs (browser-free; two anonymous GET /; creates nothing; never self-skips):
 *   RA-567a  no cookie → 200; the <h1> whose class has font-display still carries the retained headline.
 *   RA-567b  ui=legacy → 200; the <h1> holding class="text-gradient" still carries it.
 *   RA-567c  both bodies contain the whole new hydrogen sentence as served (U+00A0, joined lines).
 *   RA-567d  both bodies' SoftwareApplication JSON-LD description, after JSON.parse, is the retained string.
 *   RA-567e  with RSC flight chunks re-joined and the retained strings removed in every escaped form,
 *            neither body matches SUPERLATIVE_CLAIM.
 *   RA-567f  ui=legacy body: the Globe card serves its new <h3> and <p>, the retired <h3> is gone, the
 *            stats tile is still served, and the RA-567e-excluded body matches no SUPERLATIVE_CLAIM.
 */
import { probeFetch } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Page = { status: number; html: string };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

/**
 * The guard's pattern, verbatim. A copy by necessity (EBATT-567 D5): a test file cannot be imported,
 * and a shared module under src/ would be a second path the guard must exclude. Change both or neither.
 */
const SUPERLATIVE_CLAIM = /world.{0,8}s first|first web-based|no competitor|only platform|industry[- ]?first|no other platform|built the category/i;

/** First line of the retained <h1>, with the pattern's apostrophe tolerance, never a literal. */
const RETAINED_H1 = /The world.{0,8}s first AI-powered/;
const RETAINED_H1_LINE_2 = "battery quote engine";
/**
 * The corrected hydrogen sentence (plan revision 7), as served. The source wraps it over two lines with
 * two &nbsp;: JSX joins the lines with one space, and each &nbsp; reaches the HTML as U+00A0, which
 * React does not escape. Asserted whole, never as a fragment.
 */
const H2_SENTENCE = "Hydrogen venting calculated to EN\u00a050272-2 and IEC\u00a062485-2.";
/** The same sentence in other spellings. Never accepted; named on failure so the FAIL says why. */
const H2_OTHER_SPELLINGS: ReadonlyArray<[string, string]> = [
  ["ASCII spaces", H2_SENTENCE.split("\u00a0").join(" ")],
  ["&nbsp;", H2_SENTENCE.split("\u00a0").join("&nbsp;")],
  ["&#160;", H2_SENTENCE.split("\u00a0").join("&#160;")],
  ["&#xa0;", H2_SENTENCE.split("\u00a0").join("&#xa0;")],
];
/** homepageJsonLd.description (src/app/LegacyHomePage.tsx), as JSON.parse returns it. */
const RETAINED_DESCRIPTION =
  "The world's first AI-powered battery quote engine. Size, select, and procure industrial battery systems with IEEE 485 and EN 50272-2 compliance.";
/**
 * The Legacy "Why Choose" Globe card after EBATT-583 (item P08), as served inside its own element. The
 * body wraps over two source lines; JSX joins them with one space. Both strings also recur in the RSC
 * payload, so they are asserted inside their element, never by count.
 */
const CARD_H3 = "End-to-End";
const CARD_BODY =
  "IEEE 485 sizing, battery selection, 3D room layout and quoting in one workflow, with a published adjudication trail.";
/** The heading P08 retired. No pattern alternative can cover it: a "first" ban would contradict the retained claim. */
const RETIRED_CARD_H3 = "First to Market";
/** The stats tile the owner retained: "First" over "AI Battery Quote Engine" (src/app/LegacyHomePage.tsx). */
const STATS_TILE = />\s*First\s*<\/div>\s*<div\b[^>]*>\s*AI Battery Quote Engine\s*<\/div>/;

/**
 * The guard's three SERVED allowlist sites, as the text they serve (the hero-test entry is never
 * served). Both <h1> sites serve the same words, so they share an entry. The description goes first,
 * because the <h1> words are its prefix. Removed by string, never by count.
 */
const SERVED_EXCLUSIONS: ReadonlyArray<{ sites: string; text: string }> = [
  { sites: "LegacyHomePage.tsx description (JSON-LD, both pages)", text: RETAINED_DESCRIPTION },
  { sites: "CosmicHomePage.tsx <h1> + LegacyHomePage.tsx <h1>", text: "The world's first AI-powered" },
];
/** Spellings of U+0027 only. Raw (JSON-LD, RSC payload) and React's &#x27; (<h1>) are the expected two. */
const APOSTROPHE_FORMS = ["'", "&#x27;", "&#39;", "&apos;", "\\u0027"];

const LEGS: Array<[string, string]> = [
  ["RA-567a", "GET / (no cookie) → 200, the font-display <h1> still carries the retained headline"],
  ["RA-567b", "GET / (ui=legacy) → 200, the text-gradient <h1> still carries the retained headline"],
  ["RA-567c", "both bodies contain the whole hydrogen sentence as served (U+00A0 at both &nbsp;, lines joined)"],
  ["RA-567d", "both bodies' SoftwareApplication JSON-LD description is the retained string"],
  ["RA-567e", "neither body matches SUPERLATIVE_CLAIM once the retained strings are removed"],
  ["RA-567f", "GET / (ui=legacy): Globe card serves its new h3 and body, retired h3 gone, stats tile kept, no widened-pattern match"],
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

/** GET / once, never following a redirect; a transport failure is null and fails every leg that needs the page. */
async function fetchHome(cookie: string | null): Promise<Page | null> {
  try {
    const res = await probeFetch(
      `${BASE_URL}/`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-567 GET / ${cookie ?? "(no cookie)"}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] GET / ${cookie ?? "(no cookie)"} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");

/** The first <h1> whose text (tags stripped) carries the retained headline; null when none does. */
function retainedHeadline(html: string): { attrs: string; inner: string } | null {
  const h1 = /<h1\b([^>]*)>([\s\S]*?)<\/h1>/g;
  for (let m = h1.exec(html); m; m = h1.exec(html)) {
    const text = m[2].replace(/<[^>]+>/g, " ");
    if (RETAINED_H1.test(text) && text.includes(RETAINED_H1_LINE_2)) return { attrs: m[1], inner: m[2] };
  }
  return null;
}

/** JSON.parse, or null when the text is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The block's own node, or each node of its `@graph` (EBATT-999 moved the pages onto a graph). */
function graphNodes(data: unknown): Array<Record<string, unknown>> {
  const root = data as Record<string, unknown> | null;
  const graph = root?.["@graph"];
  return Array.isArray(graph) ? (graph as Array<Record<string, unknown>>) : root ? [root] : [];
}

/** `description` of the first SoftwareApplication node, top-level or in `@graph`; null when absent or unparsable. */
function ldDescription(html: string): string | null {
  const ld = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  for (let m = ld.exec(html); m; m = ld.exec(html)) {
    for (const node of graphNodes(parseJson(m[1]))) {
      if (node["@type"] === "SoftwareApplication" && typeof node.description === "string") return node.description;
    }
  }
  return null;
}

/** Whether `html` serves the hydrogen sentence, and if not, which other spelling (if any) it carries. */
function hydrogenSentence(html: string): Outcome {
  if (html.includes(H2_SENTENCE)) return [true, "present"];
  const other = H2_OTHER_SPELLINGS.find(([, spelling]) => html.includes(spelling));
  return [false, other ? `absent as served; found with ${other[0]} instead` : "absent in every spelling"];
}

/**
 * The boundary between two RSC flight chunks: one `self.__next_f.push([1,"…"])` script closes and the
 * next opens. Next.js splits the payload at arbitrary points, so a retained string can straddle it
 * (the legacy JSON-LD description arrives as `…\"description\":\"Th` + `e world's first…`). Each chunk
 * is its own JSON string, so deleting the seam re-joins the text without splitting an escape.
 */
const FLIGHT_SEAM = /"\]\)<\/script><script\b[^>]*>self\.__next_f\.push\(\[1,"/g;

/** `html` with flight seams re-joined, then every served exclusion removed in every apostrophe form; prints each occurrence removed. */
function withoutRetained(label: string, html: string): string {
  const seams = html.match(FLIGHT_SEAM)?.length ?? 0;
  console.log(`[§8.A] ${label}: re-joined ${seams} RSC flight chunk seam(s) before exclusion`);
  let out = html.replace(FLIGHT_SEAM, "");
  for (const { sites, text } of SERVED_EXCLUSIONS) {
    for (const apos of APOSTROPHE_FORMS) {
      const form = text.split("'").join(apos);
      const parts = out.split(form);
      parts.slice(0, -1).forEach((before, i) => {
        console.log(`[§8.A] ${label}: excluded #${i + 1} ${sites} as ${JSON.stringify(form.slice(0, 36))}…, after ${JSON.stringify(before.slice(-40))}`);
      });
      out = parts.join("");
    }
  }
  return out;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-572 claims probe → ${BASE_URL}`);
  const cosmic = await fetchHome(null);
  const legacy = await fetchHome(`${UI_COOKIE}=legacy`);
  const pages: Array<[string, Page | null]> = [["cosmic", cosmic], ["legacy", legacy]];

  await leg("RA-567a", async () => {
    const h = ok200(cosmic) ? retainedHeadline(cosmic.html) : null;
    return [h !== null && /\bfont-display\b/.test(h.attrs), `${statusOf(cosmic)}, h1 attrs ${JSON.stringify(h?.attrs ?? null)}`];
  });
  await leg("RA-567b", async () => {
    const h = ok200(legacy) ? retainedHeadline(legacy.html) : null;
    return [h !== null && h.inner.includes('class="text-gradient"'), `${statusOf(legacy)}, h1 ${h ? JSON.stringify(h.inner.slice(0, 60)) : "not found"}`];
  });
  await leg("RA-567c", async () => {
    const seen = pages.map(([name, p]): [string, boolean, string] => {
      if (!ok200(p)) return [name, false, statusOf(p)];
      const [ok, detail] = hydrogenSentence(p.html);
      return [name, ok, detail];
    });
    return [seen.every(([, ok]) => ok), seen.map(([name, , detail]) => `${name}: ${detail}`).join("; ")];
  });
  await leg("RA-567d", async () => {
    const got = pages.map(([name, p]) => [name, ok200(p) ? ldDescription(p.html) : null] as const);
    return [
      got.every(([, d]) => d === RETAINED_DESCRIPTION),
      got.map(([name, d]) => `${name}: ${d === RETAINED_DESCRIPTION ? "equal" : JSON.stringify(d)}`).join("; "),
    ];
  });
  await leg("RA-567e", async () => {
    const bad = pages.flatMap(([name, p]): string[] => {
      if (!ok200(p)) return [`${name}: ${statusOf(p)}`];
      const rest = withoutRetained(name, p.html);
      const m = SUPERLATIVE_CLAIM.exec(rest);
      return m ? [`${name}: matched ${JSON.stringify(rest.slice(Math.max(0, m.index - 40), m.index + 40))}`] : [];
    });
    return [bad.length === 0, bad.length ? bad.join("; ") : "cosmic and legacy clean after exclusions"];
  });
  await leg("RA-567f", async () => {
    if (!ok200(legacy)) return [false, statusOf(legacy)];
    const rest = withoutRetained("legacy (RA-567f)", legacy.html);
    const m = SUPERLATIVE_CLAIM.exec(rest);
    const facts: Array<[string, boolean]> = [
      [`<h3>${CARD_H3}</h3>`, legacy.html.includes(`>${CARD_H3}</h3>`)],
      ["new card body in its <p>", legacy.html.includes(`>${CARD_BODY}</p>`)],
      [`no "${RETIRED_CARD_H3}"`, !legacy.html.includes(RETIRED_CARD_H3)],
      ["stats tile kept", STATS_TILE.test(legacy.html)],
      ["no SUPERLATIVE_CLAIM after exclusions", m === null],
    ];
    const where = m ? `; matched ${JSON.stringify(rest.slice(Math.max(0, m.index - 40), m.index + 40))}` : "";
    return [facts.every(([, ok]) => ok), facts.map(([name, ok]) => `${name}: ${ok ? "yes" : "NO"}`).join("; ") + where];
  });

  const total = passed + failures.length;
  console.log(`RA-567: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-572 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
