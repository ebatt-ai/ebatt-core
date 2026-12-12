/**
 * D1 reads and the request write for engineering charges (EBATT-894; plan §6–§7). Every read of
 * a charge table names buyer_org_id or vendor_org_id bound to the caller's organisation (ADR-049,
 * stretched: two owning organisations, no org_id). quote_requests is never named here: callers
 * read it through getQuoteRequestById, and the vendor view's buyer identity comes from
 * readPublicBuyerIdentity.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { readPublicBuyerIdentity } from "@/lib/quotes/buyer-identity";
import { scheduleChargeNotice } from "./notify";
import type { EngineeringChargeEventRow } from "./types";
import {
  toBuyerChargeView, toBuyerHistory, toVendorChargeView, toVendorHistory,
  type BuyerChargeView, type ChargeHistoryEntry, type ChargeRowWithSite,
  type VendorChargeView, type VendorHistoryEntry,
} from "./view";

export type ChargeRead =
  | { viewer: "buyer"; charge: BuyerChargeView | null; history: ChargeHistoryEntry[] }
  | { viewer: "vendor"; charge: VendorChargeView | null; history: VendorHistoryEntry[] };

export interface ChargeRequestInput {
  rfqId: string;
  siteId: string;
  vendorOrgId: string;
  buyerOrgId: string;
  buyerUserId: string;
  note: string | null;
}

export type ChargeRequestResult =
  | { ok: true; charge: BuyerChargeView }
  | { ok: false; error: "open_charge_exists" };

const CHARGE_SELECT = `SELECT ec.*, t.display_name AS vendor_display_name
  FROM engineering_charges ec JOIN tenants t ON t.id = ec.site_id`;
const LATEST_FOR_BUYER_SQL = `${CHARGE_SELECT}
 WHERE ec.rfq_id = ?1 AND ec.buyer_org_id = ?2 ORDER BY ec.rowid DESC LIMIT 1`;
const LATEST_FOR_VENDOR_SQL = `${CHARGE_SELECT}
 WHERE ec.rfq_id = ?1 AND ec.vendor_org_id = ?2 ORDER BY ec.rowid DESC LIMIT 1`;
const BY_ID_FOR_ORG_SQL = `${CHARGE_SELECT}
 WHERE ec.id = ?1 AND (ec.buyer_org_id = ?2 OR ec.vendor_org_id = ?2)`;
const HISTORY_SQL = `SELECT e.event, e.actor_side, e.actor_user_id, e.amount_minor, e.currency, e.at
  FROM engineering_charge_events e JOIN engineering_charges c ON c.id = e.charge_id
 WHERE e.charge_id = ?1 AND (c.buyer_org_id = ?2 OR c.vendor_org_id = ?2)
 ORDER BY e.at, e.rowid`;
// Any status: a vendor keeps read access to an RFQ it was invited to after the invitation lapses.
const SITE_OWNER_INVITED_SQL = `SELECT 1 AS invited FROM rfq_invitations
 WHERE rfq_id = ?1 AND invitee_org_id = ?2 AND reason = 'site_owner'`;

const INSERT_CHARGE_SQL = `INSERT INTO engineering_charges
  (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status, buyer_note)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'requested', ?7)`;
// Pipeline lesson "guard a batch's dependent writes": the event lands only beside its row.
const INSERT_REQUEST_EVENT_SQL = `INSERT INTO engineering_charge_events
  (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, notice_status, at)
SELECT ?1, ?2, 'request', 'buyer', ?3, NULL, NULL, NULL, ?4
 WHERE EXISTS (SELECT 1 FROM engineering_charges c WHERE c.id = ?2 AND c.status = 'requested')`;

/** idx_engineering_charges_open; D1 and node:sqlite both carry SQLite's text in the message. */
const UNIQUE_VIOLATION = /UNIQUE constraint failed/;

async function historyRows(db: D1Database, chargeId: string, orgId: string): Promise<EngineeringChargeEventRow[]> {
  const res = await db.prepare(HISTORY_SQL).bind(chargeId, orgId).all<EngineeringChargeEventRow>();
  return res.results ?? [];
}

/** One batch: the charge and its `request` event, or neither (the open index refuses a second). */
export async function insertChargeRequest(
  db: D1Database,
  input: ChargeRequestInput,
  now: Date = new Date(),
): Promise<ChargeRequestResult> {
  const id = `ec_${crypto.randomUUID()}`;
  const eventId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare(INSERT_CHARGE_SQL).bind(
        id, input.rfqId, input.siteId, input.vendorOrgId, input.buyerOrgId, input.buyerUserId, input.note,
      ),
      db.prepare(INSERT_REQUEST_EVENT_SQL).bind(eventId, id, input.buyerUserId, now.toISOString()),
    ]);
  } catch (error) {
    if (error instanceof Error && UNIQUE_VIOLATION.test(error.message)) {
      return { ok: false, error: "open_charge_exists" };
    }
    throw error;
  }
  const row = await db.prepare(BY_ID_FOR_ORG_SQL).bind(id, input.buyerOrgId).first<ChargeRowWithSite>();
  if (row === null) throw new Error(`engineering charge ${id} not readable after insert`);
  scheduleChargeNotice(id, eventId, "request");
  return { ok: true, charge: toBuyerChargeView(row) };
}

/** The buyer org's latest charge on the RFQ (open or closed), and its history. */
export async function readBuyerCharge(db: D1Database, rfqId: string, buyerOrgId: string): Promise<ChargeRead> {
  const row = await db.prepare(LATEST_FOR_BUYER_SQL).bind(rfqId, buyerOrgId).first<ChargeRowWithSite>();
  return buyerRead(db, row, buyerOrgId);
}

/** Null when the org neither holds a charge on the RFQ nor was invited to it as site owner. */
export async function readVendorCharge(db: D1Database, rfqId: string, vendorOrgId: string): Promise<ChargeRead | null> {
  const row = await db.prepare(LATEST_FOR_VENDOR_SQL).bind(rfqId, vendorOrgId).first<ChargeRowWithSite>();
  if (row !== null) return vendorRead(db, row, vendorOrgId);
  const invited = await db.prepare(SITE_OWNER_INVITED_SQL).bind(rfqId, vendorOrgId).first<{ invited: number }>();
  return invited === null ? null : { viewer: "vendor", charge: null, history: [] };
}

/** The charge when `orgId` is its vendor or buyer org; which side the caller is on decides the view. */
export async function readChargeById(
  db: D1Database,
  id: string,
  orgId: string,
): Promise<{ row: ChargeRowWithSite; read: ChargeRead } | null> {
  const row = await db.prepare(BY_ID_FOR_ORG_SQL).bind(id, orgId).first<ChargeRowWithSite>();
  if (row === null) return null;
  const read = row.vendor_org_id === orgId ? await vendorRead(db, row, orgId) : await buyerRead(db, row, orgId);
  return { row, read };
}

async function buyerRead(db: D1Database, row: ChargeRowWithSite | null, orgId: string): Promise<ChargeRead> {
  if (row === null) return { viewer: "buyer", charge: null, history: [] };
  return { viewer: "buyer", charge: toBuyerChargeView(row), history: toBuyerHistory(await historyRows(db, row.id, orgId)) };
}

async function vendorRead(db: D1Database, row: ChargeRowWithSite, orgId: string): Promise<ChargeRead> {
  const buyer = await readPublicBuyerIdentity(db, row.rfq_id);
  const history = toVendorHistory(await historyRows(db, row.id, orgId));
  return { viewer: "vendor", charge: toVendorChargeView(row, buyer), history };
}
