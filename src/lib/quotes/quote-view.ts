/**
 * Party-scoped generic quote read and line confirmation (EBATT-664 Sprint 5; ADR-048 rule 3,
 * docs/multi-tenancy/02 I13/I15, amendment A9).
 *
 * `quotes.firmness` is only a cache the confirm path refreshes; every read recomputes firmness
 * from the stored lines, `valid_until` and tax resolution through `computeFirmness` (02 I13), so a
 * stale or hand-edited cache column never reaches a caller. A draft quote is seller-only (A9): a
 * buyer gets `null`, which the legacy route answers as 404.
 *
 * Cost masking (I15): `cost_minor` and `sourced_from_line_id` are visible only to a seller member
 * with `canSeeCost`; a buyer sees the supplier org only when the seller disclosed it.
 *
 * Errors propagate: malformed stored JSON throws, and the route's existing catch answers 500 — the
 * same policy as `markets.ts`, never a silent default that would hide corrupted line terms.
 *
 * `lineHistory` (EBATT-666) is derived on every read from the RFQ's stored source and the stored
 * quote lines; it is never stored. A malformed source yields `[]` rather than throwing: the source
 * is buyer-supplied and opaque, unlike the seller-written line terms whose corruption a 500 must
 * surface.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import {
  EQUIPMENT_SOURCE_TYPE,
  parseEquipmentRfqSourceData,
  type EquipmentRfqSourceData,
} from "./equipment-rfq";
import { readPublicBuyerIdentity } from "./buyer-identity";
import { computeFirmness } from "./firmness";
import { INDICATIVE_ENVELOPE_LABEL, VENDOR_CONFIRMED_LABEL } from "./labels";
import {
  QUOTE_WRITE_ROLES,
  type EngineCheck,
  type Firmness,
  type GenericQuoteStatus,
  type Quote,
  type QuoteLine,
  type QuoteLineConfirmation,
  type QuoteLineHistory,
  type QuoteLineHistoryEntry,
  type QuoteLineKind,
  type QuoteView,
} from "./quote-types";

interface QuoteRow {
  id: string; seller_org_id: string; buyer_org_id: string | null; rfq_id: string | null;
  project_id: string | null; version: number; status: string; firmness: string;
  valid_until: string | null; currency: string; market_id: string; tax_name: string;
  tax_rate_bp: number; tax_resolved: number; subtotal_minor: number; tax_minor: number;
  total_minor: number; importer_of_record: string | null; disclose_supplier: number;
  fx_snapshot_json: string | null; issued_at: string | null;
}

interface QuoteLineRow {
  id: string; quote_id: string; line_no: number; kind: string; description: string;
  brand: string | null; model: string | null; supplier_org_id: string | null;
  sourced_from_line_id: string | null; quantity: number; unit_price_minor: number;
  line_total_minor: number; cost_minor: number | null; tax_rate_bp: number; taxable: number;
  warranty_holder_org_id: string | null; lead_time_days: number | null; confirmation: string;
  confirmed_at: string | null; engine_check: string | null; engine_ref: string | null;
  snapshot_json: string;
}

const QUOTE_SQL = `SELECT id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status,
       firmness, valid_until, currency, market_id, tax_name, tax_rate_bp, tax_resolved,
       subtotal_minor, tax_minor, total_minor, importer_of_record, disclose_supplier,
       fx_snapshot_json, issued_at
  FROM quotes WHERE id = ?1`;

const SOURCE_SQL = `SELECT source_type, source_data_json FROM quote_requests WHERE id = ?1`;

const LINES_SQL = `SELECT id, quote_id, line_no, kind, description, brand, model, supplier_org_id,
       sourced_from_line_id, quantity, unit_price_minor, line_total_minor, cost_minor,
       tax_rate_bp, taxable, warranty_holder_org_id, lead_time_days, confirmation,
       confirmed_at, engine_check, engine_ref, snapshot_json
  FROM quote_lines WHERE quote_id = ?1 ORDER BY line_no`;

// A11: the draft condition lives inside the UPDATE, so a quote issued between the header read and
// this write cannot be confirmed. The status read below only classifies a zero-change result.
const CONFIRM_LINE_SQL = `UPDATE quote_lines
   SET confirmation = 'confirmed',
       confirmed_at = COALESCE(confirmed_at, datetime('now')),
       updated_at   = datetime('now')
 WHERE quote_id = ?1 AND line_no = ?2
   AND EXISTS (SELECT 1 FROM quotes q WHERE q.id = ?1 AND q.status = 'draft')`;

const SELLER_SQL = `SELECT seller_org_id FROM quotes WHERE id = ?1`;
const STATUS_SQL = `SELECT status FROM quotes WHERE id = ?1`;
/** Defence in depth (A11): the cache refresh cannot move `updated_at` on a non-draft quote. */
export const FIRMNESS_SQL = `UPDATE quotes SET firmness = ?1, updated_at = datetime('now') WHERE id = ?2 AND status = 'draft'`;

function toQuote(row: QuoteRow): Quote {
  return {
    id: row.id,
    sellerOrgId: row.seller_org_id,
    buyerOrgId: row.buyer_org_id,
    rfqId: row.rfq_id,
    projectId: row.project_id,
    version: row.version,
    status: row.status as GenericQuoteStatus,
    firmness: row.firmness as Firmness,
    validUntil: row.valid_until,
    currency: row.currency,
    marketId: row.market_id,
    taxName: row.tax_name,
    taxRateBp: row.tax_rate_bp,
    taxResolved: row.tax_resolved !== 0,
    subtotalMinor: row.subtotal_minor,
    taxMinor: row.tax_minor,
    totalMinor: row.total_minor,
    importerOfRecord: row.importer_of_record,
    discloseSupplier: row.disclose_supplier !== 0,
    fxSnapshot: row.fx_snapshot_json === null ? null : JSON.parse(row.fx_snapshot_json),
    issuedAt: row.issued_at,
  };
}

/** I15 masking: seller-only fields need `canSeeCost`; the supplier name needs disclosure. */
function toLine(
  row: QuoteLineRow,
  viewer: "seller" | "buyer",
  canSeeCost: boolean,
  discloseSupplier: boolean,
): QuoteLine {
  const sellerView = viewer === "seller" && canSeeCost;
  return {
    id: row.id,
    quoteId: row.quote_id,
    lineNo: row.line_no,
    kind: row.kind as QuoteLineKind,
    description: row.description,
    brand: row.brand,
    model: row.model,
    supplierOrgId: viewer === "buyer" && !discloseSupplier ? null : row.supplier_org_id,
    sourcedFromLineId: sellerView ? row.sourced_from_line_id : null,
    quantity: row.quantity,
    unitPriceMinor: row.unit_price_minor,
    lineTotalMinor: row.line_total_minor,
    costMinor: sellerView ? row.cost_minor : null,
    taxRateBp: row.tax_rate_bp,
    taxable: row.taxable !== 0,
    warrantyHolderOrgId: row.warranty_holder_org_id,
    leadTimeDays: row.lead_time_days,
    confirmation: row.confirmation as QuoteLineConfirmation,
    confirmedAt: row.confirmed_at,
    engineCheck: row.engine_check as EngineCheck | null,
    engineRef: row.engine_ref,
    snapshot: JSON.parse(row.snapshot_json),
  };
}

/**
 * Envelope entries from the stored RFQ source, confirmed entries from stored quote lines.
 * A1: a confirmed entry carries only quote-line facts — its own `model` and null envelope
 * fields — so nothing in it can be attributed to the source.
 */
function buildLineHistory(
  source: EquipmentRfqSourceData,
  lines: QuoteLine[],
  currency: string,
): QuoteLineHistory[] {
  const bySource = new Map(source.lines.map((line) => [line.lineNo, line]));
  const byQuote = new Map(lines.map((line) => [line.lineNo, line]));
  const numbers = [...new Set([...bySource.keys(), ...byQuote.keys()])].sort((a, b) => a - b);
  return numbers.map((lineNo) => {
    const src = bySource.get(lineNo);
    const line = byQuote.get(lineNo);
    const entries: QuoteLineHistoryEntry[] = [];
    if (src) {
      entries.push({
        state: "envelope", label: INDICATIVE_ENVELOPE_LABEL, at: null, modelNumber: src.modelNumber,
        ...src.envelope, unitPriceMinor: src.indicative.unitPriceMinor, currency: src.indicative.currency,
      });
    }
    if (line?.confirmation === "confirmed") {
      entries.push({
        state: "confirmed", label: VENDOR_CONFIRMED_LABEL, at: line.confirmedAt,
        modelNumber: line.model, ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
        unitPriceMinor: line.unitPriceMinor, currency,
      });
    }
    return { lineNo, entries };
  }).filter((history) => history.entries.length > 0);
}

/** `[]` unless the RFQ is an `equipment_rack` RFQ whose stored source parses. */
async function loadLineHistory(
  db: D1Database,
  rfqId: string,
  lines: QuoteLine[],
  currency: string,
): Promise<QuoteLineHistory[]> {
  const rfq = await db.prepare(SOURCE_SQL).bind(rfqId)
    .first<{ source_type: string; source_data_json: string | null }>();
  if (rfq === null || rfq.source_type !== EQUIPMENT_SOURCE_TYPE) return [];
  const source = parseEquipmentRfqSourceData(rfq.source_data_json);
  return source === null ? [] : buildLineHistory(source, lines, currency);
}

/**
 * The quote as its seller or buyer may see it, or `null` for absent, foreign or (A9) buyer-read
 * draft rows. `createQuoteFromRfq` refuses a self quote, so the seller check wins deterministically
 * for a row that could never be produced through the API.
 */
export async function getQuoteViewForActor(
  db: D1Database,
  quoteId: string,
  actor: ActorContext | undefined,
  now: Date = new Date(),
): Promise<QuoteView | null> {
  if (!actor?.org) return null;
  const row = await db.prepare(QUOTE_SQL).bind(quoteId).first<QuoteRow>();
  if (row === null) return null;
  const isSeller = row.seller_org_id === actor.org.id;
  const isBuyer = row.buyer_org_id === actor.org.id;
  if (!isSeller && !isBuyer) return null;
  const viewer = isSeller ? "seller" : "buyer";
  if (viewer === "buyer" && row.status === "draft") return null;

  const lineRows = (await db.prepare(LINES_SQL).bind(quoteId).all<QuoteLineRow>()).results ?? [];
  const lines = lineRows.map((line) =>
    toLine(line, viewer, actor.canSeeCost, row.disclose_supplier !== 0),
  );
  const { firmness, reasons } = computeFirmness({
    lines: lineRows.map((line) => ({
      confirmation: line.confirmation as QuoteLineConfirmation,
      engineCheck: line.engine_check as EngineCheck | null,
    })),
    validUntil: row.valid_until,
    taxResolved: row.tax_resolved !== 0,
    now,
  });
  const lineHistory: QuoteLineHistory[] = row.rfq_id === null
    ? []
    : await loadLineHistory(db, row.rfq_id, lines, row.currency);
  // The seller/buyer check above already authorised the quote; the reader names no
  // contact column and returns null/null for a quote with no RFQ or a legacy RFQ (EBATT-866).
  const buyer =
    row.rfq_id === null
      ? { buyerName: null, buyerCompany: null }
      : await readPublicBuyerIdentity(db, row.rfq_id);
  return {
    ...toQuote(row),
    buyerName: buyer.buyerName,
    buyerCompany: buyer.buyerCompany,
    firmness,
    firmnessReasons: reasons,
    viewer,
    lines,
    lineHistory,
  };
}

export type ConfirmQuoteError =
  | "quote_not_found"
  | "not_seller"
  | "read_only"
  | "not_draft"
  | "line_not_found";

/**
 * Confirm one line of a draft quote and return the refreshed view. Existence of a foreign quote is
 * not disclosed (`not_seller`); a role that may not write is `read_only`.
 */
export async function confirmQuoteLine(
  db: D1Database,
  quoteId: string,
  lineNo: number,
  actor: ActorContext | undefined,
  now: Date = new Date(),
): Promise<{ ok: true; view: QuoteView } | { ok: false; error: ConfirmQuoteError }> {
  if (!actor?.org) return { ok: false, error: "not_seller" };
  if (!(QUOTE_WRITE_ROLES as readonly string[]).includes(actor.membershipRole ?? "")) {
    return { ok: false, error: "read_only" };
  }
  const head = await db.prepare(SELLER_SQL).bind(quoteId).first<{ seller_org_id: string }>();
  if (head === null) return { ok: false, error: "quote_not_found" };
  if (head.seller_org_id !== actor.org.id) return { ok: false, error: "not_seller" };

  const changed = await db.prepare(CONFIRM_LINE_SQL).bind(quoteId, lineNo).run();
  if ((changed.meta?.changes ?? 0) === 0) {
    const status = await db.prepare(STATUS_SQL).bind(quoteId).first<{ status: string }>();
    if (status === null) return { ok: false, error: "quote_not_found" };
    if (status.status !== "draft") return { ok: false, error: "not_draft" };
    return { ok: false, error: "line_not_found" };
  }

  const view = await getQuoteViewForActor(db, quoteId, actor, now);
  if (view === null) return { ok: false, error: "quote_not_found" };
  await db.prepare(FIRMNESS_SQL).bind(view.firmness, quoteId).run();
  return { ok: true, view };
}
