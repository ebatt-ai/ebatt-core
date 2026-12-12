/**
 * The buyer's acceptance, decline and withdrawal of an engineering charge (EBATT-903; plan §6–§7,
 * §13 NR_S3). One guarded UPDATE and its event in one db.batch; the accept guard carries the
 * status, the amount and the currency in the UPDATE itself, so a re-offer between the read and the
 * write cannot be accepted at the old price. Authorisation is the charge's buyer_org_id, a quote
 * write role and the RFQ's visibility through getQuoteRequestById; everything else is not_found
 * (A7). The event lands only beside the state and updated_at the UPDATE wrote.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { projectScope } from "@/lib/data/project-scope";
import { getQuoteRequestById } from "@/lib/quotes/queries";
import { QUOTE_WRITE_ROLES } from "@/lib/quotes/quote-types";
import { scheduleChargeNotice } from "./notify";
import { readChargeById, type ChargeRead } from "./store";

export type BuyerActionFailure = "not_found" | "forbidden" | "illegal_state" | "charge_changed";

export type BuyerActionResult =
  | { ok: true; read: ChargeRead }
  | { ok: false; reason: BuyerActionFailure; read?: ChargeRead };

export interface BuyerCaller {
  actor: ActorContext | undefined;
  userId: string;
  email: string;
}

export interface AcceptInput {
  chargeId: string;
  amountMinor: number;
  currency: string;
  wordingVersion: string;
}

const FROM_OFFERED = "('offered')";
const FROM_WITHDRAW = "('requested', 'waived')";

const ACCEPT_SQL = `UPDATE engineering_charges
   SET status = 'accepted', accepted_amount_minor = ?3, accepted_currency = ?4,
       accepted_wording_version = ?5, contact_consent_version = ?5, accepted_at = ?6,
       buyer_contact_email = ?7, updated_at = ?6
 WHERE id = ?1 AND buyer_org_id = ?2 AND status IN ${FROM_OFFERED}
   AND amount_minor = ?3 AND currency = ?4`;
const ACCEPT_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'accept', 'buyer', ?3, ?4, ?5, NULL, ?6
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
   WHERE c.id = ?2 AND c.status = 'accepted' AND c.updated_at = ?6
     AND c.accepted_amount_minor = ?4 AND c.accepted_currency = ?5)`;

const DECLINE_SQL = `UPDATE engineering_charges
   SET status = 'declined', updated_at = ?3
 WHERE id = ?1 AND buyer_org_id = ?2 AND status IN ${FROM_OFFERED}`;
const DECLINE_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'decline', 'buyer', ?3, NULL, NULL, NULL, ?4
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
   WHERE c.id = ?2 AND c.status = 'declined' AND c.updated_at = ?4)`;

const WITHDRAW_SQL = `UPDATE engineering_charges
   SET status = 'withdrawn', updated_at = ?3
 WHERE id = ?1 AND buyer_org_id = ?2 AND status IN ${FROM_WITHDRAW}`;
const WITHDRAW_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'withdraw', 'buyer', ?3, NULL, NULL, NULL, ?4
 WHERE EXISTS (SELECT 1 FROM engineering_charges c
   WHERE c.id = ?2 AND c.status = 'withdrawn' AND c.updated_at = ?4)`;

interface Authorised {
  ok: true;
  buyerOrgId: string;
}

/** The charge when `caller` is its buyer with a write role and can see its RFQ; otherwise the refusal. */
async function authorise(
  db: D1Database,
  caller: BuyerCaller,
  chargeId: string,
): Promise<Authorised | { ok: false; reason: BuyerActionFailure }> {
  if (!caller.actor?.org) return { ok: false, reason: "not_found" };
  const found = await readChargeById(db, chargeId, caller.actor.org.id);
  if (found === null || found.read.viewer !== "buyer") return { ok: false, reason: "not_found" };
  if (!(QUOTE_WRITE_ROLES as readonly string[]).includes(caller.actor.membershipRole ?? "")) {
    return { ok: false, reason: "forbidden" };
  }
  const scope = projectScope({ userId: caller.userId, actor: caller.actor });
  const rfq = await getQuoteRequestById(db, found.row.rfq_id, scope);
  if (rfq === null) return { ok: false, reason: "not_found" };
  return { ok: true, buyerOrgId: caller.actor.org.id };
}

/** A zero-change write is classified from the re-read; nothing is retried. */
async function settle(
  db: D1Database,
  chargeId: string,
  buyerOrgId: string,
  changes: number,
): Promise<BuyerActionResult> {
  const found = await readChargeById(db, chargeId, buyerOrgId);
  if (found === null || found.read.viewer !== "buyer") return { ok: false, reason: "not_found" };
  return changes === 1 ? { ok: true, read: found.read } : { ok: false, reason: "illegal_state" };
}

/** On a refused accept, a still-offered row at another amount or currency is `charge_changed`. */
async function settleAccept(
  db: D1Database,
  input: AcceptInput,
  buyerOrgId: string,
  changes: number,
): Promise<BuyerActionResult> {
  const found = await readChargeById(db, input.chargeId, buyerOrgId);
  if (found === null || found.read.viewer !== "buyer") return { ok: false, reason: "not_found" };
  if (changes === 1) return { ok: true, read: found.read };
  if (found.row.status === "offered"
      && (found.row.amount_minor !== input.amountMinor || found.row.currency !== input.currency)) {
    return { ok: false, reason: "charge_changed", read: found.read };
  }
  return { ok: false, reason: "illegal_state" };
}

export async function acceptCharge(
  db: D1Database,
  caller: BuyerCaller,
  input: AcceptInput,
  now: Date = new Date(),
): Promise<BuyerActionResult> {
  const allowed = await authorise(db, caller, input.chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(ACCEPT_SQL).bind(
      input.chargeId, allowed.buyerOrgId, input.amountMinor, input.currency,
      input.wordingVersion, at, caller.email,
    ),
    db.prepare(ACCEPT_EVENT_SQL).bind(
      eventId, input.chargeId, caller.userId,
      input.amountMinor, input.currency, at,
    ),
  ]);
  const result = await settleAccept(db, input, allowed.buyerOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) scheduleChargeNotice(input.chargeId, eventId, "accept");
  return result;
}

export async function declineCharge(
  db: D1Database,
  caller: BuyerCaller,
  chargeId: string,
  now: Date = new Date(),
): Promise<BuyerActionResult> {
  const allowed = await authorise(db, caller, chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(DECLINE_SQL).bind(chargeId, allowed.buyerOrgId, at),
    db.prepare(DECLINE_EVENT_SQL).bind(eventId, chargeId, caller.userId, at),
  ]);
  const result = await settle(db, chargeId, allowed.buyerOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) scheduleChargeNotice(chargeId, eventId, "decline");
  return result;
}

export async function withdrawCharge(
  db: D1Database,
  caller: BuyerCaller,
  chargeId: string,
  now: Date = new Date(),
): Promise<BuyerActionResult> {
  const allowed = await authorise(db, caller, chargeId);
  if (!allowed.ok) return allowed;
  const at = now.toISOString();
  const eventId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(WITHDRAW_SQL).bind(chargeId, allowed.buyerOrgId, at),
    db.prepare(WITHDRAW_EVENT_SQL).bind(eventId, chargeId, caller.userId, at),
  ]);
  const result = await settle(db, chargeId, allowed.buyerOrgId, results[0]?.meta?.changes ?? 0);
  if (result.ok) scheduleChargeNotice(chargeId, eventId, "withdraw");
  return result;
}
