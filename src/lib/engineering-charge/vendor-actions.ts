/**
 * The vendor's offer and waiver for an engineering charge (EBATT-901; plan §6–§7, §13 NR_S2).
 * One guarded UPDATE and its event in one db.batch; the event lands only beside the state and
 * `updated_at` the UPDATE wrote (the "guard a batch's dependent writes" lesson). Authorisation is
 * the charge's vendor_org_id plus ENGINEERING_CHARGE_WRITE_ROLES: a buyer-side caller, a foreign
 * organisation and an unknown id are all "not_found" (A7). The offer currency must equal the
 * RFQ market's currency when the RFQ's delivery country resolves to a market (plan §5.3, Q14).
 *
 * A8: `loadRfqForSeller` does not authorise the seller — it reads the RFQ only while it is open
 * (`quote-create.ts:81-94`) and returns flags; authorisation is the charge's `vendor_org_id`.
 * `waiveCharge` deliberately skips the RFQ-open check that `offerCharge` applies: a vendor may
 * waive on a closed RFQ, because a waiver takes nothing from the buyer.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { quoteDate, resolveMarket } from "@/lib/quotes/markets";
import { loadRfqForSeller } from "@/lib/quotes/quote-create";
import { normalizeCountryCode } from "@/lib/project-workflow/logistics-bridge";
import { checkDeliveryQuote } from "./credit";
import { scheduleChargeNotice } from "./notify";
import { readChargeById, type ChargeRead } from "./store";
import { isEngineeringChargeWriter, type WaiverBasis } from "./types";
import type { ChargeRowWithSite } from "./view";

export type VendorActionFailure =
  | "not_found"
  | "forbidden"
  | "illegal_state"
  | "offer_currency_mismatch"
  | "quote_not_found"
  | "credit_missing"
  | "credit_present";

export type VendorActionResult =
  | { ok: true; read: ChargeRead }
  | { ok: false; reason: VendorActionFailure; expectedCurrency?: string };

export interface OfferInput {
  chargeId: string;
  amountMinor: number;
  currency: string;
  vendorTerms: string | null;
}

export interface WaiveInput {
  chargeId: string;
  basis: WaiverBasis | null;
  note: string | null;
}

/** CHARGE_TRANSITIONS.offer.from and .waive.from (a test pins this string to the table). */
const FROM = "('requested', 'offered')";

const OFFER_SQL = `UPDATE engineering_charges
   SET status = 'offered', amount_minor = ?3, currency = ?4, vendor_terms = ?5,
       waiver_basis = NULL, waiver_note = NULL, updated_at = ?6
 WHERE id = ?1 AND vendor_org_id = ?2 AND status IN ${FROM}`;
const OFFER_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'offer', 'vendor', ?3, ?4, ?5, NULL, ?6
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
               WHERE c.id = ?2 AND c.status = 'offered'
                 AND c.amount_minor = ?4 AND c.currency = ?5 AND c.updated_at = ?6)`;

const WAIVE_SQL = `UPDATE engineering_charges
   SET status = 'waived', amount_minor = NULL, currency = NULL, vendor_terms = NULL,
       waiver_basis = ?3, waiver_note = ?4, updated_at = ?5
 WHERE id = ?1 AND vendor_org_id = ?2 AND status IN ${FROM}`;
const WAIVE_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'waive', 'vendor', ?3, NULL, NULL, NULL, ?4
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
               WHERE c.id = ?2 AND c.status = 'waived' AND c.updated_at = ?4)`;

interface Authorised {
  ok: true;
  rfqId: string;
  vendorOrgId: string;
  row: ChargeRowWithSite;
}

/** The charge when `actor` is its vendor with a write role; otherwise the refusal to answer. */
async function authorise(
  db: D1Database,
  actor: ActorContext | undefined,
  chargeId: string,
): Promise<Authorised | { ok: false; reason: VendorActionFailure }> {
  if (!actor?.org) return { ok: false, reason: "not_found" };
  const found = await readChargeById(db, chargeId, actor.org.id);
  if (found === null || found.read.viewer !== "vendor") return { ok: false, reason: "not_found" };
  if (!isEngineeringChargeWriter(actor.membershipRole)) return { ok: false, reason: "forbidden" };
  return { ok: true, rfqId: found.row.rfq_id, vendorOrgId: actor.org.id, row: found.row };
}

/** Reads the row back after the batch: success only when statement 1 changed it. */
async function settle(
  db: D1Database,
  chargeId: string,
  vendorOrgId: string,
  changes: number,
): Promise<VendorActionResult> {
  const found = await readChargeById(db, chargeId, vendorOrgId);
  if (found === null || found.read.viewer !== "vendor") return { ok: false, reason: "not_found" };
  return changes === 1 ? { ok: true, read: found.read } : { ok: false, reason: "illegal_state" };
}

export async function offerCharge(
  db: D1Database,
  actor: ActorContext | undefined,
  userId: string,
  input: OfferInput,
  now: Date = new Date(),
): Promise<VendorActionResult> {
  const allowed = await authorise(db, actor, input.chargeId);
  if (!allowed.ok) return allowed;
  const rfq = await loadRfqForSeller(db, allowed.rfqId, actor);
  if ("kind" in rfq) return { ok: false, reason: "illegal_state" };
  const country = normalizeCountryCode(rfq.deliveryCountry ?? "");
  const market = country === "" ? null : await resolveMarket(db, country, quoteDate(now));
  if (market !== null && market.currency !== input.currency) {
    return { ok: false, reason: "offer_currency_mismatch", expectedCurrency: market.currency };
  }
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(OFFER_SQL).bind(
      input.chargeId, allowed.vendorOrgId, input.amountMinor, input.currency, input.vendorTerms, at,
    ),
    db.prepare(OFFER_EVENT_SQL).bind(
      eventId, input.chargeId, userId, input.amountMinor, input.currency, at,
    ),
  ]);
  const result = await settle(db, input.chargeId, allowed.vendorOrgId, (results[0]?.meta?.changes ?? 0));
  if (result.ok) scheduleChargeNotice(input.chargeId, eventId, "offer");
  return result;
}

export async function waiveCharge(
  db: D1Database,
  actor: ActorContext | undefined,
  userId: string,
  input: WaiveInput,
  now: Date = new Date(),
): Promise<VendorActionResult> {
  const allowed = await authorise(db, actor, input.chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(WAIVE_SQL).bind(input.chargeId, allowed.vendorOrgId, input.basis, input.note, at),
    db.prepare(WAIVE_EVENT_SQL).bind(eventId, input.chargeId, userId, at),
  ]);
  const result = await settle(db, input.chargeId, allowed.vendorOrgId, (results[0]?.meta?.changes ?? 0));
  if (result.ok) scheduleChargeNotice(input.chargeId, eventId, "waive");
  return result;
}

/** `CHARGE_TRANSITIONS.receive.from` (a test pins the string to the table). */
const FROM_ACCEPTED = "('accepted')";
/** `CHARGE_TRANSITIONS.close.from`. */
const FROM_CLOSE = "('requested', 'offered', 'waived', 'accepted', 'received')";

const RECEIVE_SQL = `UPDATE engineering_charges
   SET status = 'received', received_amount_minor = accepted_amount_minor,
       received_currency = accepted_currency, received_at = ?3, updated_at = ?3
 WHERE id = ?1 AND vendor_org_id = ?2 AND status IN ${FROM_ACCEPTED}
   AND accepted_amount_minor IS NOT NULL AND accepted_currency IS NOT NULL`;
const RECEIVE_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'receive', 'vendor', ?3, c.received_amount_minor, c.received_currency, NULL, ?4
  FROM engineering_charges c
 WHERE c.id = ?2 AND c.status = 'received' AND c.updated_at = ?4`;

const CLOSE_SQL = `UPDATE engineering_charges
   SET status = 'vendor_closed', closed_note = ?3, updated_at = ?4
 WHERE id = ?1 AND vendor_org_id = ?2 AND status IN ${FROM_CLOSE}`;
const CLOSE_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'close', 'vendor', ?3, NULL, NULL, NULL, ?4
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
   WHERE c.id = ?2 AND c.status = 'vendor_closed' AND c.updated_at = ?4)`;

/** Records the vendor's receipt of the accepted amount; the money is the vendor's (OD-5). */
export async function receiveCharge(
  db: D1Database,
  actor: ActorContext | undefined,
  userId: string,
  chargeId: string,
  now: Date = new Date(),
): Promise<VendorActionResult> {
  const allowed = await authorise(db, actor, chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(RECEIVE_SQL).bind(chargeId, allowed.vendorOrgId, at),
    db.prepare(RECEIVE_EVENT_SQL).bind(eventId, chargeId, userId, at),
  ]);
  const result = await settle(db, chargeId, allowed.vendorOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) scheduleChargeNotice(chargeId, eventId, "receive");
  return result;
}

export interface CloseInput {
  chargeId: string;
  note: string;
}

/** Closes the request without a firm quote; the note is shown to the buyer. */
export async function closeCharge(
  db: D1Database,
  actor: ActorContext | undefined,
  userId: string,
  input: CloseInput,
  now: Date = new Date(),
): Promise<VendorActionResult> {
  const allowed = await authorise(db, actor, input.chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(CLOSE_SQL).bind(input.chargeId, allowed.vendorOrgId, input.note, at),
    db.prepare(CLOSE_EVENT_SQL).bind(eventId, input.chargeId, userId, at),
  ]);
  const result = await settle(db, input.chargeId, allowed.vendorOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) scheduleChargeNotice(input.chargeId, eventId, "close");
  return result;
}

/** `CHARGE_TRANSITIONS.deliver.from` (a test pins this string to the table). */
const FROM_DELIVER = "('waived', 'received')";

const DELIVER_SQL = `UPDATE engineering_charges
   SET status = 'delivered', delivered_quote_id = ?3, credited_amount_minor = ?4,
       credited_currency = ?5, updated_at = ?6
 WHERE id = ?1 AND vendor_org_id = ?2 AND status IN ${FROM_DELIVER}
   AND (status = 'waived' OR (received_amount_minor IS NOT NULL AND received_currency IS NOT NULL))`;
const DELIVER_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'deliver', 'vendor', ?3, ?4, ?5, NULL, ?6 FROM engineering_charges c
 WHERE c.id = ?2 AND c.status = 'delivered' AND c.updated_at = ?6 AND c.delivered_quote_id = ?7`;
const CREDITED_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'credited', 'vendor', ?3, c.credited_amount_minor, c.credited_currency, NULL, ?4
  FROM engineering_charges c WHERE c.id = ?2 AND c.status = 'delivered' AND c.updated_at = ?4
   AND c.credited_amount_minor = ?5 AND c.credited_currency = ?6`;

export interface DeliverInput {
  chargeId: string;
  quoteId: string;
}

/** Links the vendor's issued quote and records the credit; the quote is checked first (plan §5.4). */
export async function deliverCharge(
  db: D1Database,
  actor: ActorContext | undefined,
  userId: string,
  input: DeliverInput,
  now: Date = new Date(),
): Promise<VendorActionResult> {
  const allowed = await authorise(db, actor, input.chargeId);
  if (!allowed.ok) return allowed;
  if (allowed.row.status !== "waived" && allowed.row.status !== "received") {
    return { ok: false, reason: "illegal_state" };
  }
  const checked = await checkDeliveryQuote(db, allowed.row, input.quoteId);
  if (!checked.ok) return checked;
  const at = now.toISOString();
  const amount = checked.credit?.amountMinor ?? null;
  const currency = checked.credit?.currency ?? null;
  const deliverEventId = crypto.randomUUID();
  const creditedEventId = crypto.randomUUID();
  const statements = [
    db.prepare(DELIVER_SQL).bind(input.chargeId, allowed.vendorOrgId, input.quoteId, amount, currency, at),
    db.prepare(DELIVER_EVENT_SQL).bind(
      deliverEventId, input.chargeId, userId, amount, currency, at, input.quoteId,
    ),
  ];
  if (checked.credit !== null) {
    statements.push(
      db.prepare(CREDITED_EVENT_SQL).bind(
        creditedEventId, input.chargeId, userId, at, amount, currency,
      ),
    );
  }
  const results = await db.batch(statements);
  const result = await settle(db, input.chargeId, allowed.vendorOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) {
    scheduleChargeNotice(input.chargeId, deliverEventId, "deliver");
    if (checked.credit !== null) {
      scheduleChargeNotice(input.chargeId, creditedEventId, "credited");
    }
  }
  return result;
}
