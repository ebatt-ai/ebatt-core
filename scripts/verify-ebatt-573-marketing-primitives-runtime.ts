/**
 * EBATT-573 §8.A Runtime Acceptance — the shared marketing primitives change nothing a visitor sees
 * today, and what they rely on holds on a REAL Workers preview, under both UI variants.
 *
 * WHY. EBATT-573 adds two server components under src/components/marketing/ and no route, so no
 * served page renders them yet (plan rev 7, item P02, fact (f)). P03 to P06 and P09 add the pages.
 * A vitest render cannot show what the primitives rely on at the edge; a preview can:
 *   - the root layout serves exactly one <main>, which is why the shell renders none;
 *   - <html data-ui> follows the `ui` cookie, which is what switches the colour aliases;
 *   - Tailwind compiled the primitives' arbitrary colour classes into the served stylesheet. It
 *     scans src/components/** whether or not anything imports a file, and an unemitted arbitrary
 *     class is a silent no-op in the browser (EBATT-558 RA-558e);
 *   - each text colour the primitives use is at least 4.5:1 on the body background, resolved from
 *     the SERVED CSS for each variant, not read from src/app/globals.css.
 * No leg asserts that a marketing route is absent: the legs run on every later PR, and P03 adds one.
 *
 * Legs (browser-free; two anonymous GET / plus the stylesheets they link; creates nothing; never
 * self-skips):
 *   RA-573a  no cookie → 200, <html data-ui="cosmic">, one <main>; ui=legacy → 200,
 *            <html data-ui="legacy">, one <main>.
 *   RA-573b  the linked stylesheets compile a rule for each primitive colour class:
 *            color:var(--foreground-muted), color:var(--accent-light), border-color:var(--border).
 *   RA-573c  the served CSS paints body with var(--background-secondary), and under each variant
 *            --foreground, --foreground-muted and --accent-light resolve to colours at least 4.5:1
 *            against it (WCAG 2.x). Prints all six ratios.
 *
 * Legs print `PASS  RA-573<x>` / `FAIL  RA-573<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * them; no floor edit). Every GET is one probeFetch with retries: 0.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-573-marketing-primitives-runtime
 */
import { probeFetch } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
/** One CSS rule: its selectors (quotes and whitespace removed) and its declarations (whitespace removed). */
type Rule = { selectors: string[]; declarations: string[] };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";
/** WCAG 2.x level AA, normal-size text. */
const MIN_RATIO = 4.5;

/** The aliases the primitives colour text with (src/components/marketing/*.tsx). */
const TEXT_TOKENS = ["--foreground", "--foreground-muted", "--accent-light"] as const;
/** What src/app/globals.css paints <body> with. The primitives paint no background of their own. */
const BACKGROUND_TOKEN = "--background-secondary";
const BODY_BACKGROUNDS = [`background:var(${BACKGROUND_TOKEN})`, `background-color:var(${BACKGROUND_TOKEN})`];
/**
 * [token named in the class, declaration the class compiles to]. At 4a1e02a2 no file under src/
 * names --foreground-muted, --accent-light or --border outside their globals.css definitions, so
 * these rules are in the served CSS because the primitives' classes are.
 */
const PRIMITIVE_RULES: ReadonlyArray<[string, string]> = [
  ["--foreground-muted", "color:var(--foreground-muted)"],
  ["--accent-light", "color:var(--accent-light)"],
  ["--border", "border-color:var(--border)"],
];

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const MAIN_OPEN = /<main\b/g;
const LINK_TAG = /<link\b[^>]*>/g;
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
/** A rule with no nested block. Inside @media it matches the inner rules, which is what is wanted. */
const RULE = /([^{}]+)\{([^{}]*)\}/g;
const VAR_REF = /^var\((--[\w-]+)\)$/;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const LEGS: Array<[string, string]> = [
  ["RA-573a", "GET / → 200, one <main>, <html data-ui> follows the ui cookie, on both variants"],
  ["RA-573b", "the linked stylesheets compile the primitives' three arbitrary colour classes"],
  ["RA-573c", "under both palettes each text alias the primitives use is ≥ 4.5:1 on the body background"],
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

/** One GET, never following a redirect; a transport failure is null and fails every leg that needs it. */
async function get(path: string, cookie: string | null): Promise<Page | null> {
  const label = `GET ${path} ${cookie ?? "(no cookie)"}`;
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-573 ${label}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] ${label} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");

/** Every stylesheet the 200 pages link, each fetched once and joined; [null, reason] if any is not 200. */
async function servedCss(pages: Array<Page | null>): Promise<[string | null, string]> {
  const hrefs = new Set<string>();
  for (const page of pages.filter(ok200)) {
    for (const tag of page.html.match(LINK_TAG) ?? []) {
      const href = /\brel="stylesheet"/.test(tag) ? /\bhref="([^"]+)"/.exec(tag)?.[1] : undefined;
      if (href) hrefs.add(href.startsWith("http") ? new URL(href).pathname : href);
    }
  }
  if (hrefs.size === 0) return [null, "no 200 page links a stylesheet"];
  const bodies: string[] = [];
  for (const href of hrefs) {
    const res = await get(href, null);
    if (!ok200(res)) return [null, `${href}: ${statusOf(res)}`];
    bodies.push(res.html);
  }
  return [bodies.join("\n"), `stylesheets ${Array.from(hrefs).join(", ")}`];
}

/** Every rule in `css` with no nested block, comments removed. */
function parseRules(css: string): Rule[] {
  const out: Rule[] = [];
  const text = css.replace(CSS_COMMENT, "");
  RULE.lastIndex = 0;
  for (let m = RULE.exec(text); m; m = RULE.exec(text)) {
    // Anything before the selector (an @charset, a stray ';') is dropped: keep what follows the last ';'.
    const selectorText = m[1].split(";").pop() ?? "";
    out.push({
      selectors: selectorText.split(",").map((s) => s.replace(/["'\s]/g, "")),
      declarations: m[2].replace(/\s/g, "").split(";"),
    });
  }
  return out;
}

/** The custom properties <html> carries under `variant`: :root rules first, then the variant's own. */
function customProperties(rules: Rule[], variant: Variant): Map<string, string> {
  const props = new Map<string, string>();
  for (const scope of [":root", `:root[data-ui=${variant}]`]) {
    for (const rule of rules.filter((r) => r.selectors.includes(scope))) {
      for (const decl of rule.declarations) {
        const colon = decl.indexOf(":");
        if (decl.startsWith("--") && colon > 0) props.set(decl.slice(0, colon), decl.slice(colon + 1));
      }
    }
  }
  return props;
}

/** `token` followed through var() references to a hex colour; null when it ends anywhere else. */
function resolveColour(props: Map<string, string>, token: string): string | null {
  let value = props.get(token);
  for (let hops = 0; value !== undefined && hops < 8; hops += 1) {
    if (HEX.test(value)) return value;
    const ref = VAR_REF.exec(value);
    if (!ref) return null;
    value = props.get(ref[1]);
  }
  return null;
}

/** WCAG 2.x relative luminance of #rgb or #rrggbb. */
function luminance(hex: string): number {
  const h = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-573 marketing primitives probe → ${BASE_URL}`);
  const pages: Array<[Variant, Page | null]> = [
    ["cosmic", await get("/", null)],
    ["legacy", await get("/", `${UI_COOKIE}=legacy`)],
  ];

  await leg("RA-573a", async () => {
    const seen = pages.map(([variant, page]): Outcome => {
      const ui = ok200(page) ? (HTML_UI.exec(page.html)?.[1] ?? null) : null;
      const mains = ok200(page) ? (page.html.match(MAIN_OPEN) ?? []).length : 0;
      return [ui === variant && mains === 1, `${variant}: ${statusOf(page)}, data-ui=${JSON.stringify(ui)}, <main> ×${mains}`];
    });
    return [seen.every(([ok]) => ok), seen.map(([, detail]) => detail).join("; ")];
  });

  const [css, source] = await servedCss(pages.map(([, page]) => page));
  console.log(`[§8.A] ${source}`);
  const rules = css === null ? [] : parseRules(css);

  await leg("RA-573b", async () => {
    if (css === null) return [false, source];
    const missing = PRIMITIVE_RULES.filter(
      ([token, decl]) => !rules.some((r) => r.selectors.some((s) => s.includes(token)) && r.declarations.includes(decl)),
    ).map(([, decl]) => decl);
    return [missing.length === 0, missing.length ? `no compiled rule for ${missing.join(", ")}` : `all ${PRIMITIVE_RULES.length} compiled`];
  });

  await leg("RA-573c", async () => {
    if (css === null) return [false, source];
    const painted = rules.some((r) => r.selectors.includes("body") && BODY_BACKGROUNDS.some((d) => r.declarations.includes(d)));
    const ratios = pages.flatMap(([variant]) => {
      const props = customProperties(rules, variant);
      const bg = resolveColour(props, BACKGROUND_TOKEN);
      return TEXT_TOKENS.map((token): Outcome => {
        const fg = resolveColour(props, token);
        const ratio = fg && bg ? contrast(fg, bg) : 0;
        return [ratio >= MIN_RATIO, `${variant} ${token} ${fg ?? "unresolved"} on ${bg ?? "unresolved"} = ${ratio.toFixed(2)}:1`];
      });
    });
    return [
      painted && ratios.every(([ok]) => ok),
      `body background:var(${BACKGROUND_TOKEN}) ${painted ? "served" : "NOT served"}; ${ratios.map(([, d]) => d).join("; ")}`,
    ];
  });

  const total = passed + failures.length;
  console.log(`RA-573: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-573 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
