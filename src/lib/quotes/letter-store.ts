/**
 * EBATT-870 — the versioned Letter of Intent store. One row per quote, persisted by the
 * authorisation flow once a buyer confirms authority (Sprint 2 of 6).
 *
 * EBATT-874 Sprint 2 grows the record with the columns migration 0118 adds (buyer details the
 * letter prints, the clause-7 end date and the vendor-notification state) and adds the guarded
 * insert statement the accept batch appends. `insertLetter` keeps its unconditional behaviour for
 * every existing P04 caller; `letterInsertStatement` is the variant that only writes when the
 * accept in the same batch won.
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { LEGACY_LETTER_ACCEPT_GUARD_SQL } from "./acceptance-batch";

/**
 * The token that ties a letter to the accept that wrote it. Legacy binds the accept's unix seconds
 * (`quote_requests.accepted_at`); the `q_` path binds the `quotes.updated_at` text.
 */
export type AcceptToken = number | string;

/** The versioned Letter of Intent record (EBATT-870). One row per quote. */
export interface QuoteLetter {
  id: string;
  quoteId: string;
  responseId: string | null;
  templateVersion: string;
  bodyText: string;
  bodySha256: string;
  signatoryName: string;
  signatoryTitle: string;
  authorityConfirmed: boolean;
  consentTextVersion: string;
  authorisedAt: string;
  /** The buyer details the letter printed (EBATT-874 amendment 2). */
  buyerName: string | null;
  buyerCompany: string | null;
  buyerEmail: string | null;
  buyerAddress: string | null;
  buyerPhone: string | null;
  endDate: string | null;
  /** Vendor clause-7 agreement and notification state (0118). */
  vendorAgreedAt: string | null;
  vendorEmailSentAt: string | null;
  vendorEmailAttempts: number;
  vendorEmailLastAttemptAt: string | null;
  vendorEmailLastError: string | null;
  vendorReminderClaimedAt: string | null;
  vendorReminderSentAt: string | null;
  docRegisterId: string | null;
}

/**
 * The writable shape. Only the 11 P04 fields are required; the buyer/end-date fields are optional
 * so every existing P04 caller still compiles, and the server-set notification columns are never
 * part of an insert (they default in the 0118 DDL).
 */
export type NewQuoteLetter = Omit<
  QuoteLetter,
  | "id"
  | "buyerName"
  | "buyerCompany"
  | "buyerEmail"
  | "buyerAddress"
  | "buyerPhone"
  | "endDate"
  | "vendorAgreedAt"
  | "vendorEmailSentAt"
  | "vendorEmailAttempts"
  | "vendorEmailLastAttemptAt"
  | "vendorEmailLastError"
  | "vendorReminderClaimedAt"
  | "vendorReminderSentAt"
  | "docRegisterId"
> & {
  id?: string;
  buyerName?: string | null;
  buyerCompany?: string | null;
  buyerEmail?: string | null;
  buyerAddress?: string | null;
  buyerPhone?: string | null;
  endDate?: string | null;
};

/** The 25 columns 0118 leaves on the read shape (11 P04 + 6 buyer/end-date + 7 notification + 1). */
const LETTER_COLUMNS =
  "id, quote_id, response_id, template_version, body_text, body_sha256, " +
  "signatory_name, signatory_title, authority_confirmed, consent_text_version, authorised_at, " +
  "buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone, end_date, " +
  "vendor_agreed_at, vendor_email_sent_at, vendor_email_attempts, " +
  "vendor_email_last_attempt_at, vendor_email_last_error, " +
  "vendor_reminder_claimed_at, vendor_reminder_sent_at, doc_register_id";

interface QuoteLetterRow {
  id: string;
  quote_id: string;
  response_id: string | null;
  template_version: string;
  body_text: string;
  body_sha256: string;
  signatory_name: string;
  signatory_title: string;
  authority_confirmed: number;
  consent_text_version: string;
  authorised_at: string;
  buyer_name: string | null;
  buyer_company: string | null;
  buyer_email: string | null;
  buyer_address: string | null;
  buyer_phone: string | null;
  end_date: string | null;
  vendor_agreed_at: string | null;
  vendor_email_sent_at: string | null;
  vendor_email_attempts: number;
  vendor_email_last_attempt_at: string | null;
  vendor_email_last_error: string | null;
  vendor_reminder_claimed_at: string | null;
  vendor_reminder_sent_at: string | null;
  doc_register_id: string | null;
}

function mapRow(row: QuoteLetterRow): QuoteLetter {
  return {
    id: row.id,
    quoteId: row.quote_id,
    responseId: row.response_id,
    templateVersion: row.template_version,
    bodyText: row.body_text,
    bodySha256: row.body_sha256,
    signatoryName: row.signatory_name,
    signatoryTitle: row.signatory_title,
    authorityConfirmed: row.authority_confirmed === 1,
    consentTextVersion: row.consent_text_version,
    authorisedAt: row.authorised_at,
    buyerName: row.buyer_name,
    buyerCompany: row.buyer_company,
    buyerEmail: row.buyer_email,
    buyerAddress: row.buyer_address,
    buyerPhone: row.buyer_phone,
    endDate: row.end_date,
    vendorAgreedAt: row.vendor_agreed_at,
    vendorEmailSentAt: row.vendor_email_sent_at,
    vendorEmailAttempts: Number(row.vendor_email_attempts ?? 0),
    vendorEmailLastAttemptAt: row.vendor_email_last_attempt_at,
    vendorEmailLastError: row.vendor_email_last_error,
    vendorReminderClaimedAt: row.vendor_reminder_claimed_at,
    vendorReminderSentAt: row.vendor_reminder_sent_at,
    docRegisterId: row.doc_register_id,
  };
}

const INSERT_LETTER_SQL = `INSERT OR IGNORE INTO quote_letters
   (id, quote_id, response_id, template_version, body_text, body_sha256,
    signatory_name, signatory_title, authority_confirmed, consent_text_version, authorised_at,
    buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone, end_date)
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`;

/** The 17 values shared by both inserts: `?1` the id, then the stored columns. */
function letterValues(letter: NewQuoteLetter, id: string): unknown[] {
  return [
    id,
    letter.quoteId,
    letter.responseId,
    letter.templateVersion,
    letter.bodyText,
    letter.bodySha256,
    letter.signatoryName,
    letter.signatoryTitle,
    letter.authorityConfirmed ? 1 : 0,
    letter.consentTextVersion,
    letter.authorisedAt,
    letter.buyerName ?? null,
    letter.buyerCompany ?? null,
    letter.buyerEmail ?? null,
    letter.buyerAddress ?? null,
    letter.buyerPhone ?? null,
    letter.endDate ?? null,
  ];
}

/** Reads the letter stored for a quote (legacy or `q_` id); `null` when none exists. */
export async function getLetterByQuote(
  db: D1Database,
  quoteId: string,
): Promise<QuoteLetter | null> {
  const row = await db
    .prepare(`SELECT ${LETTER_COLUMNS} FROM quote_letters WHERE quote_id = ?1`)
    .bind(quoteId)
    .first<QuoteLetterRow>();
  return row === null ? null : mapRow(row);
}

/**
 * Stores a letter for a quote and returns the row that holds the quote's slot. The first insert
 * wins: a later call for the same quote is ignored by `INSERT OR IGNORE` and returns the existing
 * row unchanged. Throws if no row exists after the insert.
 */
export async function insertLetter(
  db: D1Database,
  letter: NewQuoteLetter,
): Promise<QuoteLetter> {
  const id = letter.id ?? crypto.randomUUID();
  await db.prepare(INSERT_LETTER_SQL).bind(...letterValues(letter, id)).run();
  const stored = await getLetterByQuote(db, letter.quoteId);
  if (stored === null) {
    throw new Error("quote_letters insert changed no row and no row exists");
  }
  return stored;
}

/**
 * The letter insert appended to the accept batch (EBATT-874 amendment 1). It is a plain `INSERT`
 * (never `OR IGNORE`) whose `SELECT … WHERE` reads the status and token the accept writes earlier
 * in the same transaction:
 *
 * - `?1` the pre-generated row id, `?2` the quote id, `?3` the legacy response id (NULL for `q_`),
 *   `?4…?17` the letter and buyer columns, `?18` the accept token — unix seconds for legacy
 *   (`quote_requests.accepted_at`), the `quotes.updated_at` text for `q_`.
 * - the guard is `LEGACY_LETTER_ACCEPT_GUARD_SQL` for a legacy id (kept in `acceptance-batch.ts`,
 *   the acknowledged home for the `quote_requests` literal) and the inline `quotes` guard here;
 * - both also require `NOT EXISTS (SELECT 1 FROM quote_letters WHERE quote_id = ?2)`, with the
 *   unique `idx_quote_letters_quote` index as the second guard.
 */
export function letterInsertStatement(
  db: D1Database,
  letter: NewQuoteLetter,
  token: AcceptToken,
): D1PreparedStatement {
  const guard = letter.quoteId.startsWith("q_")
    ? "EXISTS (SELECT 1 FROM quotes WHERE id = ?2 AND status = 'accepted' AND updated_at = ?18)"
    : LEGACY_LETTER_ACCEPT_GUARD_SQL;
  const id = letter.id ?? crypto.randomUUID();
  return db
    .prepare(
      `INSERT INTO quote_letters
         (id, quote_id, response_id, template_version, body_text, body_sha256,
          signatory_name, signatory_title, authority_confirmed, consent_text_version, authorised_at,
          buyer_name, buyer_company, buyer_email, buyer_address, buyer_phone, end_date)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17
        WHERE ${guard}
          AND NOT EXISTS (SELECT 1 FROM quote_letters WHERE quote_id = ?2)`,
    )
    .bind(...letterValues(letter, id), token);
}
