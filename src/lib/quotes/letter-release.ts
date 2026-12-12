/**
 * EBATT-874 Sprint 1 — vendor identity, the R-3 email contact and the clause-7 agreement read.
 *
 * The module is D1-only: it decides who the winning vendor is for either quote shape, which
 * contact may receive the waiting email (operator amendment 8), what agreement is already stored,
 * and (Sprint 3) writes that agreement and its lead release. The read-only letter views live in
 * `letter-vendor-view.ts` so this module stays under the file cap (plan fallback F3-1).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { LETTER_CLAUSE_7_CONSENT_VERSION, oneLine } from "./letter-of-intent";
import { getLetterByQuote } from "./letter-store";

export type VendorKind = "manufacturer" | "org";

export interface VendorRef {
  kind: VendorKind;
  /** manufacturers.id as text (legacy) or organisations.id (q_). */
  ref: string;
  /** organisations.id when known; a legacy manufacturer may have none (migration 0086:93). */
  orgId: string | null;
}

export type VendorError = "not_found" | "not_accepted";

export type VendorResolution =
  | { ok: true; vendor: VendorRef }
  | { ok: false; error: VendorError };

export interface VendorAgreement {
  agreedAt: string;
  name: string;
  title: string;
}

interface ManufacturerRow {
  manufacturer_id: number;
  org_id: string | null;
}

interface SellerRow {
  seller_org_id: string;
}

interface AgreementRow {
  agreed_at: string;
  agreed_by_name: string;
  agreed_by_title: string;
}

interface EmailRow {
  email: string;
}

/** The vendor a not-yet-accepted quote is about to bind (R-3 runs before the accept). */
export async function resolveVendorForAccept(
  db: D1Database,
  quoteId: string,
  responseId: string | null,
): Promise<VendorResolution> {
  if (quoteId.startsWith("q_")) {
    const row = await db
      .prepare(`SELECT seller_org_id FROM quotes WHERE id = ?1`)
      .bind(quoteId)
      .first<SellerRow>();
    return row === null
      ? { ok: false, error: "not_found" }
      : { ok: true, vendor: { kind: "org", ref: row.seller_org_id, orgId: row.seller_org_id } };
  }
  if (responseId === null || responseId === "") return { ok: false, error: "not_found" };
  const row = await db
    .prepare(
      `SELECT qr.manufacturer_id, m.org_id FROM quote_responses qr
         JOIN manufacturers m ON m.id = qr.manufacturer_id
        WHERE qr.id = ?1 AND qr.quote_request_id = ?2`,
    )
    .bind(responseId, quoteId)
    .first<ManufacturerRow>();
  return row === null
    ? { ok: false, error: "not_found" }
    : {
        ok: true,
        vendor: { kind: "manufacturer", ref: String(row.manufacturer_id), orgId: row.org_id },
      };
}

/** The vendor of an accepted quote (the winner); a draft or open quote is `not_accepted`. */
export async function resolveVendorForQuote(
  db: D1Database,
  quoteId: string,
): Promise<VendorResolution> {
  if (quoteId.startsWith("q_")) {
    const row = await db
      .prepare(`SELECT seller_org_id, status FROM quotes WHERE id = ?1`)
      .bind(quoteId)
      .first<SellerRow & { status: string }>();
    if (row === null) return { ok: false, error: "not_found" };
    if (row.status !== "accepted") return { ok: false, error: "not_accepted" };
    return { ok: true, vendor: { kind: "org", ref: row.seller_org_id, orgId: row.seller_org_id } };
  }
  const row = await db
    .prepare(
      `SELECT qr.manufacturer_id, m.org_id FROM quote_responses qr
         JOIN manufacturers m ON m.id = qr.manufacturer_id
        WHERE qr.quote_request_id = ?1 AND qr.status = 'accepted'
        LIMIT 1`,
    )
    .bind(quoteId)
    .first<ManufacturerRow>();
  if (row !== null) {
    return {
      ok: true,
      vendor: { kind: "manufacturer", ref: String(row.manufacturer_id), orgId: row.org_id },
    };
  }
  // No accepted response: the quote is not (yet) accepted, whether or not it exists. The routes
  // map both to 404, and this file must not name `quote_requests` (scripts/org-scope-guard.ts).
  return { ok: false, error: "not_accepted" };
}

/**
 * The first contact permitted to receive the clause-7 notification and to agree
 * (operator amendment 8): a legacy manufacturer's active admin, then an active sales_rep, never a
 * viewer; a `q_` seller organisation's owner, then admin, then member, verified and active.
 * `null` means R-3 blocks the accept.
 */
export async function resolveVendorEmail(
  db: D1Database,
  vendor: VendorRef,
): Promise<string | null> {
  if (vendor.kind === "manufacturer") {
    const row = await db
      .prepare(
        `SELECT mu.email FROM manufacturer_users mu
          WHERE mu.manufacturer_id = ?1
            AND mu.role IN ('admin', 'sales_rep')
            AND mu.account_status = 'active'
          ORDER BY CASE mu.role WHEN 'admin' THEN 0 ELSE 1 END, mu.created_at, mu.email
          LIMIT 1`,
      )
      .bind(Number(vendor.ref))
      .first<EmailRow>();
    return row?.email ?? null;
  }
  const row = await db
    .prepare(
      `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ?1
          AND m.role IN ('owner', 'admin', 'member')
          AND u.email_verified = 1
          AND u.account_status = 'active'
        ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                 u.created_at, u.email
        LIMIT 1`,
    )
    .bind(vendor.orgId ?? vendor.ref)
    .first<EmailRow>();
  return row?.email ?? null;
}

/** The stored clause-7 agreement for this quote and vendor, or null when none exists. */
export async function getAgreement(
  db: D1Database,
  quoteId: string,
  vendor: VendorRef,
): Promise<VendorAgreement | null> {
  const row = await db
    .prepare(
      `SELECT agreed_at, agreed_by_name, agreed_by_title FROM lead_releases
        WHERE quote_id = ?1 AND vendor_kind = ?2 AND vendor_ref = ?3`,
    )
    .bind(quoteId, vendor.kind, vendor.ref)
    .first<AgreementRow>();
  return row === null
    ? null
    : { agreedAt: row.agreed_at, name: row.agreed_by_name, title: row.agreed_by_title };
}

/** Errors the clause-7 write can return. A repeat is a success, never "already agreed". */
export type AgreeError = "not_ticked" | "missing_signatory" | "no_letter" | "letter_lapsed";

export interface AgreeInput {
  quoteId: string;
  vendor: VendorRef;
  signatoryName: string;
  signatoryTitle: string;
  authorityConfirmed: boolean;
}

/**
 * The claim: mark the letter agreed only while it still holds the buyer details a release copies
 * and its end date has not passed. `today` is bound so the SQL guard reads the same UTC day as the
 * JS pre-check — never SQLite's wall clock, which the caller cannot inject.
 */
function claimStatement(
  db: D1Database,
  quoteId: string,
  token: string,
  today: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE quote_letters SET vendor_agreed_at = ?1
        WHERE quote_id = ?2 AND vendor_agreed_at IS NULL
          AND buyer_name IS NOT NULL AND buyer_company IS NOT NULL AND buyer_email IS NOT NULL
          AND (end_date IS NULL OR date(end_date) >= date(?3))`,
    )
    .bind(token, quoteId, today);
}

/** The release: copy the buyer snapshot from the row this call just claimed (same ISO token). */
function releaseStatement(
  db: D1Database,
  input: AgreeInput,
  name: string,
  title: string,
  token: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO lead_releases
         (id, quote_id, vendor_kind, vendor_ref, vendor_org_id,
          buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone,
          consent_text_version, agreed_by_name, agreed_by_title, agreed_at)
       SELECT ?1, ?2, ?3, ?4, ?5,
              buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone,
              ?6, ?7, ?8, ?9
         FROM quote_letters
        WHERE quote_id = ?2 AND vendor_agreed_at = ?9
       ON CONFLICT(quote_id, vendor_kind, vendor_ref) DO NOTHING`,
    )
    .bind(
      crypto.randomUUID(),
      input.quoteId,
      input.vendor.kind,
      input.vendor.ref,
      input.vendor.orgId,
      LETTER_CLAUSE_7_CONSENT_VERSION,
      name,
      title,
      token,
    );
}

/**
 * Record the vendor's clause-7 agreement and the I16 lead release in one guarded batch.
 *
 * The claim marks `quote_letters.vendor_agreed_at` only while the letter still holds the buyer
 * details a release must copy, and the insert selects exactly the row this call claimed (same ISO
 * token). The unique `(quote_id, vendor_kind, vendor_ref)` index is the second guard, while the
 * `ON CONFLICT … DO NOTHING` keeps a concurrent repeat from raising. Never `OR IGNORE`: a
 * constraint error must roll the whole batch back. A repeat returns the stored agreement.
 */
export async function agreeToClause7(
  db: D1Database,
  input: AgreeInput,
  now: Date = new Date(),
): Promise<{ ok: true; agreement: VendorAgreement } | { ok: false; error: AgreeError }> {
  if (input.authorityConfirmed !== true) return { ok: false, error: "not_ticked" };
  const name = oneLine(input.signatoryName);
  const title = oneLine(input.signatoryTitle);
  if (name === "" || title === "") return { ok: false, error: "missing_signatory" };

  const existing = await getAgreement(db, input.quoteId, input.vendor);
  if (existing !== null) return { ok: true, agreement: existing };

  const token = now.toISOString();
  const today = token.slice(0, 10);
  const letter = await getLetterByQuote(db, input.quoteId);
  if (letter === null) return { ok: false, error: "no_letter" };
  if (letter.endDate !== null && today > letter.endDate) {
    return { ok: false, error: "letter_lapsed" };
  }

  const results = await db.batch([
    claimStatement(db, input.quoteId, token, today),
    releaseStatement(db, input, name, title, token),
  ]);
  if ((results[1]?.meta.changes ?? 0) === 1) {
    return { ok: true, agreement: { agreedAt: token, name, title } };
  }
  const raced = await getAgreement(db, input.quoteId, input.vendor);
  if (raced !== null) return { ok: true, agreement: raced };
  if ((results[0]?.meta.changes ?? 0) === 0) {
    const stored = await getLetterByQuote(db, input.quoteId);
    if (stored === null) return { ok: false, error: "no_letter" };
    if (stored.endDate !== null && today > stored.endDate) {
      return { ok: false, error: "letter_lapsed" };
    }
  }
  return { ok: false, error: "no_letter" };
}
