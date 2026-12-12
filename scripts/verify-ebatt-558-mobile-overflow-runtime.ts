/**
 * EBATT-558 §8.A Runtime Acceptance — the root <body> grid column is pinned to the viewport
 * (#1237), on a REAL Workers preview, not a vitest mock.
 *
 * WHY. At 390 px the body grid's single implicit `auto` column sized to the min-content of
 * <main>, so IEEE 485, the Assistant, H₂ and the Studio scrolled sideways. The fix is one
 * arbitrary Tailwind class, `grid-cols-[minmax(0,1fr)]`, on the root layout. A unit test cannot
 * show that the class reaches the SSR markup of every route AND that Tailwind compiled it into
 * the served stylesheet; an unemitted arbitrary class is a silent no-op in the browser.
 *
 * Legs (browser-free; `.github/ra-legs/1320-…` runs this in CI):
 *   RA-558a  GET /tools/ieee-485-battery-sizing → 200, <body class> carries the guard token.
 *   RA-558b  the same for /ai-assistant.
 *   RA-558c  the same for /tools/hydrogen-venting-calculator.
 *   RA-558d  the same for /design-studio.
 *   RA-558e  a stylesheet the IEEE 485 page links answers 200 with the compiled
 *            `grid-template-columns:minmax(0,1fr)` rule for the guard selector.
 *
 * The 390 px scrollWidth measurement itself is J12 in the zero re-entry suite
 * (e2e/zero-reentry/j12-no-horizontal-overflow.acceptance.spec.ts) — Tester-run, not CI.
 *
 * Legs print `PASS  RA-558<x>` / `FAIL  RA-558<x>` (TWO spaces: `scripts/ra-floor-guard.sh`
 * counts them; no floor edit). NEVER SELF-SKIPS: a missing `E2E_SESSION_COOKIE` fails every leg.
 * Creates nothing: 4 page GETs plus at most a few CSS GETs, each `probeFetch` with `retries: 0`.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-558-mobile-overflow-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const HTTP_OK = 200;

type Outcome = [boolean, string];

const GUARD_CLASS = "grid-cols-[minmax(0,1fr)]";
/** A compiled rule for GUARD_CLASS: the escaped selector, then the declaration. */
const GUARD_RULE = /grid-cols-\\\[minmax[^{}]*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/;
const BODY_CLASS = /<body[^>]*\sclass="([^"]*)"/;
const LINK_TAG = /<link\b[^>]*>/g;

const ROUTE_LEGS: Array<[string, string]> = [
  ["RA-558a", "/tools/ieee-485-battery-sizing"],
  ["RA-558b", "/ai-assistant"],
  ["RA-558c", "/tools/hydrogen-venting-calculator"],
  ["RA-558d", "/design-studio"],
];
const LEGS: Array<[string, string]> = [
  ...ROUTE_LEGS.map(([id, path]): [string, string] => [id, `GET ${path} → 200, <body class> carries ${GUARD_CLASS}`]),
  ["RA-558e", "a stylesheet the IEEE 485 page links serves the compiled grid-template-columns:minmax(0,1fr) rule"],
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

async function get(leg: string, path: string): Promise<{ status: number; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` }, redirect: "manual" },
    { retries: 0, label: `ebatt-558 ${leg}` },
  );
  return { status: res.status, text: res.text };
}

/**
 * RA-558a–d: the route answers 200 and its <body> carries the guard. Returns the HTML of a 200
 * response (empty otherwise) for RA-558e.
 */
async function routeLeg(id: string, path: string): Promise<[Outcome, string]> {
  const res = await get(id, path);
  const cls = BODY_CLASS.exec(res.text)?.[1] ?? null;
  const ok = res.status === HTTP_OK && cls !== null && cls.split(/\s+/).includes(GUARD_CLASS);
  return [[ok, `status ${res.status}, <body class=${JSON.stringify(cls)}>`], res.status === HTTP_OK ? res.text : ""];
}

/** RA-558e: some linked stylesheet compiles the guard. */
async function stylesheetLeg(html: string): Promise<Outcome> {
  const hrefs = (html.match(LINK_TAG) ?? [])
    .filter((tag) => /\brel="stylesheet"/.test(tag))
    .map((tag) => /\bhref="([^"]+)"/.exec(tag)?.[1])
    .filter((href): href is string => typeof href === "string");
  if (hrefs.length === 0) return [false, "the IEEE 485 page links no stylesheet"];
  for (const href of hrefs) {
    const css = await get("RA-558e", href.startsWith("http") ? new URL(href).pathname : href);
    const rule = GUARD_RULE.exec(css.text);
    if (css.status === HTTP_OK && rule) return [true, `${href} serves ${rule[0]}`];
  }
  return [false, `no rule for ${GUARD_CLASS} in ${hrefs.join(", ")}`];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-558 mobile overflow guard against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    let ieeeHtml = "";
    for (const [id, path] of ROUTE_LEGS) {
      await leg(id, async () => {
        const [outcome, html] = await routeLeg(id, path);
        if (id === "RA-558a") ieeeHtml = html;
        return outcome;
      });
    }
    await leg("RA-558e", async () => (ieeeHtml ? stylesheetLeg(ieeeHtml) : [false, "prerequisite RA-558a failed (no 200 HTML from the IEEE 485 page)"]));
  }
  const total = passed + failures.length;
  console.log(`RA-558: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-558 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
