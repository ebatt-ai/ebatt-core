/**
 * EBATT-874 Sprint 3 — the read-only vendor/buyer letter views.
 *
 * Split out of `letter-release.ts` to keep that module under the 300-line cap (plan fallback
 * F3-1). Nothing here writes: `agreeToClause7` and the vendor identity lookups stay in
 * `letter-release.ts`. The view never exposes a buyer contact detail before a `lead_releases` row
 * exists, and uses the P01 buyer-company snapshot (with its `@` guard) rather than the letter's
 * organisation name.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { readPublicBuyerIdentity } from "./buyer-identity";
import { LETTER_EMAIL_MAX_ATTEMPTS } from "./letter-email";
import { LETTER_CLAUSE_7 } from "./letter-of-intent";
import { resolveVendorForQuote, type VendorRef } from "./letter-release";
import { getLetterByQuote, type QuoteLetter } from "./letter-store";

export interface VendorLetterView {
  agreementRequired: boolean;
  lapsed: boolean;
  /** Clause 7 exactly as rendered in every `loi@1` body. */
  clause7: string;
  /** `quote_letters.authorised_at` as its calendar day. */
  letterDate: string;
  /** The P01 snapshot, or null when absent or containing an email address. */
  buyerCompany: string | null;
  letter: { templateVersion: string; bodyText: string; authorisedAt: string } | null;
  released: {
    name: string;
    company: string;
    email: string;
    address: string | null;
    phone: string | null;
  } | null;
  agreement: { name: string; title: string; agreedAt: string } | null;
}

export type VendorEmailState = "pending" | "sent" | "failed" | "failed_final";

export interface BuyerLetterStatus {
  letterId: string;
  authorisedAt: string;
  vendorAgreedAt: string | null;
  vendorEmail: VendorEmailState;
  vendorEmailAttempts: number;
  reminderSentAt: string | null;
  lapsed: boolean;
  agreedByName: string | null;
  agreedByTitle: string | null;
}

interface ReleaseViewRow {
  buyer_name: string;
  buyer_company: string;
  buyer_email: string;
  buyer_address: string | null;
  buyer_phone: string | null;
  agreed_by_name: string;
  agreed_by_title: string;
  agreed_at: string;
}

interface ReleaseAgreementRow {
  agreed_by_name: string;
  agreed_by_title: string;
}

interface RfqRow {
  rfq_id: string | null;
}

/** A letter is lapsed only before agreement: an agreed letter stays readable. */
function isLapsed(letter: QuoteLetter, now: Date): boolean {
  return (
    letter.vendorAgreedAt === null &&
    letter.endDate !== null &&
    now.toISOString().slice(0, 10) > letter.endDate
  );
}

/** The stored send state, in the order the buyer's sentence depends on. */
function vendorEmailState(letter: QuoteLetter): VendorEmailState {
  if (letter.vendorEmailSentAt !== null) return "sent";
  if (
    letter.vendorEmailAttempts >= LETTER_EMAIL_MAX_ATTEMPTS &&
    letter.vendorEmailLastError !== null
  ) {
    return "failed_final";
  }
  if (letter.vendorEmailAttempts > 0 && letter.vendorEmailLastError !== null) return "failed";
  return "pending";
}

/**
 * The buyer company from the P01 snapshot. A `q_` quote carries its RFQ id on `quotes`, a legacy
 * id is the RFQ id itself. An identity containing `@` is an email, not a company, so it is hidden.
 */
async function readBuyerCompany(
  db: D1Database,
  quoteId: string,
): Promise<string | null> {
  let rfqId: string | null = quoteId;
  if (quoteId.startsWith("q_")) {
    const row = await db
      .prepare(`SELECT rfq_id FROM quotes WHERE id = ?1`)
      .bind(quoteId)
      .first<RfqRow>();
    rfqId = row?.rfq_id ?? null;
  }
  if (rfqId === null) return null;
  const identity = await readPublicBuyerIdentity(db, rfqId);
  const company = identity.buyerCompany;
  return company === null || company.includes("@") ? null : company;
}

/**
 * Clause 7 before agreement; the stored letter and released contact details after it.
 * `null` when the vendor is not the accepted winner or the quote has no letter.
 */
export async function getVendorLetterView(
  db: D1Database,
  quoteId: string,
  vendor: VendorRef,
  now: Date = new Date(),
): Promise<VendorLetterView | null> {
  const winner = await resolveVendorForQuote(db, quoteId);
  if (
    !winner.ok ||
    winner.vendor.kind !== vendor.kind ||
    winner.vendor.ref !== vendor.ref
  ) {
    return null;
  }
  const letter = await getLetterByQuote(db, quoteId);
  if (letter === null) return null;

  const buyerCompany = await readBuyerCompany(db, quoteId);
  const release = await db
    .prepare(
      `SELECT buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone,
              agreed_by_name, agreed_by_title, agreed_at
         FROM lead_releases
        WHERE quote_id = ?1 AND vendor_kind = ?2 AND vendor_ref = ?3`,
    )
    .bind(quoteId, vendor.kind, vendor.ref)
    .first<ReleaseViewRow>();

  const base = {
    clause7: LETTER_CLAUSE_7,
    letterDate: letter.authorisedAt.slice(0, 10),
    buyerCompany,
  };
  if (release !== null) {
    return {
      ...base,
      agreementRequired: false,
      lapsed: false,
      letter: {
        templateVersion: letter.templateVersion,
        bodyText: letter.bodyText,
        authorisedAt: letter.authorisedAt,
      },
      released: {
        name: release.buyer_name,
        company: release.buyer_company,
        email: release.buyer_email,
        address: release.buyer_address,
        phone: release.buyer_phone,
      },
      agreement: {
        name: release.agreed_by_name,
        title: release.agreed_by_title,
        agreedAt: release.agreed_at,
      },
    };
  }

  const lapsed = isLapsed(letter, now);
  return {
    ...base,
    agreementRequired: !lapsed,
    lapsed,
    letter: null,
    released: null,
    agreement: null,
  };
}

/**
 * The buyer's read of a stored letter. The route (Sprint 5) owns buyer authorisation, so this
 * function reads by quote id only and names no organisation-owned table. `null` means no letter.
 */
export async function getBuyerLetterStatus(
  db: D1Database,
  quoteId: string,
  now: Date = new Date(),
): Promise<BuyerLetterStatus | null> {
  const letter = await getLetterByQuote(db, quoteId);
  if (letter === null) return null;
  const release = await db
    .prepare(
      `SELECT agreed_by_name, agreed_by_title FROM lead_releases
        WHERE quote_id = ?1 LIMIT 1`,
    )
    .bind(quoteId)
    .first<ReleaseAgreementRow>();
  return {
    letterId: letter.id,
    authorisedAt: letter.authorisedAt,
    vendorAgreedAt: letter.vendorAgreedAt,
    vendorEmail: vendorEmailState(letter),
    vendorEmailAttempts: letter.vendorEmailAttempts,
    reminderSentAt: letter.vendorReminderSentAt,
    lapsed: isLapsed(letter, now),
    agreedByName: release?.agreed_by_name ?? null,
    agreedByTitle: release?.agreed_by_title ?? null,
  };
}
