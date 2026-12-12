/**
 * EBATT-870 Sprint 1 — the pure, deterministic `loi@1` Letter of Intent renderer.
 *
 * No database, no I/O, no locale formatting and no date library: the same context and choices
 * always produce the same bytes, and their SHA-256 is the record later sprints store. Every
 * interpolated value passes `oneLine()` so a stored or typed value can never inject a clause
 * or a line break into the body (SPEC operator amendment 3).
 */
import {
  TYPICAL_ORDER_OF_DOCUMENTS,
  orderOfDocumentsLines,
  type OrderOfDocumentRank,
} from "@/lib/legal/order-of-documents";

export const LETTER_TEMPLATE_VERSION = "loi@1";
export const LETTER_AUTHORITY_TEXT_VERSION = "loi-authority@1";
export const LETTER_VALIDITY_DAYS = 30;

/** Clause 7's sentence, rendered into every `loi@1` body and shown alone before agreement. */
export const LETTER_CLAUSE_7 =
  "Each party keeps the other's non-public information confidential and uses it only for this purchase, for two years from this date, except where the law requires disclosure. The Supplier agrees to this clause before this letter is opened to it.";

/** The clause-7 consent text version stored on each `lead_releases` row (EBATT-874 spec §4.3). */
export const LETTER_CLAUSE_7_CONSENT_VERSION = "loi-clause7@1";

export interface LetterGoodsLine {
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** Everything the letter renders from stored data. No field is invented. */
export interface LetterContext {
  quoteId: string;
  responseId: string | null;
  buyerNameDefault: string;
  buyerCompany: string;
  buyerEmail: string;
  supplierCompany: string;
  projectTitle: string;
  deliveryTo: string;
  quoteReference: string;
  quoteDate: string;
  letterDate: string;
  currency: string;
  goods: LetterGoodsLine[];
  total: number;
  leadTimeDays: number | null;
  incoterm: string | null;
}

/** The buyer's choices; every one of them is inside the hashed body (amendment 4). */
export interface LetterChoices {
  endDate: string;
  order: number[];
  signatoryName: string;
  signatoryTitle: string;
  buyerAddress: string;
  buyerPhone: string;
}

const FIELD_LIMIT = 200;
const ADDRESS_LIMIT = 300;
const DAY_MS = 86_400_000;
const MAX_END_DATE_DAYS = 365;

/**
 * Control characters and line breaks -> one space, whitespace runs -> one space, trim, cap.
 * C1 controls also become a space; bidi and zero-width format characters are removed, so a typed
 * value cannot reorder a rendered line (EBATT-874 operator amendment 13). Ordinary text is
 * unchanged byte-for-byte, so the template version stays `loi@1`.
 */
export function oneLine(value: string | null | undefined, limit = FIELD_LIMIT): string {
  const collapsed = (value ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/[\u0080-\u009F]+/g, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return collapsed.slice(0, limit);
}

/** The buyer-visible state of a stored letter (EBATT-874 Sprint 5; pure, so no SQL is bundled). */
export type LetterWaitingState =
  | "pending"
  | "sent"
  | "failed"
  | "failed_final"
  | "lapsed"
  | "agreed";

/** The stored agreement, rendered beside (never inside) the hashed letter. */
export interface LetterAgreementSummary {
  name: string;
  title: string;
  agreedAt: string;
}

/** `2026-12-03T10:00:00.000Z` -> `2026-12-03 10:00 UTC`, without locale dependence. */
function utcStamp(iso: string): string {
  const cleaned = oneLine(iso);
  return cleaned.includes("T")
    ? cleaned
        .replace("T", " ")
        .replace(/:\d{2}\.\d{3}Z$/, " UTC")
        .replace(/:\d{2}Z$/, " UTC")
    : cleaned;
}

/**
 * The one sentence the buyer sees for an already-derived state. This function does not rank
 * states: the caller derives one, in the order agreed, lapsed, then the truthful email state, then
 * the pending wait.
 */
export function letterWaitingCopy(
  state: LetterWaitingState,
  agreement: LetterAgreementSummary | null = null,
): string {
  switch (state) {
    case "agreed":
      return agreement === null
        ? "Clause 7 agreed for the Supplier."
        : `Clause 7 agreed for the Supplier by ${oneLine(agreement.name)}, ${oneLine(agreement.title)}, ${utcStamp(agreement.agreedAt)}.`;
    case "failed":
      return "We could not email the supplier yet; we will retry.";
    case "failed_final":
      return "We could not email the supplier. Please contact eBatt support.";
    case "sent":
      return "We emailed the supplier.";
    case "lapsed":
      return "This letter has lapsed; the supplier can no longer agree to clause 7.";
    case "pending":
      return "Waiting for the supplier to agree to clause 7.";
  }
}

/** `{CODE} {comma-grouped integer}.{2 decimals}` without `Intl` — e.g. `USD 1,000.00`. */
function formatMoney(amount: number, currency: string): string {
  const cents = Math.round(amount * 100);
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const whole = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${oneLine(currency)} ${sign}${whole}.${fraction}`;
}

/** Parse a strict `YYYY-MM-DD` calendar date to UTC ms, or null for a malformed/impossible date. */
function parseIsoDate(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [year, month, day] = iso.split("-").map(Number);
  const millis = Date.UTC(year, month - 1, day);
  return new Date(millis).toISOString().slice(0, 10) === iso ? millis : null;
}

function addDays(iso: string, days: number): string {
  const millis = parseIsoDate(iso);
  if (millis === null) return iso;
  return new Date(millis + days * DAY_MS).toISOString().slice(0, 10);
}

function leadTime(days: number | null): string {
  if (days === null || days <= 0) return "to be agreed";
  const weeks = Math.ceil(days / 7);
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}

function incotermLine(term: string | null): string {
  const cleaned = oneLine(term);
  return cleaned === "" ? "to be agreed" : `${cleaned} (named place to be agreed)`;
}

function goodsSummary(goods: readonly LetterGoodsLine[], currency: string): string {
  if (goods.length === 0) return "to be agreed";
  return goods
    .map(
      (line) =>
        `${line.quantity} × ${oneLine(line.description)} at ${formatMoney(line.unitPrice, currency)} each`,
    )
    .join("; ");
}

/** The settled P07 order: exactly 1..10, read so it tracks the constant. */
export function defaultOrder(): number[] {
  return TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((rank) => rank.rank);
}

/** null means "use the default"; any array that is not a permutation of 1..10 is refused. */
export function resolveOrder(requested: number[] | null): number[] | null {
  if (requested === null) return defaultOrder();
  if (!Array.isArray(requested) || requested.length !== 10) return null;
  const seen = new Set<number>();
  for (const value of requested) {
    if (!Number.isInteger(value) || value < 1 || value > 10) return null;
    if (seen.has(value)) return null;
    seen.add(value);
  }
  return [...requested];
}

/** The end date must be a real calendar date, after the letter date and at most 365 days later. */
export function resolveEndDate(letterDate: string, requested: string | null): string | null {
  const letterMillis = parseIsoDate(letterDate);
  if (letterMillis === null) return null;
  if (requested === null) return addDays(letterDate, LETTER_VALIDITY_DAYS);
  const requestedMillis = parseIsoDate(requested);
  if (requestedMillis === null) return null;
  if (requestedMillis <= letterMillis) return null;
  const latest = parseIsoDate(addDays(letterDate, MAX_END_DATE_DAYS));
  if (latest === null || requestedMillis > latest) return null;
  return requested;
}

/** Map a validated 1..10 order to the P07 entries, renumbered 1..N by position. */
export function orderEntries(order: number[]): readonly OrderOfDocumentRank[] {
  return orderOfDocumentsLines(order.map((rank) => TYPICAL_ORDER_OF_DOCUMENTS.ranks[rank - 1]));
}

/** Lowercase SHA-256 hex of the UTF-8 bytes of `text`, exactly the string later stored. */
export async function hashLetterText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function renderLetterOfIntent(ctx: LetterContext, choices: LetterChoices): string {
  const reference = `LOI-${ctx.quoteId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()}`;
  const address = oneLine(choices.buyerAddress, ADDRESS_LIMIT);
  const phone = oneLine(choices.buyerPhone);
  const attachment = orderEntries(choices.order)
    .map((entry) => `${entry.rank}. ${oneLine(entry.label)}`)
    .join("\n");

  return [
    "LETTER OF INTENT",
    `Reference ${reference} · Date ${ctx.letterDate}`,
    "",
    `From (Buyer): ${oneLine(choices.signatoryName)}, ${oneLine(choices.signatoryTitle)}, ${oneLine(ctx.buyerCompany)}, address: ${address === "" ? "to be agreed" : address}, ${oneLine(ctx.buyerEmail)}, phone: ${phone === "" ? "to be agreed" : phone}`,
    `To (Supplier): ${oneLine(ctx.supplierCompany)}, contact: to be agreed, address: to be agreed`,
    `Project: ${oneLine(ctx.projectTitle)} · Delivery to: ${oneLine(ctx.deliveryTo)}`,
    "",
    `1. Intention. Following the Supplier's quotation ${oneLine(ctx.quoteReference)} dated ${oneLine(ctx.quoteDate)}, the Buyer intends to buy the goods below from the Supplier.`,
    `2. Goods and price. ${goodsSummary(ctx.goods, ctx.currency)}. Total ${formatMoney(ctx.total, ctx.currency)}. Taxes, duties and delivery: as stated in the quotation.`,
    `3. Delivery. Lead time ${leadTime(ctx.leadTimeDays)}. Delivery term: ${incotermLine(ctx.incoterm)}.`,
    "4. Order of documents. The Buyer proposes that the purchase order or contract use the order of documents attached to this letter. If the signed purchase order or contract sets a different order, that order applies instead.",
    `5. Next step. The Buyer and the Supplier will work in good faith to agree a purchase order or contract by ${choices.endDate}. Payment, warranty, inspection, governing law and dispute terms are to be agreed there.`,
    "6. Status. The Buyer has selected the Supplier and intends to place an order, subject to agreeing a purchase order or contract. This letter is not a purchase order or a contract of sale and commits neither party to buy or sell. Only clause 7 is binding. The Supplier should not start work or buy materials in reliance on this letter alone.",
    `7. Confidentiality. ${LETTER_CLAUSE_7}`,
    "8. Validity. This letter lapses on the date in clause 5 unless both parties extend it in writing. Clause 7 continues after this letter ends.",
    "9. eBatt. eBatt Limited operates the platform that issued this letter. It is not a party to the sale, an agent of either party or a guarantor.",
    "",
    `Authorised for the Buyer by ${oneLine(choices.signatoryName)}, ${oneLine(choices.signatoryTitle)}. The signatory confirms authority to issue this letter. Authorised electronically on ${ctx.letterDate} (UTC).`,
    "",
    "Attachment: proposed order of documents",
    `${TYPICAL_ORDER_OF_DOCUMENTS.mandatoryLawNote} ${TYPICAL_ORDER_OF_DOCUMENTS.conflictRule}`,
    attachment,
    "",
    TYPICAL_ORDER_OF_DOCUMENTS.deviationRule,
  ].join("\n");
}
