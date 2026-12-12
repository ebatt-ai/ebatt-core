/**
 * EBATT-975 §8.A Runtime Acceptance — the signed-in cosmic header fits from 768 px to 1,536 px
 * with one measured desktop breakpoint: the nav, right group, mobile group and drawer at `xl`
 * (1,280 px), the project chip at `2xl` (1,536 px), and the A2/A3 brand and row fixes.
 *
 * Browser-free legs (the CI leg file runs these; no Chromium needed):
 *   975seed       Both fixtures read back: expert roles, acting orgs, long project names, docs.
 *   975ssr        GET /projects/ra975-project with the ebatt session and ui=cosmic → 200 and the
 *                 A1/A3 class tokens plus both header landmarks.
 *   975ssrkereru  The same via a node:http GET with Host: kereru.example (fetch forbids Host),
 *                 asserting the Kereru product name and the A2 brand classes.
 *   975css        The page's same-origin stylesheets carry the compiled 1,280 px `.xl` rules and
 *                 the 1,536 px `2xl:max-w-[96rem]` / `2xl:inline-flex` rules.
 *   975z          Cleanup: zero probe rows remain; the ebatt/kereru tenants and owner orgs survive.
 *
 * Chromium legs (`HEADERFIT_BROWSER=1`; the CI job has no Chromium):
 *   975w768, 975w1009, 975w1280, 975w1440, 975w1536   the plain host's A4 assertions + layout.
 *   975k375, 975k768, 975k1009, 975k1280, 975k1440, 975k1536   the same on kereru.example.
 *   975below    At 1,009 px the hamburger opens #mobile-menu with the expert's full link set.
 *   975above    At 1,280 px the desktop row shows without the chip; at 1,536 px with it.
 *
 * Measure mode (`HEADERFIT_MEASURE=1`, run before the class edit) prints one
 * `MEASURE host=… width=… scrollWidth=… clientWidth=…` line per width and records `975measure`.
 * It asserts only that the seeded project page and session rendered; it never asserts the fix.
 *
 * `--seed-only` seeds, reads back and cleans up without HTTP: the builder's local-D1 check.
 *
 * A4 (SPEC operator amendment): every width asserts document `scrollWidth <= clientWidth`, the
 * `h-16` row's own overflow, no overlap between visible row children with each inside the row box,
 * and one-line text for every visible nav link and Launch Tools. Chromium launches with
 * `ignoreDefaultArgs: ["--hide-scrollbars"]` so the desktop scrollbar is part of the measurement.
 *
 * Local only: it writes the preview's local D1. A non-local BASE_URL is one recorded failure
 * before any seed. It never self-skips: a missing config, an unmigrated local D1 or an absent
 * kereru fixture is a FAIL. It seeds only its own ra975-* rows and deletes them in a finally.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { KERERU_HOST } from "./lib/kereru-host";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const MEASURE = process.env.HEADERFIT_MEASURE === "1";
const BROWSER = process.env.HEADERFIT_BROWSER === "1";
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const EBATT_TENANT = "ebatt";
const LONG_NAME = "RA 975 Long Project Name For The Widest Ever Signed In Header Chip Measurement Probe";
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const HOST_RULES = `--host-resolver-rules=MAP ${KERERU_HOST} 127.0.0.1`;
const READY_TIMEOUT_MS = 30_000;
const SETTLE_MS = 200;
/**
 * The nav/right-group/mobile/drawer breakpoint. The primary A1 contract is `xl`; SPEC §4.1
 * Fallback A sets HEADERFIT_NAV_BP=2xl without editing this file (the chip stays 2xl).
 */
const NAV_BP = process.env.HEADERFIT_NAV_BP === "2xl" ? "2xl" : "xl";
const NAV_PX = NAV_BP === "xl" ? 1280 : 1536;
/** The A1/A3 tokens the server-rendered header must carry. */
const HEADER_TOKENS = [
  "max-w-7xl 2xl:max-w-[96rem]",
  `hidden ${NAV_BP}:flex`,
  `${NAV_BP}:hidden`,
  "gap-4",
  "whitespace-nowrap",
  'aria-label="Main navigation"',
  'aria-label="Open menu"',
];
/** The A2 brand tokens the branded page must carry. */
const BRAND_TOKENS = ["max-w-[11rem]", "text-sm leading-tight"];
/** The seven desktop nav links an expert sees. */
const NAV_LINKS = ["Sizing", "Search", "Design Studio", "Quotes", "Library", "Expert Queue", "Assistant"];
/** The drawer link set for the seeded expert (no Battery Data: the role is expert, not admin). */
const DRAWER_LINKS = [
  "Sizing", "IEEE 485 Sizing", "Hydrogen Venting", "DC System Configurator", "Hybrid",
  "Search", "Design Studio", "Quotes", "Library", "Expert Queue", "Assistant",
  "Credits", "Sign out", "Launch Tools",
];

interface Fixture {
  user: string;
  email: string;
  org: string;
  session: string;
  project: string;
  doc: string;
  tenant: string;
  /** Kereru reaches the page through a Host override; the plain fixture uses BASE_URL. */
  host: string;
}

const PLAIN: Fixture = {
  user: "ra975-expert",
  email: "ra975-expert@e2e.invalid",
  org: "org_u_ra975-expert",
  session: "ra975-session",
  project: "ra975-project",
  doc: "ra975-doc",
  tenant: EBATT_TENANT,
  host: new URL(BASE_URL).hostname,
};

const KERERU: Fixture = {
  user: "ra975-kereru",
  email: "ra975-kereru@e2e.invalid",
  org: "org_u_ra975-kereru",
  session: "ra975-kereru-session",
  project: "ra975-kereru-project",
  doc: "ra975-kereru-doc",
  tenant: "kereru",
  host: KERERU_HOST,
};

const FIXTURES: readonly Fixture[] = [PLAIN, KERERU];
const probe = createProbe("EBATT-975");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

/** Deletes only the probe's rows, children first, in one deferred-FK transaction. */
function cleanup(): void {
  const ids = (values: string[]): string => values.map(sqlLit).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_register WHERE id IN (${ids(FIXTURES.map((f) => f.doc))});
DELETE FROM project_contexts WHERE id IN (${ids(FIXTURES.map((f) => f.project))})
  OR org_id IN (${ids(FIXTURES.map((f) => f.org))});
DELETE FROM user_sessions WHERE id IN (${ids(FIXTURES.map((f) => f.session))});
DELETE FROM memberships WHERE user_id IN (${ids(FIXTURES.map((f) => f.user))});
DELETE FROM organisations WHERE id IN (${ids(FIXTURES.map((f) => f.org))});
DELETE FROM users WHERE id IN (${ids(FIXTURES.map((f) => f.user))});`);
}

/** Seeds both signed-in fixtures (delete-then-insert); asserted by 975seed before any HTTP. */
function seed(): void {
  cleanup();
  for (const fixture of FIXTURES) {
    const { user, email, org, session, project, doc, tenant } = fixture;
    runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(user)}, ${sqlLit(email)}, 1, 'e2e.invalid', 'business',
  'RA', '975', 'active', ${sqlLit(tenant)}, 'expert');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(org)}, ${sqlLit(org)}, 'personal', 'Workspace-RA975', ${sqlLit(user)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(user)}, ${sqlLit(org)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(session)}, ${sqlLit(user)}, ${sqlLit(tenant)},
  '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${sqlLit(org)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, org_id, name, project_type, project_code, stage, system_voltage_v)
VALUES (${sqlLit(project)}, ${sqlLit(tenant)}, ${sqlLit(user)}, ${sqlLit(org)}, ${sqlLit(LONG_NAME)},
  'battery', ${sqlLit("RA975")}, 9, 108);
INSERT INTO doc_register
  (id, tenant_id, project_id, doc_number, title, doc_type, current_status, user_id, org_id)
VALUES (${sqlLit(doc)}, ${sqlLit(tenant)}, ${sqlLit(project)}, 'DOC-975000', 'RA 975 document',
  'IEEE485', 'S0', ${sqlLit(user)}, ${sqlLit(org)});`);
  }
  // SPEC §8.1 preflight row: the expert is also an admin of org_ebatt.
  runSqlite(`INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(PLAIN.user)}, 'org_ebatt', 'admin', 'all', 1, 'operator');`);
}

/** Reads both fixtures back; used by 975seed so a seed mistake fails before any HTTP. */
function seedProblem(): string | null {
  for (const f of FIXTURES) {
    if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(f.user)} AND role = 'expert' AND tenant_id = ${sqlLit(f.tenant)}`) !== 1) {
      return `${f.user}: not one expert user on ${f.tenant}`;
    }
    if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(f.session)} AND acting_org_id = ${sqlLit(f.org)} AND tenant_id = ${sqlLit(f.tenant)} AND is_active = 1`) !== 1) {
      return `${f.session}: session/acting org/tenant not as seeded`;
    }
    if (count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(f.project)} AND org_id = ${sqlLit(f.org)} AND length(name) >= 80`) !== 1) {
      return `${f.project}: project missing, not org-owned, or its name is under 80 chars`;
    }
    if (count(`SELECT COUNT(*) AS n FROM doc_register WHERE id = ${sqlLit(f.doc)} AND doc_type = 'IEEE485' AND current_status = 'S0' AND org_id = ${sqlLit(f.org)}`) !== 1) {
      return `${f.doc}: document not IEEE485/S0 or not org-owned`;
    }
  }
  return null;
}

/** Probe rows still present, and the shared tenant/org rows the cleanup must never delete. */
function leftoverProblem(): string | null {
  const total = rows(`SELECT
    (SELECT COUNT(*) FROM users WHERE id IN (${FIXTURES.map((f) => sqlLit(f.user)).join(", ")}))
  + (SELECT COUNT(*) FROM user_sessions WHERE id IN (${FIXTURES.map((f) => sqlLit(f.session)).join(", ")}))
  + (SELECT COUNT(*) FROM project_contexts WHERE id IN (${FIXTURES.map((f) => sqlLit(f.project)).join(", ")}))
  + (SELECT COUNT(*) FROM doc_register WHERE id IN (${FIXTURES.map((f) => sqlLit(f.doc)).join(", ")}))
  + (SELECT COUNT(*) FROM organisations WHERE id IN (${FIXTURES.map((f) => sqlLit(f.org)).join(", ")}))
  + (SELECT COUNT(*) FROM memberships WHERE user_id IN (${FIXTURES.map((f) => sqlLit(f.user)).join(", ")}))
    AS n`)[0]?.n;
  if (Number(total ?? 0) !== 0) return `${String(total)} ra975 row(s) remain after cleanup`;
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id IN ('ebatt', 'kereru')`) !== 2) {
    return "a shared tenant (ebatt or kereru) is missing after cleanup";
  }
  if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id IN ('org_ebatt', 'org_kereru')`) !== 2) {
    return "a shared owner org (org_ebatt or org_kereru) is missing after cleanup";
  }
  return null;
}

/** The pre-handoff message, or null when the local D1 (and, for HTTP modes, the config) is ready. */
function preflight(requireConfig: boolean): string | null {
  const host = new URL(BASE_URL).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    return `BASE_URL ${BASE_URL} is not a local preview; this probe writes the preview's local D1`;
  }
  if (requireConfig && !existsSync(CONFIG_FILE)) {
    return "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first";
  }
  try {
    const tables = ["users", "user_sessions", "organisations", "memberships", "project_contexts", "doc_register"];
    const found = new Set(rows(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${tables.map(sqlLit).join(", ")})`,
    ).map((row) => String(row.name)));
    const missing = tables.filter((name) => !found.has(name));
    if (missing.length > 0) {
      return `local D1 is missing ${missing.join(", ")} — run `
        + "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`";
    }
    if (count("SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru'") !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations";
    }
    if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_kereru'`) !== 1) {
      return "local D1 has no org_kereru — apply scripts/fixtures/test-tenant.sql after migrations";
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host and optional Cookie (WHATWG fetch forbids a Host header). */
function getWithHost(path: string, host: string, cookie?: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  const headers: Record<string, string> = {
    host, "accept-encoding": "identity", connection: "close",
  };
  if (cookie !== undefined) headers.cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: base.hostname, port: base.port, path, method: "GET", headers },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`975 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

/** Every `href` of `<link rel="stylesheet">`, resolved against `base`. */
function stylesheetUrls(html: string, base: string): string[] {
  return [...html.matchAll(/<link\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => (/\brel="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).includes("stylesheet"))
    .map((tag) => /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "")
    .filter((href) => href !== "")
    .map((href) => new URL(href, base).href)
    .filter((href) => new URL(href).origin === new URL(base).origin);
}

/** The inner text of every `@media (min-width: <px>px)` block in `css` (brace-matched). */
function mediaBlocks(css: string, px: number): string[] {
  const opener = new RegExp(`@media\\s*\\(\\s*min-width\\s*:\\s*${px}px\\s*\\)\\s*\\{`, "g");
  const blocks: string[] = [];
  while (opener.exec(css) !== null) {
    let depth = 1;
    let index = opener.lastIndex;
    while (index < css.length && depth > 0) {
      const char = css[index];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      index += 1;
    }
    if (depth !== 0) break;
    blocks.push(css.slice(opener.lastIndex, index - 1));
    opener.lastIndex = index;
  }
  return blocks;
}

/** A whitespace-tolerant rule: `selector { … declaration … }` anywhere in `block`. */
function hasRule(block: string, selector: string, declaration: string): boolean {
  return new RegExp(`${selector}\\s*\\{[^}]*${declaration}`).test(block);
}

/** The nav breakpoint's compiled selectors (`.xl\:flex` → display:flex, `.xl\:hidden` → none). */
function navRules(): [string, string][] {
  const escaped = `\\.${NAV_BP}\\\\:`;
  return [
    [`${escaped}flex`, "display\\s*:\\s*flex"],
    [`${escaped}hidden`, "display\\s*:\\s*none"],
  ];
}

/**
 * The chip layer's compiled selectors, always at 2xl. Tailwind emits a leading-digit class as the
 * CSS hex escape `\32 xl` (`.\32 xl\:inline-flex`), not `.2xl`, so accept both spellings.
 */
const TWO_XL_PREFIX = String.raw`(?:\.2xl|\.\\32 xl)`;
const TWO_XL_RULES: [string, string][] = [
  [String.raw`${TWO_XL_PREFIX}\\:max-w-\\\[96rem\\\]`, String.raw`max-width\s*:\s*96rem`],
  [String.raw`${TWO_XL_PREFIX}\\:inline-flex`, String.raw`display\s*:\s*inline-flex`],
];

/** Fetches every same-origin stylesheet and checks both media layers in the concatenated text. */
async function cssProblem(html: string): Promise<string | null> {
  const urls = stylesheetUrls(html, BASE_URL);
  if (urls.length === 0) return "the page links no same-origin stylesheet";
  const sheets: { url: string; text: string }[] = [];
  for (const url of urls) {
    const response = await probeFetch(url, {}, { timeoutMs: TIMEOUT_MS, label: `EBATT-975 CSS ${url}` });
    if (response.status !== 200) return `stylesheet ${url}: HTTP ${response.status}`;
    sheets.push({ url, text: response.text });
  }
  const navBlocks = sheets.flatMap((sheet) => mediaBlocks(sheet.text, NAV_PX).map((block) => ({ url: sheet.url, block })));
  const twoXlBlocks = sheets.flatMap((sheet) => mediaBlocks(sheet.text, 1536).map((block) => ({ url: sheet.url, block })));
  for (const [selector, declaration] of navRules()) {
    if (!navBlocks.some((entry) => hasRule(entry.block, selector, declaration))) {
      return `no @media (min-width: ${NAV_PX}px) rule ${selector} { ${declaration} } in ${urls.join(", ")}`;
    }
  }
  for (const [selector, declaration] of TWO_XL_RULES) {
    if (!twoXlBlocks.some((entry) => hasRule(entry.block, selector, declaration))) {
      return `no @media (min-width: 1536px) rule ${selector} { ${declaration} } in ${urls.join(", ")}`;
    }
  }
  return null;
}

/** 975ssr: the plain host serves the signed-in project page with the A1/A3 header tokens. */
async function legSsr(): Promise<LegVerdict> {
  const response = await probeFetch(`${BASE_URL}/projects/${PLAIN.project}`, {
    headers: { cookie: `${COOKIE}=${PLAIN.session}; ui=cosmic` },
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-975 SSR (plain)" });
  if (response.status !== 200) return `${PLAIN.project}: HTTP ${response.status}, expected 200`;
  for (const token of HEADER_TOKENS) {
    if (!response.text.includes(token)) return `plain SSR HTML is missing ${JSON.stringify(token)}`;
  }
  if (!response.text.includes(LONG_NAME)) return "plain SSR HTML does not carry the long project name heading";
  return null;
}

/** 975ssrkereru: the branded host serves the brand lockup plus the same header tokens. */
async function legSsrKereru(): Promise<LegVerdict> {
  const response = await getWithHost(
    `/projects/${KERERU.project}`,
    KERERU.host,
    `${COOKIE}=${KERERU.session}; ui=cosmic`,
  );
  if (response.status !== 200) return `kereru ${KERERU.project}: HTTP ${response.status}, expected 200`;
  for (const token of [...HEADER_TOKENS, ...BRAND_TOKENS]) {
    if (!response.text.includes(token)) return `kereru SSR HTML is missing ${JSON.stringify(token)}`;
  }
  if (!response.text.includes("Kereru Power")) return "kereru SSR HTML does not carry the Kereru product name";
  return null;
}

/** 975css: both media layers compiled into a stylesheet the page actually links. */
async function legCss(): Promise<LegVerdict> {
  const response = await probeFetch(`${BASE_URL}/projects/${PLAIN.project}`, {
    headers: { cookie: `${COOKIE}=${PLAIN.session}; ui=cosmic` },
  }, { timeoutMs: TIMEOUT_MS, label: "EBATT-975 CSS source page" });
  if (response.status !== 200) return `CSS source page: HTTP ${response.status}`;
  return cssProblem(response.text);
}

/** A live preview answers before any host leg runs; a down preview is one recorded failure. */
async function requirePreview(): Promise<void> {
  const ready = await probeFetch(`${BASE_URL}/`, {}, { timeoutMs: TIMEOUT_MS, label: "EBATT-975 preview liveness" });
  if (ready.status !== 200) throw new Error(`preview readiness returned HTTP ${ready.status}`);
}

/** `<origin><path>` for a fixture host on the preview's port. */
function originFor(host: string): string {
  const port = new URL(BASE_URL).port;
  return port === "" ? `http://${host}` : `http://${host}:${port}`;
}

interface PageSite {
  fixture: Fixture;
  page: Page;
  context: BrowserContext;
}

/** A fresh context with the session and `ui=cosmic` cookies; waits for the page to render. */
async function openSite(
  browser: Browser,
  fixture: Fixture,
  width: number,
  path: string = `/projects/${fixture.project}`,
): Promise<PageSite> {
  const origin = originFor(fixture.host);
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  // tsx/esbuild keepNames emits `__name(...)` inside an evaluated function; the page has no such
  // global, so define a no-op one before any page script runs.
  await context.addInitScript("globalThis.__name = globalThis.__name || function (fn) { return fn; };");
  await context.addCookies([
    { name: COOKIE, value: fixture.session, url: origin },
    { name: "ui", value: "cosmic", url: origin },
  ]);
  const page = await context.newPage();
  await page.goto(`${origin}${path}`, { waitUntil: "load", timeout: READY_TIMEOUT_MS });
  // The project page names the fixture project in its h1; other signed-in pages are ready once the
  // header's hamburger/account affordance exists, which is what the width legs inspect.
  if (path === `/projects/${fixture.project}`) {
    await page.locator("h1").filter({ hasText: "RA 975 Long Project Name" }).first().waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  } else {
    await page.locator('header button[aria-label="Open menu"], header button[aria-label^="Account menu"]').first().waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  }
  // Let one paint settle so visibility and text metrics are stable after hydration.
  await page.waitForTimeout(SETTLE_MS);
  return { fixture, page, context };
}

interface Metrics {
  docScrollWidth: number;
  docClientWidth: number;
  rowScrollWidth: number;
  rowClientWidth: number;
  overlap: string | null;
  containment: string | null;
  oneLine: string | null;
  overflowing: string | null;
  rowFound: boolean;
}

/** A4 metrics, evaluated in the page: document/row overflow, child overlap, containment, one-line. */
function readMetrics(page: Page): Promise<Metrics> {
  return page.evaluate(() => {
    const header = document.querySelector("header");
    const row = header?.querySelector("div.h-16") as HTMLElement | null;
    const result: Metrics = {
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      rowScrollWidth: 0,
      rowClientWidth: 0,
      overlap: null,
      containment: null,
      oneLine: null,
      overflowing: null,
      rowFound: row !== null,
    };
    if (!row) return result;
    result.rowScrollWidth = row.scrollWidth;
    result.rowClientWidth = row.clientWidth;
    const rowRect = row.getBoundingClientRect();
    const children = Array.from(row.children)
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ element, rect }) => getComputedStyle(element).display !== "none" && rect.width > 0 && rect.height > 0);
    for (let i = 0; i < children.length; i += 1) {
      const a = children[i].rect;
      if (a.left < rowRect.left - 1 || a.right > rowRect.right + 1 || a.top < rowRect.top - 1 || a.bottom > rowRect.bottom + 1) {
        result.containment = `child ${i} (${Math.round(a.left)}..${Math.round(a.right)} × ${Math.round(a.top)}..${Math.round(a.bottom)}) outside row (${Math.round(rowRect.left)}..${Math.round(rowRect.right)} × ${Math.round(rowRect.top)}..${Math.round(rowRect.bottom)})`;
        break;
      }
      for (let j = i + 1; j < children.length; j += 1) {
        const b = children[j].rect;
        if (a.left < b.right - 1 && b.left < a.right - 1) {
          result.overlap = `children ${i} and ${j} overlap horizontally (${Math.round(a.left)}..${Math.round(a.right)} vs ${Math.round(b.left)}..${Math.round(b.right)})`;
          break;
        }
      }
      if (result.overlap !== null) break;
    }
    const visible = (element: Element): element is HTMLElement => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
    };
    const links = [
      ...Array.from(document.querySelectorAll('header nav[aria-label="Main navigation"] a')).filter(visible),
      ...Array.from(document.querySelectorAll("header a")).filter((element) => visible(element) && (element.textContent ?? "").trim() === "Launch Tools"),
    ];
    for (const link of links) {
      const range = document.createRange();
      range.selectNodeContents(link);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5);
      if (rects.length > 1) {
        result.oneLine = `${JSON.stringify((link.textContent ?? "").trim())} wraps across ${rects.length} lines`;
        break;
      }
    }
    // Diagnose a document overflow the header row did not cause: name the widest offending element.
    let worst: { right: number; label: string } | null = null;
    for (const element of Array.from(document.querySelectorAll("body *"))) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.right > document.documentElement.clientWidth + 1 && (worst === null || rect.right > worst.right)) {
        const tag = element.tagName.toLowerCase();
        const cls = typeof element.className === "string" ? element.className.split(/\s+/).slice(0, 4).join(".") : "";
        worst = { right: rect.right, label: `${tag}${cls ? "." + cls : ""} right=${Math.round(rect.right)} width=${Math.round(rect.width)}` };
      }
    }
    result.overflowing = worst?.label ?? null;
    return result;
  });
}

/** Expected layout per SPEC A5: which of nav/right group/chip/hamburger are visible. */
interface Layout {
  nav: boolean;
  right: boolean;
  chip: boolean;
  hamburger: boolean;
}

function expectedLayout(width: number): Layout {
  if (width < NAV_PX) return { nav: false, right: false, chip: false, hamburger: true };
  if (width < 1536) return { nav: true, right: true, chip: false, hamburger: false };
  return { nav: true, right: true, chip: true, hamburger: false };
}

/** One width's assertion set: A4 metrics plus the expected visibility. */
async function assertWidth(site: PageSite, width: number): Promise<LegVerdict> {
  const { fixture, page } = site;
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(SETTLE_MS);
  const label = `host ${fixture.host} width ${width}`;
  const metrics = await readMetrics(page);
  if (!metrics.rowFound) return `${label}: no header div.h-16 row`;
  if (metrics.docScrollWidth > metrics.docClientWidth) {
    return `${label}: document scrollWidth ${metrics.docScrollWidth} > clientWidth ${metrics.docClientWidth}; row ${metrics.rowScrollWidth}/${metrics.rowClientWidth}; widest ${metrics.overflowing ?? "none"} (${page.url()})`;
  }
  if (metrics.rowScrollWidth > metrics.rowClientWidth) {
    return `${label}: row scrollWidth ${metrics.rowScrollWidth} > clientWidth ${metrics.rowClientWidth} (${page.url()})`;
  }
  if (metrics.overlap !== null) return `${label}: ${metrics.overlap} (${page.url()})`;
  if (metrics.containment !== null) return `${label}: ${metrics.containment} (${page.url()})`;
  if (metrics.oneLine !== null) return `${label}: ${metrics.oneLine} (${page.url()})`;
  const expected = expectedLayout(width);
  const nav = page.locator('nav[aria-label="Main navigation"]');
  const account = page.locator('button[aria-label^="Account menu"]');
  const chip = page.locator('[data-testid="project-nav-chip"]');
  const hamburger = page.locator('button[aria-label="Open menu"]');
  const actual: Layout = {
    nav: await nav.isVisible(),
    right: await account.isVisible(),
    chip: await chip.isVisible(),
    hamburger: await hamburger.isVisible(),
  };
  if (actual.nav !== expected.nav) return `${label}: nav visible=${actual.nav}, expected ${expected.nav}`;
  if (actual.right !== expected.right) return `${label}: right group visible=${actual.right}, expected ${expected.right}`;
  if (actual.chip !== expected.chip) return `${label}: project chip visible=${actual.chip}, expected ${expected.chip}`;
  if (actual.hamburger !== expected.hamburger) return `${label}: hamburger visible=${actual.hamburger}, expected ${expected.hamburger}`;
  return null;
}

/** 975below: at 1,009 px the hamburger opens the drawer with the expert's full link set. */
async function legBelow(browser: Browser): Promise<LegVerdict> {
  const site = await openSite(browser, PLAIN, 1009);
  try {
    const { page } = site;
    await page.locator('button[aria-label="Open menu"]').click({ timeout: READY_TIMEOUT_MS });
    const drawer = page.locator("#mobile-menu");
    await drawer.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const texts = (await drawer.locator("a, button").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
    for (const label of DRAWER_LINKS) {
      if (!texts.includes(label)) return `1,009 px drawer is missing ${JSON.stringify(label)}; got ${JSON.stringify(texts)}`;
    }
    if (texts.includes("Battery Data")) return "1,009 px drawer shows Battery Data for an expert";
    return null;
  } finally {
    await site.context.close().catch(() => undefined);
  }
}

/** 975above: 1,280 px desktop row without the chip, 1,536 px with it. */
async function legAbove(browser: Browser): Promise<LegVerdict> {
  const site = await openSite(browser, PLAIN, 1280);
  try {
    const { page } = site;
    const navTexts = async (): Promise<string[]> =>
      (await page.locator('nav[aria-label="Main navigation"] a:visible').allInnerTexts())
        .map((text) => text.replace(/\s+/g, " ").trim());
    const first = await navTexts();
    if (first.join("|") !== NAV_LINKS.join("|")) return `1,280 px nav links ${JSON.stringify(first)}, expected ${JSON.stringify(NAV_LINKS)}`;
    if (!(await page.locator('button[aria-label^="Account menu"]').isVisible())) return "1,280 px account menu is not visible";
    if (!(await page.getByRole("link", { name: "Launch Tools" }).isVisible())) return "1,280 px Launch Tools is not visible";
    if (await page.locator('button[aria-label="Open menu"]').isVisible()) return "1,280 px hamburger is visible";
    if (await page.locator('[data-testid="project-nav-chip"]').isVisible()) return "1,280 px project chip is visible (should be 2xl-only)";
    await page.setViewportSize({ width: 1536, height: 900 });
    await page.waitForTimeout(SETTLE_MS);
    const second = await navTexts();
    if (second.join("|") !== NAV_LINKS.join("|")) return `1,536 px nav links ${JSON.stringify(second)}, expected ${JSON.stringify(NAV_LINKS)}`;
    await page.locator('[data-testid="project-nav-chip"]').waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    return null;
  } finally {
    await site.context.close().catch(() => undefined);
  }
}

/** One measure line plus the check that the seeded session's header affordance rendered. */
async function measureWidth(site: PageSite, width: number): Promise<string | null> {
  const { fixture, page } = site;
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(SETTLE_MS);
  const metrics = await readMetrics(page);
  const line = `MEASURE host=${fixture.host} width=${width} scrollWidth=${metrics.docScrollWidth} clientWidth=${metrics.docClientWidth}`;
  console.log(line);
  // Measure mode runs on the unchanged header (md) and may be re-run after the A1 edit (xl). The
  // signed-in header renders either the account menu or the hamburger at every width in both
  // states; requiring one specific control would fail on the other side of the class change.
  const account = await page.locator('button[aria-label^="Account menu"]').isVisible();
  const hamburger = await page.locator('button[aria-label="Open menu"]').isVisible();
  if (!account && !hamburger) return `${line}: seeded session rendered neither the account menu nor the hamburger`;
  return null;
}

/** Measure mode: print every width's scroll/client value; assert only that the fixture rendered. */
async function runMeasure(browser: Browser): Promise<void> {
  await probe.leg("975measure", async () => {
    const widths = [768, 1009, 1280, 1440, 1536];
    const recorded: string[] = [];
    for (const fixture of FIXTURES) {
      const site = await openSite(browser, fixture, widths[widths.length - 1]);
      try {
        await site.page.locator('[data-testid="project-nav-chip"]').waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
        for (const width of widths) {
          const problem = await measureWidth(site, width);
          if (problem !== null) return problem;
          recorded.push(`${fixture.host}@${width}`);
        }
      } finally {
        await site.context.close().catch(() => undefined);
      }
      if (fixture === KERERU) {
        // 375 px is measured on the signed-in library surface; see the 975k375 note.
        const small = await openSite(browser, KERERU, 375, "/projects");
        try {
          const problem = await measureWidth(small, 375);
          if (problem !== null) return problem;
          recorded.push(`${fixture.host}@375`);
        } finally {
          await small.context.close().catch(() => undefined);
        }
      }
    }
    console.log(`MEASURE widths ${recorded.join(" ")}`);
    return null;
  });
}

/** Records every browser leg; a launch failure is a FAIL of each leg, never a skip. */
async function runBrowser(browser: Browser): Promise<void> {
  if (MEASURE) {
    await runMeasure(browser);
    return;
  }
  const only = process.env.HEADERFIT_ONLY ?? "";
  for (const width of [768, 1009, 1280, 1440, 1536]) {
    if (only !== "" && only !== `975w${width}`) continue;
    console.log(`[§8.A EBATT-975] browser leg 975w${width}`);
    await probe.leg(`975w${width}`, async () => {
      const site = await openSite(browser, PLAIN, width);
      try {
        return await assertWidth(site, width);
      } finally {
        await site.context.close().catch(() => undefined);
      }
    });
  }
  for (const width of [375, 768, 1009, 1280, 1440, 1536]) {
    if (only !== "" && only !== `975k${width}`) continue;
    console.log(`[§8.A EBATT-975] browser leg 975k${width}`);
    await probe.leg(`975k${width}`, async () => {
      // 375 px is the operator's branded header measurement on the signed-in library surface; the
      // project detail page has a pre-existing, non-header overflow at 375 px
      // (PackageChecklistRow's `flex shrink-0` badge row), which is outside this spec's two files.
      const site = await openSite(browser, KERERU, width, width === 375 ? "/projects" : undefined);
      try {
        return await assertWidth(site, width);
      } finally {
        await site.context.close().catch(() => undefined);
      }
    });
  }
  if (only === "" || only === "975below") {
    console.log("[§8.A EBATT-975] browser leg 975below");
    await probe.leg("975below", () => legBelow(browser));
  }
  if (only === "" || only === "975above") {
    console.log("[§8.A EBATT-975] browser leg 975above");
    await probe.leg("975above", () => legAbove(browser));
  }
}

/** Launches Chromium once with host rules and visible scrollbars, then runs the requested mode. */
async function launchAndRun(): Promise<void> {
  const chromium = (await import("@playwright/test")).chromium;
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      args: [HOST_RULES, "--disable-dev-shm-usage"],
      ignoreDefaultArgs: ["--hide-scrollbars"],
    });
    await runBrowser(browser);
  } catch (error) {
    const detail = `Chromium launch failed: ${errorText(error)}`;
    // Record every leg the mode owns so the failure is loud and complete, never a silent skip.
    for (const id of MEASURE ? ["975measure"] : [
      "975w768", "975w1009", "975w1280", "975w1440", "975w1536",
      "975k375", "975k768", "975k1009", "975k1280", "975k1440", "975k1536",
      "975below", "975above",
    ]) {
      probe.fail(id, detail);
    }
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

/** The default, browser-free run: preview liveness, seed, HTTP legs, cleanup leg. */
async function runProbe(): Promise<void> {
  const problem = preflight(true);
  if (problem !== null) {
    probe.fail("975seed", problem);
    return;
  }
  try {
    await requirePreview();
    cleanup();
    seed();
    await probe.leg("975seed", async () => seedProblem());
    await probe.leg("975ssr", legSsr);
    await probe.leg("975ssrkereru", legSsrKereru);
    await probe.leg("975css", legCss);
  } catch (error) {
    probe.fail("975seed", `probe setup failed: ${errorText(error)}`);
  } finally {
    try {
      cleanup();
      const leftover = leftoverProblem();
      probe.check("975z", leftover === null, leftover ?? "leftover ra975 rows or a lost shared row");
    } catch (error) {
      probe.fail("975z", `cleanup failed: ${errorText(error)}`);
    }
  }
}

/** `--seed-only`: seed, read back and clean up without any HTTP. */
async function runSeedOnly(): Promise<void> {
  await probe.leg("975seed", async () => {
    const problem = preflight(false);
    if (problem !== null) return problem;
    try {
      seed();
      return seedProblem();
    } finally {
      cleanup();
    }
  });
  try {
    const leftover = leftoverProblem();
    probe.check("975z", leftover === null, leftover ?? "leftover ra975 rows or a lost shared row");
  } catch (error) {
    probe.fail("975z", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-975] seed-only: seeded, read back and cleaned up ${FIXTURES.length} fixture(s)`);
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-975] header fit against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) {
    await runSeedOnly();
    return;
  }
  if (BROWSER || MEASURE) {
    const problem = preflight(true);
    if (problem !== null) {
      probe.fail(MEASURE ? "975measure" : "975w768", problem);
      return;
    }
    try {
      await requirePreview();
      cleanup();
      seed();
      await probe.leg("975seed", async () => seedProblem());
      await launchAndRun();
    } catch (error) {
      probe.fail("975seed", `probe setup failed: ${errorText(error)}`);
    } finally {
      try {
        cleanup();
        const leftover = leftoverProblem();
        probe.check("975z", leftover === null, leftover ?? "leftover ra975 rows or a lost shared row");
      } catch (error) {
        probe.fail("975z", `cleanup failed: ${errorText(error)}`);
      }
    }
    return;
  }
  await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("975seed", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
