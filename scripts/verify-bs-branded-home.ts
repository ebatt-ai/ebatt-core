/**
 * EBATT-895 §8.A Runtime Acceptance — a site whose `brandedHome` setting is on serves its own
 * home page on a real Workers preview (port 8788), while the fixture's `kereru` row (site_settings NULL)
 * and `ebatt.ai` keep today's eBatt page.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-branded-home.ts
 *   npx tsx scripts/verify-bs-branded-home.ts --seed-only   # seed read-back + cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-BH-…` / `FAIL  RA-BH-…`; exit 1 on any FAIL or zero legs):
 *   RA-BH-seed  Both fixture rows read back with their exact site_settings; kereru is NULL.
 *   RA-BH-a     Host ra-bs-home.test, no cookie → 200, one <h1> "RA BS Home Configurator",
 *               the S-2 lede, the tenant logo, the default tool order, no eBatt/speed copy.
 *   RA-BH-b     As a with Cookie ui=legacy, plus no "Why Choose eBatt.ai" (not the Legacy home).
 *   RA-BH-c     Host ra-bs-home-vo.test → 200, its tagline (not S-2), the S-3 sentence, and its
 *               stored tool order hydrogen → ieee.
 *   RA-BH-d     Host kereru.example (D1 site_settings NULL checked first) → 200, the Cosmic
 *               home copy, no branded tool card.
 *   RA-BH-e     Host ebatt.ai → 200, the Cosmic home copy, no branded tool card, no brandedHome.
 *   RA-BH-f     Host ra-bs-home.test, no cookie and ui=legacy → the branded footer with the legal
 *               row (Powered by eBatt, © eBatt Limited, /privacy, /terms), default tool order, no
 *               AGPL/contact/marketing copy and no eBatt.ai wordmark.
 *   RA-BH-g     Host ra-bs-home-vo.test → its footer tool order hydrogen → ieee, naming RA BS Vendor.
 *   RA-BH-h     Host ra-bs-home.test, Cookie ebatt_session → signed-in /projects/{id} is 200 and
 *               ends with the same branded footer (R6 on a signed-in page).
 *   RA-BH-i     Hosts kereru.example and ebatt.ai → today's Footer (AGPL line, info@ebatt.ai),
 *               never the branded footer.
 *   RA-BH-t     Each TITLE_PAGES row on ra-bs-home.test → "{short} | RA BS Home", no eBatt title
 *               or image, og:site_name "RA BS Home", canonical at the tenant origin.
 *   RA-BH-u     Each anonymous TITLE_PAGES row on ebatt.ai and kereru.example → today's title
 *               and its og:image (the default site is unchanged).
 *   RA-BH-cleanup  the finally deleted every ra-bs-home* fixture row.
 *
 * Sprints 2–3 add the footer and page-title legs; Sprint 3 completes TITLE_PAGES for all nine pages.
 * What this does NOT prove: any setting on the fixture's kereru row (scripts/fixtures/test-tenant.sql), or a local KV purge (the
 * fixtures' values are fixed outside the repo and never change between runs). It never
 * self-skips: a missing config, an unmigrated local D1 or a missing kereru row is a FAIL. It
 * seeds only its own ra-bs-home* rows and deletes them in a finally; it calls no write route.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { KERERU_HOST } from "./lib/kereru-host";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const EBATT_HOST = "ebatt.ai";
const HOME_HOST = "ra-bs-home.test";
const HOME_VO_HOST = "ra-bs-home-vo.test";
const DEFAULT_TOOLS = ["dc-system-configurator", "ieee-485-battery-sizing", "hydrogen-venting-calculator"];
const VO_TOOLS = ["hydrogen-venting-calculator", "ieee-485-battery-sizing"];
const S2 = "Engineering calculators for standby battery and DC power systems.";
const VO_TAGLINE = "RA BS probe tagline.";
const S3 = "A quote request made on this site goes to RA BS Vendor.";
const LOGO = 'src="/tenants/kereru/logo.svg"';
/** Copy only today's eBatt home renders; none may reach a branded home (R4). */
const EBATT_ONLY = ["not weeks", "battery quote engine", "data-ebatt-size", "application/ld+json", "landing-bg.png"];
/** S-3 is rendered only for a siteVendorOnly site (fixture 2), never the default fixture. */
const VENDOR_MARKER = "data-site-vendor-sentence";

/** Sprint 2: one signed-in fixture on ra-bs-home, referenced by the /projects/{id} footer leg. */
const USER_ID = "ra895user";
const SESSION_ID = "ra895session";
const PROJECT_ID = "ra895project";
const PERSONAL_ORG = `org_u_${USER_ID}`;
const SESSION_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const HOME_TENANT = "ra-bs-home";
/** S-10/S-11 legal row the branded footer must keep reachable from every page (R6). */
const LEGAL_STRINGS = ["Powered by eBatt", "eBatt Limited", 'href="/privacy"', 'href="/terms"'];
/** Copy the branded footer must omit (PRD §6.2, §12 Q6). */
const FOOTER_OMITTED = ["AGPL", "info@ebatt.ai", "support@ebatt.ai", "/commercial-licence", "eBatt.ai"];

interface TitlePage {
  path: string;
  /** S-12 short title; the branded tab title is `"{short} | RA BS Home"`. */
  short: string;
  /** Today's title on the default sites (§4.7 table), entity-decoded. */
  today: string;
  /** Whether the page declares a canonical (moved to the tenant origin when branded). */
  canonical: boolean;
  /** Whether the page declares an OG image. */
  images: boolean;
  signedIn?: boolean;
}

/** All nine pages of PRD §6.3; Sprint 3 completes the table. */
const TITLE_PAGES: readonly TitlePage[] = [
  {
    path: "/tools/ieee-485-battery-sizing",
    short: "IEEE 485 Battery Sizing Calculator",
    today: "IEEE 485 Battery Sizing Calculator — Free Online Tool | eBatt.ai",
    canonical: true,
    images: true,
  },
  {
    path: "/tools",
    short: "Battery Engineering Calculators",
    today: "Battery Engineering Calculators — IEEE 485 & H2 Venting | eBatt.ai",
    canonical: true,
    images: false,
  },
  {
    path: "/tools/hydrogen-venting-calculator",
    short: "Hydrogen Venting Calculator — EN 50272-2",
    today: "Hydrogen Venting Calculator — EN 50272-2 Compliance | eBatt.ai",
    canonical: true,
    images: true,
  },
  {
    path: "/tools/dc-system-configurator",
    short: "DC System Configurator",
    today: "DC System Configurator — Free Online Tool | eBatt.ai",
    canonical: true,
    images: false,
  },
  {
    path: "/hybrid-calculator",
    short: "Hybrid Energy Calculator",
    today: "Hybrid Energy Calculator | eBatt.ai",
    canonical: false,
    images: false,
  },
  {
    path: "/quotes",
    short: "My Quotes — Quote Requests",
    today: "My Quotes — Quote Requests | eBatt.ai",
    canonical: false,
    images: false,
  },
  {
    path: "/quotes/new",
    short: "New Quote Request",
    today: "New Quote Request | eBatt.ai",
    canonical: false,
    images: false,
  },
  {
    path: "/quotes/22222222-2222-4222-8222-222222222222",
    short: "Quote Details",
    today: "Quote Details | eBatt.ai",
    canonical: false,
    images: false,
  },
  {
    path: `/projects/${PROJECT_ID}`,
    short: "Project",
    today: "Project | eBatt.ai",
    canonical: false,
    images: false,
    signedIn: true,
  },
];

interface Fixture {
  id: string;
  domain: string;
  displayName: string;
  productName: string;
  logoUrl: string | null;
  settings: string;
}

const FIXTURES: readonly Fixture[] = [
  {
    id: "ra-bs-home",
    domain: HOME_HOST,
    displayName: "RA BS Home",
    productName: "RA BS Home Configurator",
    logoUrl: "/tenants/kereru/logo.svg",
    settings: '{"brandedHome":true}',
  },
  {
    id: "ra-bs-home-vo",
    domain: HOME_VO_HOST,
    displayName: "RA BS Vendor",
    productName: "RA BS Vendor Configurator",
    logoUrl: null,
    settings: '{"brandedHome":true,"siteVendorOnly":true,"homeTagline":"RA BS probe tagline.",'
      + '"homeTools":["hydrogen-venting-calculator","ieee-485-battery-sizing"]}',
  },
];

const probe = createProbe("EBATT-895");

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);
const idList = (): string => FIXTURES.map((f) => sqlLit(f.id)).join(", ");

function cleanup(): void {
  // Children before the tenants, all in one deferred-FK transaction (verify-mt-p1b precedent).
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)} OR org_id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};
DELETE FROM tenants WHERE id IN (${idList()});`);
}

function seed(): void {
  cleanup();
  for (const fixture of FIXTURES) {
    const logo = fixture.logoUrl === null ? "NULL" : sqlLit(fixture.logoUrl);
    runSqlite(`INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, logo_url, site_settings)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(fixture.productName)}, ${sqlLit(fixture.domain)},
  ${sqlLit(fixture.displayName)}, ${sqlLit(`${fixture.productName} <ra@${fixture.domain}>`)},
  ${sqlLit(`ra@${fixture.domain}`)}, ${sqlLit(`https://${fixture.domain}`)}, ${sqlLit(fixture.domain)},
  ${sqlLit(fixture.productName)}, ${sqlLit(fixture.domain)}, 1, ${sqlLit(fixture.productName)}, ${logo},
  ${sqlLit(fixture.settings)});`);
  }
  // One signed-in fixture on ra-bs-home: the user, its personal org and owner membership, the
  // session's acting-org choice, and the project row the /projects/{id} gate scopes to it.
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(USER_ID)}, ${sqlLit(`${USER_ID}@${HOME_HOST}`)}, 1, ${sqlLit(HOME_HOST)}, 'business',
  'RA', '895', 'active', ${sqlLit(HOME_TENANT)}, 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(PERSONAL_ORG)}, ${sqlLit(PERSONAL_ORG)}, 'personal', 'Workspace-RA895', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER_ID)}, ${sqlLit(PERSONAL_ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, ${sqlLit(HOME_TENANT)},
  '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${sqlLit(PERSONAL_ORG)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
VALUES (${sqlLit(PROJECT_ID)}, ${sqlLit(HOME_TENANT)}, ${sqlLit(USER_ID)}, 'RA 895 Project', 'battery',
  NULL, 'RA895', datetime('now'), datetime('now'), ${sqlLit(PERSONAL_ORG)});`);
}

/** Fixture rows still present after cleanup; BH-cleanup asserts 0 across tenants, user and project. */
function leftoverCount(): number {
  return count(`SELECT COUNT(*) AS n FROM tenants WHERE id IN (${idList()})`)
    + count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(USER_ID)}`)
    + count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`)
    + count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)}`)
    + count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)}`)
    + count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(USER_ID)}`);
}

/** The pre-handoff message, or null when the local D1 and the generated preview config are ready. */
function preflight(): string | null {
  if (!existsSync(CONFIG_FILE)) {
    return "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first";
  }
  try {
    const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
    if (!column) {
      return "local D1 `tenants` has no site_settings column — run "
        + "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`";
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit("kereru")}`) !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations "
        + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

/** Both fixture rows read back with their exact stored JSON; kereru stays NULL. */
function seedProblem(): string | null {
  for (const fixture of FIXTURES) {
    const stored = rows(`SELECT site_settings FROM tenants WHERE id = ${sqlLit(fixture.id)}`)[0]?.site_settings;
    const actual = stored === null || stored === undefined ? null : String(stored);
    if (actual !== fixture.settings) {
      return `${fixture.id}: site_settings ${String(actual)}, expected ${fixture.settings}`;
    }
  }
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru' AND site_settings IS NULL`) !== 1) {
    return "kereru site_settings is not NULL";
  }
  return null;
}

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host and optional Cookie (WHATWG fetch forbids Host). */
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
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`RA-BH GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

/** The entities the asserted copy can carry (incl. &nbsp;/&mdash;); &amp; is decoded last so it cannot double-decode. */
function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&mdash;/g, "—")
    .replace(/&amp;/g, "&");
}

/** Every <h1>'s text, tags stripped and entities decoded. */
function h1Texts(html: string): string[] {
  return [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)]
    .map((m) => decodeEntities((m[1] ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim());
}

/** `data-home-tool` values in document order (the attribute form, so the RSC payload cannot match). */
function toolSlugs(html: string): string[] {
  return [...html.matchAll(/data-home-tool="([^"]*)"/g)].map((m) => m[1] ?? "");
}

/** The first of `needles` the document contains, or null. */
function firstPresent(html: string, needles: readonly string[]): string | null {
  return needles.find((needle) => html.includes(needle)) ?? null;
}

/** Every <title> text in the document, entity-decoded (streamed metadata can land in <body>). */
function titlesOf(html: string): string[] {
  return [...html.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => decodeEntities(m[1] ?? ""));
}

/** The one <footer> element; RA legs assert inside it so header and page links cannot satisfy them. */
function footerOf(html: string): string | null {
  return /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? null;
}

/** One attribute's value from a raw tag string, or null. */
function attr(tag: string, name: string): string | null {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

/** `<meta>` contents whose name or property is `key`, entity-decoded. */
function metaContents(html: string, key: string): string[] {
  return [...html.matchAll(/<meta\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => attr(tag, "name") === key || attr(tag, "property") === key)
    .map((tag) => decodeEntities(attr(tag, "content") ?? ""));
}

/** `<link>` hrefs whose `rel` token list contains `rel`. */
function linkHrefs(html: string, rel: string): string[] {
  return [...html.matchAll(/<link\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => (attr(tag, "rel") ?? "").split(/\s+/).includes(rel))
    .map((tag) => attr(tag, "href") ?? "");
}

/** `data-footer-tool` values in document order. */
function footerToolSlugs(footer: string): string[] {
  return [...footer.matchAll(/data-footer-tool="([^"]*)"/g)].map((m) => m[1] ?? "");
}

/** The shared branded-footer assertions: marker, legal row, tool order, no eBatt-only copy. */
function brandedFooterProblems(html: string, label: string, tools: readonly string[]): string | null {
  const footer = footerOf(html);
  if (footer === null) return `${label}: no <footer> element`;
  if (!footer.includes("data-branded-footer")) return `${label}: footer is not data-branded-footer`;
  for (const needle of LEGAL_STRINGS) {
    if (!footer.includes(needle)) return `${label}: footer legal row missing ${JSON.stringify(needle)}`;
  }
  const powered = /<a\b[^>]*href="https:\/\/ebatt\.ai"[^>]*>([^<]*)<\/a>/.exec(footer);
  if (powered === null || decodeEntities(powered[1] ?? "").trim() !== "Powered by eBatt") {
    return `${label}: footer has no "Powered by eBatt" link to https://ebatt.ai`;
  }
  const slugs = footerToolSlugs(footer);
  if (slugs.join(",") !== tools.join(",")) {
    return `${label}: data-footer-tool order ${JSON.stringify(slugs)}, expected ${JSON.stringify(tools)}`;
  }
  const omitted = firstPresent(footer, FOOTER_OMITTED);
  if (omitted !== null) return `${label}: eBatt-only footer copy ${JSON.stringify(omitted)} present`;
  return null;
}

/** The shared RA-BH-a assertions: branded h1, lede, logo, tool order, no eBatt copy or S-3. */
function brandedHomeProblems(response: HostResponse, label: string): string | null {
  if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
  const h1 = h1Texts(response.text);
  if (h1.length !== 1 || h1[0] !== "RA BS Home Configurator") {
    return `${label}: h1 ${JSON.stringify(h1)}, expected ["RA BS Home Configurator"]`;
  }
  if (!response.text.includes(S2)) return `${label}: S-2 lede missing`;
  if (!response.text.includes(LOGO)) return `${label}: tenant logo ${LOGO} missing`;
  const slugs = toolSlugs(response.text);
  if (slugs.join(",") !== DEFAULT_TOOLS.join(",")) {
    return `${label}: data-home-tool order ${JSON.stringify(slugs)}, expected ${JSON.stringify(DEFAULT_TOOLS)}`;
  }
  if (response.text.includes(VENDOR_MARKER)) return `${label}: S-3 rendered without siteVendorOnly`;
  const eBatt = firstPresent(response.text, EBATT_ONLY);
  if (eBatt !== null) return `${label}: eBatt-only copy ${JSON.stringify(eBatt)} present`;
  return null;
}

async function legA(): Promise<string | null> {
  return brandedHomeProblems(await getWithHost("/", HOME_HOST), "ra-bs-home.test /");
}

async function legB(): Promise<string | null> {
  const label = "ra-bs-home.test / (ui=legacy)";
  const response = await getWithHost("/", HOME_HOST, "ui=legacy");
  if (response.text.includes("Why Choose eBatt.ai")) return `${label}: rendered the Legacy home`;
  return brandedHomeProblems(response, label);
}

async function legC(): Promise<string | null> {
  const response = await getWithHost("/", HOME_VO_HOST);
  if (response.status !== 200) return `ra-bs-home-vo.test /: HTTP ${response.status}, expected 200`;
  if (!response.text.includes(VO_TAGLINE)) return `ra-bs-home-vo.test /: tagline missing`;
  if (response.text.includes(S2)) return `ra-bs-home-vo.test /: S-2 lede rendered despite a tagline`;
  if (!response.text.includes(S3)) return `ra-bs-home-vo.test /: S-3 sentence missing`;
  const slugs = toolSlugs(response.text);
  if (slugs.join(",") !== VO_TOOLS.join(",")) {
    return `ra-bs-home-vo.test /: data-home-tool order ${JSON.stringify(slugs)}, expected ${JSON.stringify(VO_TOOLS)}`;
  }
  return null;
}

async function legD(): Promise<string | null> {
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru' AND site_settings IS NULL`) !== 1) {
    return "kereru site_settings is not NULL";
  }
  const response = await getWithHost("/", KERERU_HOST);
  if (response.status !== 200) return `${KERERU_HOST} /: HTTP ${response.status}, expected 200`;
  for (const copy of ["battery quote engine", "not weeks"]) {
    if (!response.text.includes(copy)) return `${KERERU_HOST} /: today's copy ${JSON.stringify(copy)} missing`;
  }
  if (response.text.includes("data-home-tool=")) return `${KERERU_HOST} /: rendered a branded tool card`;
  return null;
}

async function legE(): Promise<string | null> {
  const response = await getWithHost("/", EBATT_HOST);
  if (response.status !== 200) return `ebatt.ai /: HTTP ${response.status}, expected 200`;
  for (const copy of ["battery quote engine", "data-ebatt-size"]) {
    if (!response.text.includes(copy)) return `ebatt.ai /: today's copy ${JSON.stringify(copy)} missing`;
  }
  if (response.text.includes("data-home-tool=")) return `ebatt.ai /: rendered a branded tool card`;
  if (response.text.includes("brandedHome")) return `ebatt.ai /: body carries brandedHome`;
  return null;
}

async function legF(): Promise<string | null> {
  for (const cookie of [undefined, "ui=legacy"]) {
    const label = `ra-bs-home.test /${cookie === undefined ? "" : ` (${cookie})`}`;
    const response = await getWithHost("/", HOME_HOST, cookie);
    if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
    const problem = brandedFooterProblems(response.text, label, DEFAULT_TOOLS);
    if (problem !== null) return problem;
  }
  return null;
}

async function legG(): Promise<string | null> {
  const label = "ra-bs-home-vo.test /";
  const response = await getWithHost("/", HOME_VO_HOST);
  if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
  const footer = footerOf(response.text);
  if (footer === null) return `${label}: no <footer> element`;
  if (!footer.includes("RA BS Vendor")) return `${label}: footer does not name RA BS Vendor`;
  return brandedFooterProblems(response.text, label, VO_TOOLS);
}

async function legH(): Promise<string | null> {
  const label = `ra-bs-home.test /projects/${PROJECT_ID}`;
  const response = await getWithHost(`/projects/${PROJECT_ID}`, HOME_HOST, SESSION_COOKIE);
  if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200 (not 307/404)`;
  return brandedFooterProblems(response.text, label, DEFAULT_TOOLS);
}

async function legI(): Promise<string | null> {
  for (const host of [KERERU_HOST, EBATT_HOST]) {
    const label = `${host} /`;
    const response = await getWithHost("/", host);
    if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
    const footer = footerOf(response.text);
    if (footer === null) return `${label}: no <footer> element`;
    if (footer.includes("data-branded-footer")) return `${label}: rendered the branded footer`;
    for (const needle of ["The engineering core is", ">open source</a> under the AGPL.", "info@ebatt.ai"]) {
      if (!footer.includes(needle)) return `${label}: today's footer copy ${JSON.stringify(needle)} missing`;
    }
  }
  return null;
}

async function legT(): Promise<string | null> {
  for (const page of TITLE_PAGES) {
    const label = `ra-bs-home.test ${page.path}`;
    const response = await getWithHost(page.path, HOME_HOST, page.signedIn ? SESSION_COOKIE : undefined);
    if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
    const expected = `${page.short} | RA BS Home`;
    const titles = titlesOf(response.text);
    if (!titles.includes(expected)) {
      return `${label}: titles ${JSON.stringify(titles)} missing ${JSON.stringify(expected)}`;
    }
    const eBattTitle = titles.find((title) => title.includes("eBatt"));
    if (eBattTitle !== undefined) return `${label}: eBatt title ${JSON.stringify(eBattTitle)} present`;
    const siteName = metaContents(response.text, "og:site_name");
    if (siteName.join(",") !== "RA BS Home") {
      return `${label}: og:site_name ${JSON.stringify(siteName)}, expected ["RA BS Home"]`;
    }
    const images = [...metaContents(response.text, "og:image"), ...metaContents(response.text, "twitter:image")];
    if (images.length !== 0) return `${label}: card image ${JSON.stringify(images)} present`;
    if (page.canonical) {
      const expectedCanon = `https://ra-bs-home.test${page.path}`;
      const canonical = linkHrefs(response.text, "canonical");
      if (canonical.length !== 1 || canonical[0] !== expectedCanon) {
        return `${label}: canonical ${JSON.stringify(canonical)}, expected ${JSON.stringify([expectedCanon])}`;
      }
    }
  }
  return null;
}

async function legU(): Promise<string | null> {
  for (const host of [EBATT_HOST, KERERU_HOST]) {
    for (const page of TITLE_PAGES.filter((row) => !row.signedIn)) {
      const label = `${host} ${page.path}`;
      const response = await getWithHost(page.path, host);
      if (response.status !== 200) return `${label}: HTTP ${response.status}, expected 200`;
      const titles = titlesOf(response.text);
      if (!titles.includes(page.today)) {
        return `${label}: titles ${JSON.stringify(titles)} missing today's ${JSON.stringify(page.today)}`;
      }
      if (page.images && metaContents(response.text, "og:image").length === 0) {
        return `${label}: og:image missing`;
      }
    }
  }
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("BH-seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      return seedProblem();
    } finally {
      cleanup();
    }
  });
  try {
    probe.check("BH-cleanup", leftoverCount() === 0, "leftover ra-bs-home* fixture rows");
  } catch (error) {
    probe.fail("BH-cleanup", `could not verify cleanup: ${errorText(error)}`);
  }
  console.log(`[§8.A EBATT-895] seed-only: seeded, read back and cleaned up ${FIXTURES.length} tenant row(s)`);
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  if (problem !== null) {
    probe.fail("BH-setup", problem);
    return;
  }
  try {
    // One bounded hostless request: a preview that is not up fails here, not inside a host leg.
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-895 preview liveness" });
    if (ready.status !== 200) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    cleanup();
    seed();
    await probe.leg("BH-seed", async () => seedProblem());
    await probe.leg("BH-a", legA);
    await probe.leg("BH-b", legB);
    await probe.leg("BH-c", legC);
    await probe.leg("BH-d", legD);
    await probe.leg("BH-e", legE);
    await probe.leg("BH-f", legF);
    await probe.leg("BH-g", legG);
    await probe.leg("BH-h", legH);
    await probe.leg("BH-i", legI);
    await probe.leg("BH-t", legT);
    await probe.leg("BH-u", legU);
  } catch (error) {
    probe.fail("BH-setup", errorText(error));
  } finally {
    try {
      cleanup();
      probe.check("BH-cleanup", leftoverCount() === 0, "leftover ra-bs-home* fixture rows");
    } catch (error) {
      probe.fail("BH-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-895] branded home against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("BH-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
