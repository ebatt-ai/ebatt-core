/**
 * EBATT-873 §8.A Runtime Acceptance — the B1 remainder: buyer identity on the invitation payload,
 * the issuer's name on the transmittal inbox, and the RFQ form's contact-detail warning.
 *
 * Browser-free, single mode. Runs against a real opennext/workerd preview whose local D1 is
 * migrated through `0116_quote-buyer-identity.sql`:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local                              # routes-stripped preview on 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-873-buyer-identity-remainder
 *   npx tsx scripts/verify-ebatt-873-buyer-identity-remainder.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-873x` / `FAIL  RA-873x`; exit 1 on any FAIL or on zero legs):
 *   RA-873a  an invited seller's GET /api/v1/rfq-invitations carries the stored buyerName/buyerCompany.
 *   RA-873b  that body carries no buyer email, user id or contact key; a legacy invitation reads null.
 *   RA-873c  a manufacturer's GET /api/v1/manufacturer/transmittals shows the issuer name + company,
 *            and no `issuedBy` key survives on any item.
 *   RA-873d  a company-only issuer reads its company; no issuer email or id and no `undefined` leak.
 *   RA-873e  findContactDetail flags the fixtures and clears the clean ones; NewQuoteClient.tsx
 *            renders the warning block and the uploaded-file sentence.
 *   RA-873f  a transmittal issued before ISSUER_NAME_SHOWN_FROM reads "Name not given", with no
 *            issuer name, company, email or id in the body (amendment 4).
 *
 * Browser legs (opt-in `P02_BROWSER=1`; the runtime shards have no Chromium):
 *   RA-873B1  /quotes/new with an email in the title warns and keeps submit enabled.
 *   RA-873B2  clearing the title clears it; a phone in the requirements shows the phone variant.
 *   RA-873B3  a draft's detail page shows the P01 notice exactly once and no transmittal notice.
 *
 * Never self-skips: a missing preview, session, migrated column or fixture is a FAIL. It seeds only
 * its own rows (every address is under `.invalid`) and deletes them in a `finally`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";
import { ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS } from "../src/lib/comms/transmittal-queries";
import { findContactDetail } from "../src/lib/quotes/contact-detect";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER = process.env.P02_BROWSER === "1";
const HTTP_OK = 200;

const BUYER_ID = "u_ebatt873_buyer";
const BUYER_EMAIL = "ada@buyer873.invalid";
const BUYER_ORG = "org_ebatt873_buyer";
const BUYER_SESSION = "sess_ebatt873_buyer";
const SELLER_ID = "u_ebatt873_seller";
const SELLER_EMAIL = "seller@ebatt873.invalid";
const SELLER_ORG = "org_ebatt873_seller";
const SELLER_SESSION = "sess_ebatt873_seller";
const MFR_ID = 873001;
const MFR_USER = "mu_ebatt873";
const MFR_SESSION = "ms_ebatt873";
const RFQ_ID = "873e0000-0000-4000-8000-000000000001";
const LEGACY_RFQ_ID = "873e0000-0000-4000-8000-000000000002";
const DRAFT_RFQ_ID = "873e0000-0000-4000-8000-000000000003";
const PROJECT_ID = "873p0000-0000-4000-8000-000000000001";
const BUYER_NAME = "Ada Lovelace";
const BUYER_COMPANY = "Analytical Engines Ltd";
const PERSON_ISSUER_ID = "u_ebatt873_issuer";
const PERSON_ISSUER_EMAIL = "grace@issuer873.invalid";
const COMPANY_ISSUER_ID = "u_ebatt873_company";
const COMPANY_ISSUER_EMAIL = "co@issuer873.invalid";
const OLD_ISSUER_ID = "u_ebatt873_old";
const OLD_ISSUER_EMAIL = "old@issuer873.invalid";
const TX_PERSON = "tx_ebatt873_person";
const TX_COMPANY = "tx_ebatt873_company";
const TX_OLD = "tx_ebatt873_old";
const CUTOFF = ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS;
const P01_NOTICE =
  "Recipients may see your name and company. We do not show them your email, phone or address unless you accept their quote.";
/** The stable start of the notice, used to locate the paragraph it is appended to. */
const P01_NOTICE_LOCATOR = "Recipients may see your name and company.";
const TRANSMITTAL_NOTICE = "The recipient will see your name and company.";
const TITLE_PLACEHOLDER = "e.g., 48V VRLA Battery Pack for Substation";
const REQUIREMENTS_PLACEHOLDER =
  "Describe any specific requirements: compliance standards, operating environment, certifications needed...";
const FORBIDDEN_BUYER_KEYS = /"(buyerEmail|buyerPhone|buyerAddress|userId)"\s*:/;
const FORBIDDEN_ISSUED_BY = /"(?:issuedBy)"\s*:/;
const ISSUER_SECRETS = [
  PERSON_ISSUER_EMAIL,
  COMPANY_ISSUER_EMAIL,
  OLD_ISSUER_EMAIL,
  PERSON_ISSUER_ID,
  COMPANY_ISSUER_ID,
  OLD_ISSUER_ID,
];
const OLD_ISSUER_WORDS = ["Old Timer", "Legacy Works"];

const probe = createProbe("EBATT-873");

interface Json {
  result?: {
    invitations?: Array<{ rfq?: { id?: string; buyerName?: string | null; buyerCompany?: string | null } }>;
    transmittals?: Array<{ id?: string; issuedByName?: string; issuedBy?: string }>;
  } | null;
}

interface Resp {
  status: number;
  text: string;
  json: Json | null;
}

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

/** One request with the named session cookie. */
async function call(path: string, cookieName: string, sessionId: string): Promise<Resp> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: `${cookieName}=${sessionId}`, accept: "application/json" } },
    { retries: 0, label: `ebatt-873 GET ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM transmittal_acks WHERE recipient_id IN (${sqlLit("rec_ebatt873_person")}, ${sqlLit("rec_ebatt873_company")}, ${sqlLit("rec_ebatt873_old")});
DELETE FROM transmittal_recipients WHERE id IN (${sqlLit("rec_ebatt873_person")}, ${sqlLit("rec_ebatt873_company")}, ${sqlLit("rec_ebatt873_old")});
DELETE FROM transmittals WHERE id IN (${sqlLit(TX_PERSON)}, ${sqlLit(TX_COMPANY)}, ${sqlLit(TX_OLD)});
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM rfq_invitations WHERE id IN (${sqlLit("inv_ebatt873_snapshot")}, ${sqlLit("inv_ebatt873_legacy")});
DELETE FROM quote_requests WHERE id IN (${sqlLit(RFQ_ID)}, ${sqlLit(LEGACY_RFQ_ID)}, ${sqlLit(DRAFT_RFQ_ID)});
DELETE FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION)} OR manufacturer_user_id = ${sqlLit(MFR_USER)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MFR_ID)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)})
   OR org_id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(BUYER_SESSION)}, ${sqlLit(SELLER_SESSION)})
   OR user_id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});
DELETE FROM organisations WHERE id IN (${sqlLit(BUYER_ORG)}, ${sqlLit(SELLER_ORG)});
DELETE FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)}, ${sqlLit(PERSON_ISSUER_ID)},
  ${sqlLit(COMPANY_ISSUER_ID)}, ${sqlLit(OLD_ISSUER_ID)});`);
}

/** Seeds the buyer/seller/manufacturer sessions, two invitations, a draft and three transmittals. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'buyer873.invalid', 'business', 'Ada', 'Lovelace',
   ${sqlLit(BUYER_COMPANY)}, 'active', 'ebatt', 'user'),
  (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_EMAIL)}, 1, 'ebatt873.invalid', 'business', 'RA', '873',
   NULL, 'active', 'ebatt', 'user'),
  (${sqlLit(PERSON_ISSUER_ID)}, ${sqlLit(PERSON_ISSUER_EMAIL)}, 1, 'issuer873.invalid', 'business',
   'Grace', 'Hopper', 'Compiler Works Ltd', 'active', 'ebatt', 'user'),
  (${sqlLit(COMPANY_ISSUER_ID)}, ${sqlLit(COMPANY_ISSUER_EMAIL)}, 1, 'issuer873.invalid', 'business',
   NULL, NULL, 'Company Only Ltd', 'active', 'ebatt', 'user'),
  (${sqlLit(OLD_ISSUER_ID)}, ${sqlLit(OLD_ISSUER_EMAIL)}, 1, 'issuer873.invalid', 'business',
   'Old', 'Timer', 'Legacy Works', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES
  (${sqlLit(BUYER_ORG)}, 'ebatt-873-buyer', 'business', 'EBATT-873 buyer org'),
  (${sqlLit(SELLER_ORG)}, 'ebatt-873-seller', 'business', 'EBATT-873 seller org');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SELLER_SESSION)}, ${sqlLit(SELLER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(SELLER_ORG)}),
  (${sqlLit(BUYER_SESSION)}, ${sqlLit(BUYER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(BUYER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_ID)}, 'EBATT-873 manufacturer', 'NZ');
INSERT INTO manufacturer_users (id, manufacturer_id, email, role, account_status)
VALUES (${sqlLit(MFR_USER)}, ${sqlInt(MFR_ID)}, '873mfr@ebatt873.invalid', 'sales_rep', 'active');
INSERT INTO manufacturer_sessions
  (id, manufacturer_user_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(MFR_SESSION)}, ${sqlLit(MFR_USER)}, 4102444800, 1767225600, 1);
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, org_id, delivery_country,
   buyer_name, buyer_company)
VALUES
  (${sqlLit(RFQ_ID)}, ${sqlLit(BUYER_ID)}, 'EBATT-873 invited RFQ', 'manual', 1, 'submitted',
   ${sqlLit(BUYER_ORG)}, 'NZ', ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)}),
  (${sqlLit(LEGACY_RFQ_ID)}, ${sqlLit(BUYER_ID)}, 'EBATT-873 legacy RFQ', 'manual', 1, 'submitted',
   ${sqlLit(BUYER_ORG)}, 'NZ', NULL, NULL),
  (${sqlLit(DRAFT_RFQ_ID)}, ${sqlLit(BUYER_ID)}, 'EBATT-873 draft RFQ', 'manual', 1, 'draft',
   ${sqlLit(BUYER_ORG)}, 'NZ', ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)});
INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
VALUES
  (${sqlLit("inv_ebatt873_snapshot")}, ${sqlLit(RFQ_ID)}, ${sqlLit(SELLER_ORG)}, 'prime',
   'site_owner', 'pending'),
  (${sqlLit("inv_ebatt873_legacy")}, ${sqlLit(LEGACY_RFQ_ID)}, ${sqlLit(SELLER_ORG)}, 'prime',
   'site_owner', 'pending');
INSERT INTO project_contexts (id, user_id, name)
VALUES (${sqlLit(PROJECT_ID)}, ${sqlLit(BUYER_ID)}, 'EBATT-873 RA project');
INSERT INTO transmittals
  (id, project_id, transmittal_no, subject, purpose_code, issued_at, issued_by)
VALUES
  (${sqlLit(TX_PERSON)}, ${sqlLit(PROJECT_ID)}, 'T-873-1', 'EBATT-873 person issuer', 'IFR',
   ${sqlInt(CUTOFF + 3600)}, ${sqlLit(PERSON_ISSUER_ID)}),
  (${sqlLit(TX_COMPANY)}, ${sqlLit(PROJECT_ID)}, 'T-873-2', 'EBATT-873 company issuer', 'IFR',
   ${sqlInt(CUTOFF + 7200)}, ${sqlLit(COMPANY_ISSUER_ID)}),
  (${sqlLit(TX_OLD)}, ${sqlLit(PROJECT_ID)}, 'T-873-3', 'EBATT-873 old issuer', 'IFR',
   ${sqlInt(CUTOFF - 60)}, ${sqlLit(OLD_ISSUER_ID)});
INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method)
VALUES
  (${sqlLit("rec_ebatt873_person")}, ${sqlLit(TX_PERSON)}, '873001', 'PORTAL'),
  (${sqlLit("rec_ebatt873_company")}, ${sqlLit(TX_COMPANY)}, '873001', 'PORTAL'),
  (${sqlLit("rec_ebatt873_old")}, ${sqlLit(TX_OLD)}, '873001', 'PORTAL');
INSERT INTO transmittal_acks (id, recipient_id, ack_status)
VALUES
  (${sqlLit("ack_ebatt873_person")}, ${sqlLit("rec_ebatt873_person")}, 'PENDING'),
  (${sqlLit("ack_ebatt873_company")}, ${sqlLit("rec_ebatt873_company")}, 'PENDING'),
  (${sqlLit("ack_ebatt873_old")}, ${sqlLit("rec_ebatt873_old")}, 'PENDING');`);
}

/** Null when local D1 holds 0116's two columns, else a detail naming what to apply. */
function preflight(): string | null {
  try {
    const columns = runSqlite(
      `SELECT name AS name FROM pragma_table_info('quote_requests')
        WHERE name IN ('buyer_name', 'buyer_company') ORDER BY name`,
    ).map((row) => String(row.name));
    if (columns.length !== 2) {
      return `quote_requests lacks ${columns.length}/2 identity columns — apply migration 0116 to local D1`;
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

// --- Legs ---

function seededConflict(seedError: string | null): string | null {
  return seedError === null ? null : `seed() failed: ${seedError}`;
}

async function invitationLeg(): Promise<LegVerdict> {
  const res = await call("/api/v1/rfq-invitations", SESSION_CONFIG.COOKIE_NAME, SELLER_SESSION);
  if (res.status !== HTTP_OK) return `invitations GET ${res.status}`;
  const item = res.json?.result?.invitations?.find((i) => i.rfq?.id === RFQ_ID);
  if (!item) return `no invitation for RFQ ${RFQ_ID}`;
  if (item.rfq?.buyerName !== BUYER_NAME) return `buyerName ${JSON.stringify(item.rfq?.buyerName)}`;
  if (item.rfq?.buyerCompany !== BUYER_COMPANY) return `buyerCompany ${JSON.stringify(item.rfq?.buyerCompany)}`;
  return null;
}

async function invitationPrivacyLeg(): Promise<LegVerdict> {
  const res = await call("/api/v1/rfq-invitations", SESSION_CONFIG.COOKIE_NAME, SELLER_SESSION);
  if (res.status !== HTTP_OK) return `invitations GET ${res.status}`;
  if (res.text.includes(BUYER_EMAIL)) return "body contains the buyer email";
  if (res.text.includes(BUYER_ID)) return "body contains the buyer user id";
  if (FORBIDDEN_BUYER_KEYS.test(res.text)) return "body carries a buyerEmail/buyerPhone/buyerAddress/userId key";
  const legacy = res.json?.result?.invitations?.find((i) => i.rfq?.id === LEGACY_RFQ_ID);
  if (!legacy) return `no legacy invitation for ${LEGACY_RFQ_ID}`;
  if (legacy.rfq?.buyerName !== null) return `legacy buyerName ${JSON.stringify(legacy.rfq?.buyerName)}`;
  if (legacy.rfq?.buyerCompany !== null) return `legacy buyerCompany ${JSON.stringify(legacy.rfq?.buyerCompany)}`;
  return null;
}

async function transmittals(): Promise<Resp> {
  return call("/api/v1/manufacturer/transmittals", MFR_SESSION_CONFIG.COOKIE_NAME, MFR_SESSION);
}

async function transmittalIssuerLeg(): Promise<LegVerdict> {
  const res = await transmittals();
  if (res.status !== HTTP_OK) return `transmittals GET ${res.status}`;
  const item = res.json?.result?.transmittals?.find((t) => t.id === TX_PERSON);
  if (!item) return `no transmittal ${TX_PERSON}`;
  if (item.issuedByName !== "Grace Hopper (Compiler Works Ltd)") {
    return `issuedByName ${JSON.stringify(item.issuedByName)}`;
  }
  if ((res.json?.result?.transmittals ?? []).some((t) => Object.prototype.hasOwnProperty.call(t, "issuedBy"))) {
    return "a transmittal item still has an issuedBy own property";
  }
  if (FORBIDDEN_ISSUED_BY.test(res.text)) return "body still carries an issuedBy key";
  return null;
}

async function transmittalPrivacyLeg(): Promise<LegVerdict> {
  const res = await transmittals();
  if (res.status !== HTTP_OK) return `transmittals GET ${res.status}`;
  const item = res.json?.result?.transmittals?.find((t) => t.id === TX_COMPANY);
  if (!item) return `no transmittal ${TX_COMPANY}`;
  if (item.issuedByName !== "Company Only Ltd") return `issuedByName ${JSON.stringify(item.issuedByName)}`;
  for (const secret of ISSUER_SECRETS) {
    if (res.text.includes(secret)) return `body contains an issuer email or id`;
  }
  if (res.text.includes("undefined")) return "body contains the literal undefined";
  for (const t of res.json?.result?.transmittals ?? []) {
    const name = t.issuedByName ?? "";
    if (name.trim() === "") return `an item has an empty issuedByName`;
    if (name.startsWith("u_") || name.startsWith("mu_")) return `an item renders an id: ${name}`;
  }
  return null;
}

/** The detector's pinned positives/negatives, plus the deployed source wiring. */
function detectorLeg(): LegVerdict {
  const positives: Array<[string, "email" | "phone"]> = [
    ["mail ada@example.com", "email"],
    ["call +64 21 123 4567", "phone"],
    ["021 123 4567", "phone"],
    ["(04) 555 1234", "phone"],
    ["555-1234", "phone"],
  ];
  for (const [text, kind] of positives) {
    if (findContactDetail(text) !== kind) return `findContactDetail(${JSON.stringify(text)}) !== ${kind}`;
  }
  for (const text of ["48V VRLA battery", "200 Ah capacity", "quantity 48-200", "2026-12-03 delivery", ""]) {
    if (findContactDetail(text) !== null) return `findContactDetail(${JSON.stringify(text)}) !== null`;
  }
  const source = readFileSync(join(process.cwd(), "src/components/quotes/NewQuoteClient.tsx"), "utf-8")
    .replace(/\s+/g, " ");
  if (!source.includes('data-testid="contact-detail-warning"')) return "NewQuoteClient.tsx lacks the warning testid";
  if (!source.includes("We do not check uploaded files")) return "NewQuoteClient.tsx lacks the uploaded-file sentence";
  return null;
}

async function oldIssuerLeg(): Promise<LegVerdict> {
  const res = await transmittals();
  if (res.status !== HTTP_OK) return `transmittals GET ${res.status}`;
  const item = res.json?.result?.transmittals?.find((t) => t.id === TX_OLD);
  if (!item) return `no transmittal ${TX_OLD}`;
  if (item.issuedByName !== "Name not given") return `issuedByName ${JSON.stringify(item.issuedByName)}`;
  if (res.text.includes(OLD_ISSUER_EMAIL) || res.text.includes(OLD_ISSUER_ID)) {
    return "body contains the pre-cutoff issuer's email or id";
  }
  for (const word of OLD_ISSUER_WORDS) {
    if (res.text.includes(word)) return `body contains the pre-cutoff issuer's name/company`;
  }
  return null;
}

// --- Browser legs (opt-in) ---

async function browserLegs(): Promise<void> {
  type Page = import("@playwright/test").Page;
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: BUYER_SESSION, url: BASE_URL }]);

    await probe.leg("873B1", async () => {
      const page = await context.newPage();
      await page.goto("/quotes/new");
      await page.getByPlaceholder(TITLE_PLACEHOLDER).fill("Email ada@example.com about this RFQ");
      const warning = page.getByTestId("contact-detail-warning");
      await warning.waitFor({ state: "visible", timeout: 15_000 });
      const text = await warning.innerText();
      if (!text.includes("an email address")) return `warning lacks the email kind: ${JSON.stringify(text)}`;
      if (!text.includes("We do not check uploaded files")) return "warning lacks the uploaded-file sentence";
      if (!(await page.getByRole("button", { name: "Create Quote Request" }).isEnabled())) {
        return "submit button is disabled";
      }
      return null;
    });

    await probe.leg("873B2", async () => {
      const page = await context.newPage();
      await page.goto("/quotes/new");
      const title = page.getByPlaceholder(TITLE_PLACEHOLDER);
      const warning = page.getByTestId("contact-detail-warning");
      await title.fill("Email ada@example.com about this RFQ");
      await warning.waitFor({ state: "visible", timeout: 15_000 });
      await title.fill("");
      await warning.waitFor({ state: "detached", timeout: 15_000 });
      await page.getByPlaceholder(REQUIREMENTS_PLACEHOLDER).fill("call 021 123 4567");
      await warning.waitFor({ state: "visible", timeout: 15_000 });
      const text = await warning.innerText();
      return text.includes("a phone number") ? null : `warning lacks the phone kind: ${JSON.stringify(text)}`;
    });

    await probe.leg("873B3", async () => {
      const page = await context.newPage();
      await page.goto(`/quotes/${DRAFT_RFQ_ID}`);
      // The notice is appended to the submit-copy paragraph, so match the containing paragraph by
      // a stable substring rather than the exact standalone sentence (RA-873B3 repair).
      const noticeParagraphs = page.locator("p", { hasText: P01_NOTICE_LOCATOR });
      await noticeParagraphs
        .first()
        .waitFor({ state: "visible", timeout: 15_000 });
      const notices = await noticeParagraphs.count();
      if (notices !== 1) return `P01 notice appears in ${notices} paragraphs`;
      const paragraph = (await noticeParagraphs.first().innerText()).replace(/\s+/g, " ").trim();
      if (!paragraph.includes(P01_NOTICE)) {
        return `P01 paragraph lacks the full notice: ${JSON.stringify(paragraph)}`;
      }
      const transmittalNotices = await page.locator("p", { hasText: TRANSMITTAL_NOTICE }).count();
      if (transmittalNotices !== 0) return `transmittal notice appears ${transmittalNotices} times`;
      return null;
    });
  } finally {
    await browser.close();
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("873seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const snapshot = runSqlite(
        `SELECT buyer_name AS name, buyer_company AS company FROM quote_requests WHERE id = ${sqlLit(RFQ_ID)}`,
      )[0];
      if (snapshot?.name !== BUYER_NAME || snapshot?.company !== BUYER_COMPANY) {
        return "RFQ-1 snapshot did not read back";
      }
      const legacy = runSqlite(
        `SELECT buyer_name AS name, buyer_company AS company FROM quote_requests WHERE id = ${sqlLit(LEGACY_RFQ_ID)}`,
      )[0];
      if (legacy?.name !== null || legacy?.company !== null) return "legacy RFQ is not null/null";
      const tx = Number(
        runSqlite(`SELECT COUNT(*) AS n FROM transmittals WHERE project_id = ${sqlLit(PROJECT_ID)}`)[0]?.n,
      );
      if (tx !== 3) return `${tx} transmittal(s), expected 3`;
      const seller = runSqlite(
        `SELECT acting_org_id AS org FROM user_sessions WHERE id = ${sqlLit(SELLER_SESSION)}`,
      )[0];
      if (seller?.org !== SELLER_ORG) return `seller acting org ${String(seller?.org)}`;
      return null;
    } finally {
      cleanup();
    }
  });
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError: string | null = problem;
  if (problem === null) {
    try {
      seed();
    } catch (err) {
      seedError = errorText(err);
    }
  }

  try {
    await probe.leg("873a", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? invitationLeg() : Promise.resolve(conflict);
    });
    await probe.leg("873b", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? invitationPrivacyLeg() : Promise.resolve(conflict);
    });
    await probe.leg("873c", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? transmittalIssuerLeg() : Promise.resolve(conflict);
    });
    await probe.leg("873d", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? transmittalPrivacyLeg() : Promise.resolve(conflict);
    });
    await probe.leg("873e", () => Promise.resolve(seededConflict(seedError) ?? detectorLeg()));
    await probe.leg("873f", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? oldIssuerLeg() : Promise.resolve(conflict);
    });
    if (BROWSER) await browserLegs();
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[EBATT-873] cleanup failed: ${errorText(err)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-873 buyer identity remainder against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-ebatt-873-buyer-identity-remainder(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("873main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
