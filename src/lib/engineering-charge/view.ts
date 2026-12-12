/**
 * Buyer and vendor views of an engineering charge (EBATT-894; plan §8). The buyer view has no
 * field for the waiver basis or note, the buyer's note, any user id or the contact email (R11):
 * it is built field by field, never by spreading a row. The vendor view adds them. Pure: the
 * caller supplies the row (with the site's display name joined) and the public buyer identity.
 */
import type { PublicBuyerIdentity } from "@/lib/quotes/buyer-identity";
import type {
  ChargeSide, EngineeringChargeEvent, EngineeringChargeEventRow, EngineeringChargeRow,
  EngineeringChargeStatus, WaiverBasis,
} from "./types";

/** The row plus tenants.display_name of its site (store.ts CHARGE_SELECT). */
export interface ChargeRowWithSite extends EngineeringChargeRow {
  vendor_display_name: string;
}

export interface ChargeHistoryEntry {
  event: EngineeringChargeEvent;
  side: ChargeSide;
  at: string;
  amountMinor: number | null;
  currency: string | null;
}

export interface VendorHistoryEntry extends ChargeHistoryEntry {
  /** The vendor's own member who acted; null on a buyer-side event (a buyer's user id stays in its org). */
  actorUserId: string | null;
}

export interface BuyerChargeView {
  id: string;
  rfqId: string;
  status: EngineeringChargeStatus;
  /** tenants.display_name of the charge's site (R4). */
  vendorDisplayName: string;
  amountMinor: number | null;
  currency: string | null;
  vendorTerms: string | null;
  acceptedAmountMinor: number | null;
  acceptedCurrency: string | null;
  acceptedAt: string | null;
  receivedAmountMinor: number | null;
  receivedCurrency: string | null;
  receivedAt: string | null;
  deliveredQuoteId: string | null;
  creditedAmountMinor: number | null;
  creditedCurrency: string | null;
  closedNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VendorChargeView extends BuyerChargeView {
  buyerNote: string | null;
  waiverBasis: WaiverBasis | null;
  waiverNote: string | null;
  buyer: PublicBuyerIdentity;
  /** Only after the buyer accepted with the S-9 consent (plan C-4); null before. */
  buyerContactEmail: string | null;
  /** EBATT-901: the charge's origin site; the vendor panel reads its default from here. */
  siteId: string;
}

export function toBuyerChargeView(row: ChargeRowWithSite): BuyerChargeView {
  return {
    id: row.id,
    rfqId: row.rfq_id,
    status: row.status,
    vendorDisplayName: row.vendor_display_name,
    amountMinor: row.amount_minor,
    currency: row.currency,
    vendorTerms: row.vendor_terms,
    acceptedAmountMinor: row.accepted_amount_minor,
    acceptedCurrency: row.accepted_currency,
    acceptedAt: row.accepted_at,
    receivedAmountMinor: row.received_amount_minor,
    receivedCurrency: row.received_currency,
    receivedAt: row.received_at,
    deliveredQuoteId: row.delivered_quote_id,
    creditedAmountMinor: row.credited_amount_minor,
    creditedCurrency: row.credited_currency,
    closedNote: row.closed_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toVendorChargeView(row: ChargeRowWithSite, buyer: PublicBuyerIdentity): VendorChargeView {
  return {
    ...toBuyerChargeView(row),
    siteId: row.site_id,
    buyerNote: row.buyer_note,
    waiverBasis: row.waiver_basis,
    waiverNote: row.waiver_note,
    buyer,
    buyerContactEmail: row.accepted_at === null ? null : row.buyer_contact_email,
  };
}

/** The buyer's history carries no actor user id (plan §8). */
export function toBuyerHistory(rows: readonly EngineeringChargeEventRow[]): ChargeHistoryEntry[] {
  return rows.map((r) => ({
    event: r.event, side: r.actor_side, at: r.at, amountMinor: r.amount_minor, currency: r.currency,
  }));
}

export function toVendorHistory(rows: readonly EngineeringChargeEventRow[]): VendorHistoryEntry[] {
  return rows.map((r) => ({
    ...toBuyerHistory([r])[0], actorUserId: r.actor_side === "vendor" ? r.actor_user_id : null,
  }));
}
