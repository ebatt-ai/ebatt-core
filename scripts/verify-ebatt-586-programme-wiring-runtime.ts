/**
 * EBATT-586 §8.A Runtime Acceptance — programme eboss-site-2026-10 (item P07) wired and proven on a
 * REAL Workers preview.
 *
 * WHY. src/__tests__/app/marketing-route-wiring.test.tsx renders Footer, sitemap() and the
 * /methodology page in jsdom. Only a preview shows what a visitor and a crawler get: the root
 * layout's footer under both UI variants, /sitemap.xml as the metadata route serves it, the seven
 * routes answering, and the header the workflow depends on.
 *
 * Legs (browser-free; anonymous GETs only; creates nothing; needs no session; never self-skips):
 *   RA-586a  GET each of the seven routes, no cookie → 200.                       [programme (a)]
 *   RA-586b  GET / with no cookie and with ui=legacy: <html data-ui> follows the cookie; the last
 *            <footer> holds <h3 id="footer-the-project">The project</h3> and the <nav> it labels,
 *            whose links are exactly the seven, in order; the Quick Links <nav> still holds its six;
 *            the footer text carries the copyright line with this run's UTC year, and no
 *            "All rights reserved".
 *   RA-586c  GET /sitemap.xml → 200; each of the seven https://ebatt.ai URLs is one <loc>, and
 *            https://ebatt.ai/methodology is still one.
 *   RA-586d  GET /methodology → 200; before the <footer>, exactly one <a href="/methodology/adr">,
 *            reading "Adjudication records" (the footer links it too, so it is excluded).
 *   RA-586e  scripts/verify-ebatt-567-claims-retired-runtime.ts, run as a child against the same
 *            BASE_URL, prints PASS for RA-567e and RA-567f.                     [programme (b)]
 *            Its PASS/FAIL markers are re-printed defused: scripts/ra-floor-guard.sh counts every
 *            `PASS  RA-` in the log, and leg 1510 already counts these once.
 *   RA-586f  PRESENCE ONLY. GET / under both variants: the first <header> holds <a href="/tools"> and
 *            <a href="/ai-assistant">, matched exactly. /projects is reported, never required: it sits
 *            in the isAuthenticated block, and useAdminAuth starts "loading" and resolves in the
 *            browser, so a server render omits it.
 *   RA-586g  REACHABILITY. GET /tools, /projects and /ai-assistant, anonymous, redirect: "manual"
 *            → each status below 500.
 *
 * Legs print `PASS  RA-586<x>` / `FAIL  RA-586<x>` (two spaces: scripts/ra-floor-guard.sh counts
 * them; no floor edit). Exit 1 on any FAIL.
 */
import { spawnSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";

export {};

type Outcome = [boolean, string];
type Page = { status: number; html: string; location: string | null };
type Link = [string, string];

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

/** Footer.tsx PROJECT_LINKS and the Quick Links column, spelled out: importing them would pin nothing. */
const PROJECT_LINKS: Link[] = [
  ["/features", "Features"],
  ["/open-source", "Open source"],
  ["/commercial-licence", "Commercial licence"],
  ["/pricing", "Pricing"],
  ["/trust", "Trust the numbers"],
  ["/methodology/adr", "Adjudication records"],
  ["/about", "About"],
];
const QUICK_LINKS: Link[] = [
  ["/", "Home"],
  ["/tools/ieee-485-battery-sizing", "IEEE 485 Battery Sizing"],
  ["/tools/hydrogen-venting-calculator", "Hydrogen Venting"],
  ["/tools/dc-system-configurator", "DC System Configurator"],
  ["/methodology", "Methodology"],
  ["/acknowledgments", "Acknowledgments"],
];
const PROJECT_HEADING_ID = "footer-the-project";
const PROJECT_HEADING = "The project";
const COPYRIGHT = (year: number): string =>
  `© ${year} eBatt Limited. The engineering core is open source under the AGPL.`;
const RETIRED_COPYRIGHT = "All rights reserved";
/** `BASE_URL` in src/app/sitemap.ts: the sitemap's <loc>s are production URLs whatever host serves them. */
const SITEMAP_BASE = "https://ebatt.ai";
const ADR_INDEX: Link = ["/methodology/adr", "Adjudication records"];
const HEADER_REQUIRED = ["/tools", "/ai-assistant"];
const WORKFLOW_PATHS = ["/tools", "/projects", "/ai-assistant"];
const CLAIMS_PROBE = "scripts/verify-ebatt-567-claims-retired-runtime.ts";
const CLAIMS_LEGS = ["RA-567e", "RA-567f"];
const CHILD_TIMEOUT_MS = 180_000;

const LEGS: Array<[string, string]> = [
  ["RA-586a", "GET each of the seven routes → 200"],
  ["RA-586b", "footer under both variants: 'The project' holds the seven, Quick Links unchanged, eBatt Limited copyright line"],
  ["RA-586c", "GET /sitemap.xml → 200, each of the seven one <loc>, /methodology kept"],
  ["RA-586d", "GET /methodology → 200 with one in-page link to /methodology/adr"],
  ["RA-586e", "the EBATT-572 claims probe's RA-567e and RA-567f pass on this preview"],
  ["RA-586f", "the served <header> links /tools and /ai-assistant under both variants (presence only)"],
  ["RA-586g", "GET /tools, /projects, /ai-assistant → below 500 (reachability)"],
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
async function get(path: string, cookie: string | null = null): Promise<Page | null> {
  const who = cookie ?? "(no cookie)";
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-586 GET ${path} ${who}` },
    );
    const location = res.headers.get("location");
    console.log(`[§8.A] GET ${path} ${who} → ${res.status}${location ? ` (Location ${location})` : ""}`);
    return { status: res.status, html: res.text, location };
  } catch (error) {
    console.log(`[§8.A] GET ${path} ${who} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Visible text: React's <!-- --> text-node separators dropped, tags to spaces, whitespace collapsed. */
function textOf(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/** Every <a href> in `html` with its visible text, in document order. RSC payload JSON has no <a, so it never matches. */
function linksIn(html: string): Link[] {
  return Array.from(html.matchAll(/<a\b[^>]*?\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g), (m): Link => [m[1], textOf(m[2])]);
}

/** The first or last `<tag …>…</tag>`; null if absent. Not nesting-aware: neither element nests its own tag here. */
function element(html: string, tag: string, from: "first" | "last"): string | null {
  const start = from === "first" ? html.indexOf(`<${tag}`) : html.lastIndexOf(`<${tag}`);
  if (start < 0) return null;
  const end = html.indexOf(`</${tag}>`, start);
  return end < 0 ? null : html.slice(start, end + tag.length + 3);
}

function footerFacts(variant: string, page: Page | null): Outcome {
  if (!ok200(page)) return [false, statusOf(page)];
  const footer = element(page.html, "footer", "last");
  if (footer === null) return [false, "no <footer>"];
  const heading = new RegExp(`<h3\\b[^>]*\\sid="${PROJECT_HEADING_ID}"[^>]*>([\\s\\S]*?)</h3>`).exec(footer);
  const nav = new RegExp(`<nav\\b[^>]*\\saria-labelledby="${PROJECT_HEADING_ID}"[^>]*>([\\s\\S]*?)</nav>`).exec(footer);
  const quick = /Quick Links<\/h3>\s*<nav\b[^>]*>([\s\S]*?)<\/nav>/.exec(footer);
  const text = textOf(footer);
  const year = new Date().getUTCFullYear();
  const facts: Array<[string, boolean]> = [
    [`<html data-ui="${variant}">`, new RegExp(`<html\\b[^>]*\\sdata-ui="${variant}"`).test(page.html)],
    [`<h3> "${PROJECT_HEADING}"`, heading !== null && textOf(heading[1]) === PROJECT_HEADING],
    ["its <nav> holds exactly the seven, in order", nav !== null && same(linksIn(nav[1]), PROJECT_LINKS)],
    ["Quick Links unchanged", quick !== null && same(linksIn(quick[1]), QUICK_LINKS)],
    [`copyright line, year ${year}`, text.includes(COPYRIGHT(year))],
    [`no "${RETIRED_COPYRIGHT}"`, !text.includes(RETIRED_COPYRIGHT)],
  ];
  return [facts.every(([, ok]) => ok), facts.map(([name, ok]) => `${name}: ${ok ? "yes" : "NO"}`).join("; ")];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-586 programme wiring probe → ${BASE_URL}`);
  const homes: Array<[string, Page | null]> = [
    ["cosmic", await get("/")],
    ["legacy", await get("/", `${UI_COOKIE}=legacy`)],
  ];

  await leg("RA-586a", async () => {
    const got: Array<[string, Page | null]> = [];
    for (const [path] of PROJECT_LINKS) got.push([path, await get(path)]);
    return [got.every(([, p]) => ok200(p)), got.map(([path, p]) => `${path} ${statusOf(p)}`).join(", ")];
  });

  await leg("RA-586b", async () => {
    const seen = homes.map(([variant, page]): [string, ...Outcome] => [variant, ...footerFacts(variant, page)]);
    return [seen.every(([, ok]) => ok), seen.map(([variant, , detail]) => `${variant}: ${detail}`).join(" | ")];
  });

  await leg("RA-586c", async () => {
    const page = await get("/sitemap.xml");
    if (!ok200(page)) return [false, statusOf(page)];
    const want = [...PROJECT_LINKS.map(([path]) => path), "/methodology"];
    const counts = want.map((path): [string, number] => [path, page.html.split(`<loc>${SITEMAP_BASE}${path}</loc>`).length - 1]);
    return [counts.every(([, n]) => n === 1), counts.map(([path, n]) => `${path} ×${n}`).join(", ")];
  });

  await leg("RA-586d", async () => {
    const page = await get("/methodology");
    if (!ok200(page)) return [false, statusOf(page)];
    const footerAt = page.html.lastIndexOf("<footer");
    const hits = linksIn(footerAt < 0 ? page.html : page.html.slice(0, footerAt)).filter(([href]) => href === ADR_INDEX[0]);
    return [same(hits, [ADR_INDEX]), `links to ${ADR_INDEX[0]} before <footer>: ${JSON.stringify(hits)}`];
  });

  await leg("RA-586e", async () => {
    const run = spawnSync("npx", ["tsx", CLAIMS_PROBE], {
      env: { ...process.env, BASE_URL },
      encoding: "utf8",
      timeout: CHILD_TIMEOUT_MS,
    });
    const out = run.stdout ?? "";
    for (const line of `${out}${run.stderr ?? ""}`.split("\n").filter(Boolean)) {
      console.log(`[RA-567 child] ${line.replace(/(PASS|FAIL)  RA-/g, "$1(child) RA-")}`);
    }
    if (run.error) return [false, `could not run ${CLAIMS_PROBE}: ${run.error.message}`];
    const verdicts = CLAIMS_LEGS.map((id): [string, boolean] => [id, new RegExp(`^PASS  ${id}\\b`, "m").test(out)]);
    const summary = /^RA-567: [^\n]*/m.exec(out)?.[0] ?? "no RA-567 summary line";
    return [
      verdicts.every(([, ok]) => ok),
      `${verdicts.map(([id, ok]) => `${id} ${ok ? "passed" : "NOT passed"}`).join(", ")}; child exit ${run.status ?? run.signal}; ${summary}`,
    ];
  });

  await leg("RA-586f", async () => {
    const seen = homes.map(([variant, page]): [string, boolean, string] => {
      if (!ok200(page)) return [variant, false, statusOf(page)];
      const header = element(page.html, "header", "first");
      const hrefs = header === null ? [] : linksIn(header).map(([href]) => href);
      console.log(`[§8.A] ${variant}: hrefs inside the first <header>: ${JSON.stringify(hrefs)}`);
      const missing = HEADER_REQUIRED.filter((path) => !hrefs.includes(path));
      const projects = hrefs.includes("/projects")
        ? "/projects IS served in <header>"
        : "/projects not in served <header> (auth-gated, resolved in the browser; unit-tested)";
      return [variant, header !== null && missing.length === 0, `${missing.length ? `missing ${missing.join(", ")}` : "/tools and /ai-assistant present"}; ${projects}`];
    });
    return [seen.every(([, ok]) => ok), seen.map(([variant, , detail]) => `${variant}: ${detail}`).join(" | ")];
  });

  await leg("RA-586g", async () => {
    const got: Array<[string, Page | null]> = [];
    for (const path of WORKFLOW_PATHS) got.push([path, await get(path)]);
    return [
      got.every(([, p]) => p !== null && p.status < 500),
      got.map(([path, p]) => `${path} ${statusOf(p)}${p?.location ? ` → ${p.location}` : ""}`).join(", "),
    ];
  });

  const total = passed + failures.length;
  console.log(`RA-586: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-586 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
