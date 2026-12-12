/**
 * EBATT-866 §8.A Runtime Acceptance — the buyer's public identity reaches the manufacturer and
 * seller surfaces, and never a contact detail.
 *
 * Browser-free, single mode. Runs against a real opennext/workerd preview whose local D1 is
 * migrated through `0116_quote-buyer-identity.sql`:
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local                              # routes-stripped preview on 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-866-buyer-identity
 *   npx tsx scripts/verify-ebatt-866-buyer-identity.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-866x` / `FAIL  RA-866x`; exit 1 on any FAIL or on zero legs):
 *   RA-866a  two seeded manufacturers GET the same RFQ with their own `ebatt_mfr_session`; both
 *            return 200 with `buyerName` / `buyerCompany` from the stored snapshot.
 *   RA-866b  neither response body contains the buyer's email or user id, nor a
 *            buyerEmail/buyerPhone/buyerAddress/userId key.
 *   RA-866c  an invited seller's `GET /api/v1/quotes/from-rfq` returns the same snapshot, with no
 *            buyer email or user id in the body.
 *   RA-866d  the seller's `q_` quote view returns the same snapshot, with no buyer email or user id.
 *   RA-866e  `buildVendorRfqEmail` for both arms carries name+company in subject/text/html and no
 *            contact detail; a null name falls back to `New battery RFQ: …` and `Buyer: Name not given`.
 *   RA-866f  a legacy RFQ with both columns NULL reads `null` / `null` for manufacturer A.
 *
 * Never self-skips: a missing preview, session, migrated column or fixture is a FAIL. It seeds only
 * its own rows (every address is under `.invalid`) and deletes them in a `finally`.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";
import { buildVendorRfqEmail, type RfqRecipientArm } from "../src/lib/quotes/vendor-notify";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SEED_ONLY = process.argv.includes("--seed-only");
const HTTP_OK = 200;

const BUYER_ID = "u_ebatt866_buyer";
const BUYER_EMAIL = "ada@buyer866.invalid";
const BUYER_ORG = "org_ebatt866_buyer";
const SELLER_ID = "u_ebatt866_seller";
const SELLER_EMAIL = "seller@ebatt866.invalid";
const SELLER_ORG = "org_ebatt866_seller";
const SELLER_SESSION = "sess_ebatt866_seller";
const MFR_A = 866001;
const MFR_B = 866002;
const MFR_USER_A = "mu_ebatt866_a";
const MFR_USER_B = "mu_ebatt866_b";
const MFR_SESSION_A = "ms_ebatt866_a";
const MFR_SESSION_B = "ms_ebatt866_b";
const RFQ_ID = "866e0000-0000-4000-8000-000000000001";
const LEGACY_RFQ_ID = "866e0000-0000-4000-8000-000000000002";
const QUOTE_ID = "q_ebatt866identity";
const TITLE = "EBATT-866 buyer identity RFQ";
const BUYER_NAME = "Ada Lovelace";
const BUYER_COMPANY = "Analytical Engines Ltd";
const MFR_A_NAME = "EBATT-866 manufacturer A";
const MFR_B_NAME = "EBATT-866 manufacturer B";
const FORBIDDEN_LITERALS = [BUYER_EMAIL, BUYER_ID];
const FORBIDDEN_KEYS = /"(buyerEmail|buyerPhone|buyerAddress|userId)"\s*:/;

const probe = createProbe("EBATT-866");

interface Json {
  success?: boolean;
  result?: {
    rfq?: { buyerName?: string | null; buyerCompany?: string | null };
    quote?: { buyerName?: string | null; buyerCompany?: string | null };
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
    { retries: 0, label: `ebatt-866 GET ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

/** A scalar detail that never carries a response body (RA-866b/c/d). */
function forbiddenToken(text: string): string | null {
  for (const literal of FORBIDDEN_LITERALS) {
    if (text.includes(literal)) return `body contains ${literal === BUYER_EMAIL ? "the buyer email" : "the buyer user id"}`;
  }
  if (FORBIDDEN_KEYS.test(text)) return "body carries a buyerEmail/buyerPhone/buyerAddress/userId key";
  return null;
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_lines WHERE quote_id = ${sqlLit(QUOTE_ID)};
DELETE FROM quotes WHERE id = ${sqlLit(QUOTE_ID)};
DELETE FROM rfq_invitations WHERE rfq_id IN (${sqlLit(RFQ_ID)}, ${sqlLit(LEGACY_RFQ_ID)})
   OR invitee_org_id = ${sqlLit(SELLER_ORG)};
DELETE FROM quote_request_manufacturers
 WHERE quote_request_id IN (${sqlLit(RFQ_ID)}, ${sqlLit(LEGACY_RFQ_ID)});
DELETE FROM quote_requests WHERE id IN (${sqlLit(RFQ_ID)}, ${sqlLit(LEGACY_RFQ_ID)});
DELETE FROM manufacturer_sessions
 WHERE id IN (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_SESSION_B)})
    OR manufacturer_user_id IN (${sqlLit(MFR_USER_A)}, ${sqlLit(MFR_USER_B)});
DELETE FROM manufacturer_users WHERE id IN (${sqlLit(MFR_USER_A)}, ${sqlLit(MFR_USER_B)});
DELETE FROM manufacturers WHERE id IN (${sqlInt(MFR_A)}, ${sqlInt(MFR_B)})
   OR name IN (${sqlLit(MFR_A_NAME)}, ${sqlLit(MFR_B_NAME)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(SELLER_ID)}, ${sqlLit(BUYER_ID)})
   OR org_id IN (${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)});
DELETE FROM organisations WHERE id IN (${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)});
DELETE FROM user_sessions WHERE id = ${sqlLit(SELLER_SESSION)} OR user_id IN (${sqlLit(SELLER_ID)}, ${sqlLit(BUYER_ID)});
DELETE FROM users WHERE id IN (${sqlLit(BUYER_ID)}, ${sqlLit(SELLER_ID)});`);
}

/** Seeds the two buyers, two manufacturers, an invited seller, two RFQs and one q_ quote. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(BUYER_ID)}, ${sqlLit(BUYER_EMAIL)}, 1, 'ebatt866.invalid', 'business', 'Ada', 'Lovelace',
   ${sqlLit(BUYER_COMPANY)}, 'active', 'ebatt', 'user'),
  (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_EMAIL)}, 1, 'ebatt866.invalid', 'business', 'RA', '866',
   NULL, 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name)
VALUES
  (${sqlLit(BUYER_ORG)}, 'ebatt-866-buyer', 'business', 'EBATT-866 buyer org'),
  (${sqlLit(SELLER_ORG)}, 'ebatt-866-seller', 'business', 'EBATT-866 seller org');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(SELLER_ID)}, ${sqlLit(SELLER_ORG)}, 'owner', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SELLER_SESSION)}, ${sqlLit(SELLER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(SELLER_ORG)});
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MFR_A)}, ${sqlLit(MFR_A_NAME)}, 'NZ'), (${sqlInt(MFR_B)}, ${sqlLit(MFR_B_NAME)}, 'NZ');
INSERT INTO manufacturer_users (id, manufacturer_id, email, role, account_status)
VALUES
  (${sqlLit(MFR_USER_A)}, ${sqlInt(MFR_A)}, '866a@ebatt866.invalid', 'sales_rep', 'active'),
  (${sqlLit(MFR_USER_B)}, ${sqlInt(MFR_B)}, '866b@ebatt866.invalid', 'sales_rep', 'active');
INSERT INTO manufacturer_sessions
  (id, manufacturer_user_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_USER_A)}, 4102444800, 1767225600, 1),
  (${sqlLit(MFR_SESSION_B)}, ${sqlLit(MFR_USER_B)}, 4102444800, 1767225600, 1);
INSERT INTO quote_requests
  (id, user_id, title, source_type, quantity, status, org_id, delivery_country,
   buyer_name, buyer_company)
VALUES
  (${sqlLit(RFQ_ID)}, ${sqlLit(BUYER_ID)}, ${sqlLit(TITLE)}, 'manual', 1, 'submitted',
   ${sqlLit(BUYER_ORG)}, 'NZ', ${sqlLit(BUYER_NAME)}, ${sqlLit(BUYER_COMPANY)}),
  (${sqlLit(LEGACY_RFQ_ID)}, ${sqlLit(BUYER_ID)}, ${sqlLit("EBATT-866 legacy RFQ")}, 'manual', 1,
   'submitted', ${sqlLit(BUYER_ORG)}, 'NZ', NULL, NULL);
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, status)
VALUES
  (${sqlLit(RFQ_ID)}, ${sqlInt(MFR_A)}, 'pending'),
  (${sqlLit(RFQ_ID)}, ${sqlInt(MFR_B)}, 'pending'),
  (${sqlLit(LEGACY_RFQ_ID)}, ${sqlInt(MFR_A)}, 'pending');
INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
VALUES (${sqlLit("inv_ebatt866")}, ${sqlLit(RFQ_ID)}, ${sqlLit(SELLER_ORG)}, 'prime',
        'site_owner', 'pending');
INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, version, status, firmness, valid_until, currency,
   market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
   disclose_supplier, issued_at, created_by)
VALUES (${sqlLit(QUOTE_ID)}, ${sqlLit(SELLER_ORG)}, ${sqlLit(BUYER_ORG)}, ${sqlLit(RFQ_ID)}, 1,
        'issued', 'firm', '2099-12-31', 'NZD', 'NZ', 'GST', 1500, 1, 0, 0, 0, 0,
        datetime('now'), ${sqlLit(SELLER_ID)});`);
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

async function manufacturerLeg(): Promise<LegVerdict> {
  for (const [label, manufacturerSession] of [
    ["A", MFR_SESSION_A],
    ["B", MFR_SESSION_B],
  ] as const) {
    const res = await call(`/api/v1/manufacturer/rfqs/${RFQ_ID}`, MFR_SESSION_CONFIG.COOKIE_NAME, manufacturerSession);
    if (res.status !== HTTP_OK) return `manufacturer ${label} GET ${res.status}`;
    const rfq = res.json?.result?.rfq;
    if (rfq?.buyerName !== BUYER_NAME) return `manufacturer ${label} buyerName ${JSON.stringify(rfq?.buyerName)}`;
    if (rfq?.buyerCompany !== BUYER_COMPANY) return `manufacturer ${label} buyerCompany ${JSON.stringify(rfq?.buyerCompany)}`;
  }
  return null;
}

async function noContactLeg(): Promise<LegVerdict> {
  for (const [label, manufacturerSession] of [
    ["A", MFR_SESSION_A],
    ["B", MFR_SESSION_B],
  ] as const) {
    const res = await call(`/api/v1/manufacturer/rfqs/${RFQ_ID}`, MFR_SESSION_CONFIG.COOKIE_NAME, manufacturerSession);
    if (res.status !== HTTP_OK) return `manufacturer ${label} GET ${res.status}`;
    const token = forbiddenToken(res.text);
    if (token !== null) return `manufacturer ${label}: ${token}`;
  }
  return null;
}

async function sellerPreviewLeg(): Promise<LegVerdict> {
  const res = await call(
    `/api/v1/quotes/from-rfq?rfqId=${encodeURIComponent(RFQ_ID)}`,
    SESSION_CONFIG.COOKIE_NAME,
    SELLER_SESSION,
  );
  if (res.status !== HTTP_OK) return `from-rfq GET ${res.status}`;
  const rfq = res.json?.result?.rfq;
  if (rfq?.buyerName !== BUYER_NAME) return `rfq.buyerName ${JSON.stringify(rfq?.buyerName)}`;
  if (rfq?.buyerCompany !== BUYER_COMPANY) return `rfq.buyerCompany ${JSON.stringify(rfq?.buyerCompany)}`;
  return forbiddenToken(res.text);
}

async function quoteViewLeg(): Promise<LegVerdict> {
  const res = await call(
    `/api/v1/quotes/${encodeURIComponent(QUOTE_ID)}`,
    SESSION_CONFIG.COOKIE_NAME,
    SELLER_SESSION,
  );
  if (res.status !== HTTP_OK) return `quote GET ${res.status}`;
  const quote = res.json?.result?.quote;
  if (quote?.buyerName !== BUYER_NAME) return `quote.buyerName ${JSON.stringify(quote?.buyerName)}`;
  if (quote?.buyerCompany !== BUYER_COMPANY) return `quote.buyerCompany ${JSON.stringify(quote?.buyerCompany)}`;
  return forbiddenToken(res.text);
}

function emailLeg(): LegVerdict {
  const targets = {
    rfqId: RFQ_ID,
    title: TITLE,
    deliveryCountry: "NZ",
    buyerName: BUYER_NAME,
    buyerCompany: BUYER_COMPANY,
    recipients: [],
  };
  for (const arm of ["manufacturer", "invited_org"] as RfqRecipientArm[]) {
    const mail = buildVendorRfqEmail(targets, arm);
    if (!mail.subject.includes(`from ${BUYER_NAME}`)) return `${arm} subject lacks the buyer name`;
    for (const [part, body] of [["text", mail.text], ["html", mail.html]] as const) {
      if (!body.includes(BUYER_NAME)) return `${arm} ${part} lacks the buyer name`;
      if (!body.includes(BUYER_COMPANY)) return `${arm} ${part} lacks the buyer company`;
      const token = forbiddenToken(body);
      if (token !== null) return `${arm} ${part}: ${token}`;
    }
  }

  const fallback = buildVendorRfqEmail(
    { ...targets, buyerName: null, buyerCompany: null },
    "manufacturer",
  );
  if (fallback.subject !== `New battery RFQ: ${TITLE}`) return `null-name subject ${JSON.stringify(fallback.subject)}`;
  if (!fallback.text.includes("Buyer: Name not given")) return "null-name text lacks the legacy label";
  return null;
}

async function legacyLeg(): Promise<LegVerdict> {
  const res = await call(
    `/api/v1/manufacturer/rfqs/${LEGACY_RFQ_ID}`,
    MFR_SESSION_CONFIG.COOKIE_NAME,
    MFR_SESSION_A,
  );
  if (res.status !== HTTP_OK) return `legacy RFQ GET ${res.status}`;
  const rfq = res.json?.result?.rfq;
  if (rfq?.buyerName !== null) return `legacy buyerName ${JSON.stringify(rfq?.buyerName)}`;
  if (rfq?.buyerCompany !== null) return `legacy buyerCompany ${JSON.stringify(rfq?.buyerCompany)}`;
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("866seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const buyer = runSqlite(
        `SELECT company_name AS company FROM users WHERE id = ${sqlLit(BUYER_ID)}`,
      )[0];
      if (buyer?.company !== BUYER_COMPANY) return `buyer company ${String(buyer?.company)}`;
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
      const sessions = Number(
        runSqlite(
          `SELECT COUNT(*) AS n FROM manufacturer_sessions WHERE id IN (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_SESSION_B)})`,
        )[0]?.n,
      );
      if (sessions !== 2) return `${sessions} manufacturer session(s), expected 2`;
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
    await probe.leg("866a", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? manufacturerLeg() : Promise.resolve(conflict);
    });
    await probe.leg("866b", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? noContactLeg() : Promise.resolve(conflict);
    });
    await probe.leg("866c", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? sellerPreviewLeg() : Promise.resolve(conflict);
    });
    await probe.leg("866d", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? quoteViewLeg() : Promise.resolve(conflict);
    });
    await probe.leg("866e", () => Promise.resolve(seededConflict(seedError) ?? emailLeg()));
    await probe.leg("866f", () => {
      const conflict = seededConflict(seedError);
      return conflict === null ? legacyLeg() : Promise.resolve(conflict);
    });
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[EBATT-866] cleanup failed: ${errorText(err)}`);
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-866 buyer identity against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-ebatt-866-buyer-identity(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("866main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
