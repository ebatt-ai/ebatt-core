/**
 * Seller-authorised quote creation from an RFQ (EBATT-664 Sprint 4; ADR-048, ADR-052).
 *
 * One read authorises the seller: an RFQ is actionable by the acting organisation iff a live
 * `site_owner`, `selected_publisher` or `derived_from_publisher` invitation names it or a linked
 * manufacturer is on its junction table (spec §2.3). Nothing else authorises;
 * `users.tenant_id → tenants.owner_org_id` is never read.
 * The write is one `db.batch` (header, lines, invitation flip), so a failed line leaves no quote.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { normalizeCountryCode } from "@/lib/project-workflow/logistics-bridge";
import { readPublicBuyerIdentity } from "./buyer-identity";
import { QUOTE_WRITE_ROLES, type Market } from "./quote-types";
import { listMarkets, quoteDate, resolveMarket, taxOnMinor } from "./markets";

export type QuoteCreateError =
  | { kind: "rfq_not_found" }
  | { kind: "seller_not_authorised" }
  | { kind: "actor_without_org" }
  | { kind: "actor_read_only" }
  | { kind: "buyer_org_missing" }
  | { kind: "self_quote" }
  | { kind: "market_not_found"; marketId: string }
  | { kind: "market_mismatch"; rfqCountry: string; marketId: string };

/** What the seller may see of the RFQ, plus the two stored facts authorisation needs. */
export interface RfqForSeller {
  id: string;
  title: string;
  status: string;
  deliveryCountry: string | null;
  deliveryRegion: string | null;
  quantity: number;
  requirementsText: string | null;
  requiredByDate: string | null;
  projectId: string | null;
  /** The buyer's stored public identity snapshot; null on a legacy RFQ (EBATT-866). */
  buyerName: string | null;
  buyerCompany: string | null;
  sellerOrgId: string; // actor.org.id
  /** `quote_requests.org_id`; nullable because 0087's backfill leaves pre-0087 rows NULL. */
  buyerOrgId: string | null;
  invited: boolean; // rfq_invitations (site_owner/selected_publisher/derived_from_publisher, not declined/expired)
  matchedVendor: boolean; // manufacturers.org_id via quote_request_manufacturers
}

export interface QuotePreview {
  rfq: Omit<RfqForSeller, "sellerOrgId" | "buyerOrgId" | "invited" | "matchedVendor">;
  sellerOrgId: string;
  buyerOrgId: string;
  /** The market the RFQ's delivery country resolves to, or null when it resolves to none. */
  suggestedMarketId: string | null;
  markets: Market[];
  existingQuoteId: string | null;
}

// Plan §18.5 split: the schemas live in quote-schemas.ts, re-exported here for existing callers.
export * from "./quote-schemas";
import type { CreateQuoteFromRfqInput } from "./quote-schemas";

interface RfqForSellerRow {
  id: string;
  title: string;
  status: string;
  delivery_country: string | null;
  delivery_region: string | null;
  quantity: number;
  requirements_text: string | null;
  required_by_date: string | null;
  project_id: string | null;
  buyer_org_id: string | null;
  invited: number;
  matched_vendor: number;
}

// Reason literals: `site_owner` is INVITATION_REASONS[0] in routing.ts; `selected_publisher` joins it in
// EBATT-679 Sprint 3 (nothing writes it before then); MT-T1-S1 (EBATT-684) writes `derived_from_publisher`.
// Status literals are INVITATION_STATUSES members.
// A7: the vendor path also requires a live junction row (qrm.status), matching the invitation path.
const RFQ_FOR_SELLER_SQL = `SELECT qr.id, qr.title, qr.status, qr.delivery_country, qr.delivery_region,
       qr.quantity, qr.requirements_text, qr.required_by_date, qr.project_id,
       qr.org_id AS buyer_org_id,
       EXISTS (SELECT 1 FROM rfq_invitations i
                WHERE i.rfq_id = qr.id AND i.invitee_org_id = ?2
                  AND i.reason IN ('site_owner', 'selected_publisher', 'derived_from_publisher')
                  AND i.status NOT IN ('declined', 'expired')) AS invited,
       EXISTS (SELECT 1 FROM quote_request_manufacturers qrm
                 JOIN manufacturers m ON m.id = qrm.manufacturer_id
                WHERE qrm.quote_request_id = qr.id AND m.org_id = ?2
                  AND qrm.status NOT IN ('declined', 'expired')) AS matched_vendor
  FROM quote_requests qr
 WHERE qr.id = ?1
   AND qr.status IN ('submitted', 'sent', 'responses_received')`;

// A5: scoped to the acting seller, so a reload never adopts another seller's draft.
const EXISTING_QUOTE_SQL = `SELECT id FROM quotes
 WHERE rfq_id = ?1 AND seller_org_id = ?2 AND status = 'draft'
 ORDER BY created_at DESC LIMIT 1`;

const QUOTE_INSERT_SQL = `INSERT INTO quotes
  (id, seller_org_id, buyer_org_id, rfq_id, project_id, version, status, firmness,
   valid_until, currency, market_id, tax_name, tax_rate_bp, tax_resolved,
   subtotal_minor, tax_minor, total_minor, importer_of_record, disclose_supplier,
   fx_snapshot_json, issued_at, created_by)
VALUES (?1, ?2, ?3, ?4, ?5, 1, 'draft', 'indicative',
        ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, ?13, ?14, ?15, NULL, NULL, ?16)`;

const LINE_INSERT_SQL = `INSERT INTO quote_lines
  (id, quote_id, line_no, kind, description, brand, model, supplier_org_id,
   sourced_from_line_id, quantity, unit_price_minor, line_total_minor, cost_minor,
   tax_rate_bp, taxable, warranty_holder_org_id, lead_time_days, confirmation,
   confirmed_at, engine_check, engine_ref, snapshot_json)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16,
        'indicative', NULL, NULL, NULL, ?17)`;

const ACCEPT_INVITATION_SQL = `UPDATE rfq_invitations
   SET status = 'accepted', updated_at = unixepoch()
 WHERE rfq_id = ?1 AND invitee_org_id = ?2 AND reason IN ('site_owner', 'selected_publisher', 'derived_from_publisher')
   AND status IN ('pending', 'sent', 'viewed')`;

function isError(value: RfqForSeller | QuoteCreateError): value is QuoteCreateError {
  return "kind" in value;
}

/** One read; authorises on (invited || matchedVendor). Errors are the failure union. */
export async function loadRfqForSeller(
  db: D1Database,
  rfqId: string,
  actor: ActorContext | undefined,
): Promise<RfqForSeller | QuoteCreateError> {
  if (!actor?.org) return { kind: "actor_without_org" };
  const row = await db
    .prepare(RFQ_FOR_SELLER_SQL)
    .bind(rfqId, actor.org.id)
    .first<RfqForSellerRow>();
  if (row === null) return { kind: "rfq_not_found" };
  // Both callers reject (!invited && !matchedVendor) before returning `rfq`, so a refused seller
  // never receives the snapshot; this reader names no email, user id or personal org.
  const buyer = await readPublicBuyerIdentity(db, row.id);
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    deliveryCountry: row.delivery_country,
    deliveryRegion: row.delivery_region,
    quantity: row.quantity,
    requirementsText: row.requirements_text,
    requiredByDate: row.required_by_date,
    projectId: row.project_id,
    buyerName: buyer.buyerName,
    buyerCompany: buyer.buyerCompany,
    sellerOrgId: actor.org.id,
    buyerOrgId: row.buyer_org_id,
    invited: row.invited !== 0,
    matchedVendor: row.matched_vendor !== 0,
  };
}

/** The RFQ summary a seller may see, the markets on offer and any draft they already hold. */
export async function loadQuotePreview(
  db: D1Database,
  rfqId: string,
  actor: ActorContext | undefined,
  now?: Date,
): Promise<QuotePreview | QuoteCreateError> {
  if (!actor?.org) return { kind: "actor_without_org" };
  const rfq = await loadRfqForSeller(db, rfqId, actor);
  if (isError(rfq)) return rfq;
  if (!rfq.invited && !rfq.matchedVendor) return { kind: "seller_not_authorised" };
  if (rfq.buyerOrgId === null) return { kind: "buyer_org_missing" };
  const at = quoteDate(now);
  const country = normalizeCountryCode(rfq.deliveryCountry ?? "");
  const rfqMarket = country ? await resolveMarket(db, country, at) : null;
  const existing = await db
    .prepare(EXISTING_QUOTE_SQL)
    .bind(rfqId, rfq.sellerOrgId)
    .first<{ id: string }>();
  return {
    rfq: {
      id: rfq.id,
      title: rfq.title,
      status: rfq.status,
      deliveryCountry: rfq.deliveryCountry,
      deliveryRegion: rfq.deliveryRegion,
      quantity: rfq.quantity,
      requirementsText: rfq.requirementsText,
      requiredByDate: rfq.requiredByDate,
      projectId: rfq.projectId,
      buyerName: rfq.buyerName,
      buyerCompany: rfq.buyerCompany,
    },
    sellerOrgId: rfq.sellerOrgId,
    buyerOrgId: rfq.buyerOrgId,
    suggestedMarketId: rfqMarket?.marketId ?? null,
    markets: await listMarkets(db, at),
    existingQuoteId: existing?.id ?? null,
  };
}

interface PricedLine {
  lineNo: number;
  lineTotalMinor: number;
  taxable: boolean;
}

/** Price every line once: rebates are never taxable and only taxable totals enter the tax base. */
function priceLines(
  lines: CreateQuoteFromRfqInput["lines"],
): { priced: PricedLine[]; subtotalMinor: number; taxableBase: number } {
  const priced: PricedLine[] = [];
  let subtotalMinor = 0;
  let taxableBase = 0;
  for (const [index, line] of lines.entries()) {
    const lineTotalMinor = line.quantity * line.unitPriceMinor;
    const taxable = line.kind === "rebate" ? false : line.taxable ?? true;
    subtotalMinor += lineTotalMinor;
    if (taxable) taxableBase += lineTotalMinor;
    priced.push({ lineNo: index + 1, lineTotalMinor, taxable });
  }
  return { priced, subtotalMinor, taxableBase };
}

/** Create a draft quote from an RFQ: one batched write, or the failing check's error. */
export async function createQuoteFromRfq(
  db: D1Database,
  input: CreateQuoteFromRfqInput,
  actor: ActorContext | undefined,
  userId: string,
  now: Date = new Date(),
): Promise<{ quoteId: string; lineCount: number } | QuoteCreateError> {
  if (!actor?.org) return { kind: "actor_without_org" };
  const sellerOrgId = actor.org.id;
  if (!(QUOTE_WRITE_ROLES as readonly string[]).includes(actor.membershipRole ?? "")) {
    return { kind: "actor_read_only" };
  }
  const rfq = await loadRfqForSeller(db, input.rfqId, actor);
  if (isError(rfq)) return rfq;
  if (!rfq.invited && !rfq.matchedVendor) return { kind: "seller_not_authorised" };
  if (rfq.buyerOrgId === null) return { kind: "buyer_org_missing" };
  if (rfq.buyerOrgId === sellerOrgId) return { kind: "self_quote" };

  const at = quoteDate(now);
  const market = await resolveMarket(db, input.marketId, at);
  if (market === null) return { kind: "market_not_found", marketId: input.marketId };
  // A delivery country that resolves to no market row constrains nothing (spec §4.5).
  const country = normalizeCountryCode(rfq.deliveryCountry ?? "");
  const rfqMarket = country ? await resolveMarket(db, country, at) : null;
  if (rfqMarket !== null && rfqMarket.marketId !== input.marketId) {
    return { kind: "market_mismatch", rfqCountry: country, marketId: input.marketId };
  }

  const { priced, subtotalMinor, taxableBase } = priceLines(input.lines);
  const taxMinor = input.importerOfRecord ? 0 : taxOnMinor(taxableBase, market.taxRateBp);
  const totalMinor = subtotalMinor + taxMinor;
  const quoteId = `q_${crypto.randomUUID()}`;

  const statements = [
    db
      .prepare(QUOTE_INSERT_SQL)
      .bind(
        quoteId,
        sellerOrgId,
        rfq.buyerOrgId,
        rfq.id,
        rfq.projectId,
        input.validUntil ?? null,
        market.currency,
        market.marketId,
        market.taxName,
        market.taxRateBp,
        subtotalMinor,
        taxMinor,
        totalMinor,
        input.importerOfRecord ?? null,
        input.discloseSupplier ? 1 : 0,
        userId,
      ),
    ...input.lines.map((line, index) =>
      db
        .prepare(LINE_INSERT_SQL)
        .bind(
          `ql_${crypto.randomUUID()}`,
          quoteId,
          priced[index].lineNo,
          line.kind,
          line.description,
          line.brand ?? null,
          line.model ?? null,
          sellerOrgId,
          line.quantity,
          line.unitPriceMinor,
          priced[index].lineTotalMinor,
          line.costMinor ?? null,
          market.taxRateBp,
          priced[index].taxable ? 1 : 0,
          sellerOrgId,
          line.leadTimeDays ?? null,
          JSON.stringify({
            kind: line.kind,
            description: line.description,
            brand: line.brand ?? null,
            model: line.model ?? null,
            quantity: line.quantity,
            unitPriceMinor: line.unitPriceMinor,
          }),
        ),
    ),
    db.prepare(ACCEPT_INVITATION_SQL).bind(rfq.id, sellerOrgId),
  ];
  await db.batch(statements);
  return { quoteId, lineCount: input.lines.length };
}
