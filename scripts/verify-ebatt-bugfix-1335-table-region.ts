/**
 * EBATT-BUGFIX-1335 §8.A Runtime Acceptance (#1335): every marketing table's scroll wrapper is a
 * focusable, named region, so a keyboard-only user can scroll an overflowing table
 * (WCAG 2.2 AA, axe `scrollable-region-focusable`).
 *
 * Legs (browser-free):
 *   RA-1335a  anonymous GET /pricing and /open-source → 200 text/html with at least one <table>;
 *             every <table> is directly preceded by a <div> opening tag carrying tabindex="0",
 *             role="region" and a non-empty aria-label equal to the table's <caption> text.
 *             Prints tables=N compliant=N per page. Zero tables is a FAIL (no vacuous pass).
 *
 * Writes: nothing (GET-only, no metered call).
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1335-table-region
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PAGES = ["/pricing", "/open-source"];
const TABLE_OPEN = /<table[\s>]/g;
/** The wrapper's opening tag at the very end of the HTML before a <table>; React may emit `<!-- -->` between. */
const WRAPPER_BEFORE_TABLE = /<div\b([^>]*)>(?:\s|<!--\s*-->)*$/;
/** The caption that opens the table: `<table …><caption …>text</caption>`. */
const CAPTION_AFTER_TABLE = /^<table\b[^>]*>(?:\s|<!--\s*-->)*<caption\b[^>]*>([^<]*)<\/caption>/;

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-1335x — …` / `FAIL  RA-1335x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** Value of `attr="…"` in a raw attribute string, order-independent; undefined when absent. */
function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i").exec(attrs)?.[1];
}

/** Whether the <table> at `idx` is directly wrapped by a compliant region div; detail names the gap. */
function wrapperCheck(html: string, idx: number): { ok: boolean; detail: string } {
  const wrapper = WRAPPER_BEFORE_TABLE.exec(html.slice(0, idx));
  if (!wrapper) return { ok: false, detail: "not directly preceded by a <div> opening tag" };
  const attrs = wrapper[1];
  const label = attr(attrs, "aria-label");
  const caption = CAPTION_AFTER_TABLE.exec(html.slice(idx))?.[1];
  const gaps = [
    attr(attrs, "tabindex") === "0" ? null : `tabindex=${attr(attrs, "tabindex") ?? "absent"}`,
    attr(attrs, "role") === "region" ? null : `role=${attr(attrs, "role") ?? "absent"}`,
    label && label.trim() !== "" ? null : "aria-label empty or absent",
    caption !== undefined && label === caption ? null : `aria-label "${label ?? ""}" != caption "${caption ?? "absent"}"`,
  ].filter((g): g is string => g !== null);
  return { ok: gaps.length === 0, detail: gaps.length === 0 ? `region "${label}"` : gaps.join(", ") };
}

async function pageChecks(path: string): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}${path}`, undefined, { label: `ebatt-bugfix-1335 GET ${path}`, retries: 0 });
  const type = r.headers.get("content-type") ?? "";
  const indices = Array.from(r.text.matchAll(TABLE_OPEN), (m) => m.index ?? -1);
  const results = indices.map((idx) => wrapperCheck(r.text, idx));
  const compliant = results.filter((w) => w.ok).length;
  console.log(`    ${path} tables=${indices.length} compliant=${compliant}`);
  return [
    [`${path}: status 200`, r.status === 200, `got ${r.status}`],
    [`${path}: content-type text/html`, type.includes("text/html"), type],
    [`${path}: at least one <table>`, indices.length > 0, `tables=${indices.length}`],
    ...results.map((w, i): Check => [`${path}: table ${i + 1} wrapped by a focusable named region`, w.ok, w.detail]),
  ];
}

async function legA(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const path of PAGES) checks.push(...(await pageChecks(path)));
  return checks;
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1335 §8.A marketing table scroll-region probe against ${BASE_URL}`);
  await leg("RA-1335a", "every <table> on /pricing and /open-source sits in a focusable region named by its caption", legA);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-BUGFIX-1335 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1335 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
