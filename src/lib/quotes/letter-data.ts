/**
 * EBATT-870 Sprint 3 — the Letter of Intent data loader.
 *
 * Turns either a legacy RFQ plus one of its submitted responses, or a generic `q_` quote read
 * through `getQuoteViewForActor`, into the `LetterContext` Sprint 1's renderer consumes. The loader
 * authorises as it reads: the legacy path requires the caller to own the RFQ, the generic path
 * requires a buyer view of an issued, firm quote.
 *
 * Nothing here is invented. Stored values pass through unchanged and the renderer applies its own
 * one-line normalisation; only the renderer's accepted "to be agreed" placeholder fills a missing
 * date, delivery place or buyer snapshot. Money stays a `number`; the generic path divides the
 * stored minor units by 100.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { orgScope } from "@/lib/data/project-scope";
import { getQuoteViewForActor } from "./quote-view";
import type { LetterContext, LetterGoodsLine } from "./letter-of-intent";

export type LetterContextError =
  | "not_found"
  | "not_owner"
  | "not_buyer"
  | "response_not_found"
  | "invalid_state";

export interface LetterLoadAuth {
  userId: string;
  email: string;
  actor?: ActorContext;
}

interface QuoteRequestRow {
  id: string;
  user_id: string;
  title: string | null;
  status: string;
  delivery_city: string | null;
  delivery_country: string | null;
  buyer_name: string | null;
  buyer_company: string | null;
  /** Computed by the kernel's creator clause; `0` means the caller does not own this RFQ. */
  is_owner: number;
}

interface QuoteResponseRow {
  id: string;
  quote_request_id: string;
  manufacturer_name: string;
  offered_model_name: string;
  quantity_offered: number;
  unit_price_amount: number;
  unit_price_currency: string;
  total_price_amount: number | null;
  lead_time_days: number | null;
  incoterm: string | null;
  status: string;
  submitted_at: number | null;
}

interface OrganisationRow {
  id: string;
  name: string;
}

interface RfqPlaceRow {
  title: string | null;
  delivery_city: string | null;
  delivery_country: string | null;
}

const QUOTE_RESPONSE_SQL = `SELECT qr.id, qr.quote_request_id, m.name AS manufacturer_name,
       qr.offered_model_name, qr.quantity_offered, qr.unit_price_amount,
       qr.unit_price_currency, qr.total_price_amount, qr.lead_time_days,
       qr.incoterm, qr.status, qr.submitted_at
  FROM quote_responses qr JOIN manufacturers m ON m.id = qr.manufacturer_id
 WHERE qr.id = ?1`;

const PARTY_NAMES_SQL = `SELECT id, name FROM organisations WHERE id = ?1 OR id = ?2`;

// The quote view already authorised the buyer; this read still names the RFQ's own org so an
// RFQ that does not belong to that buyer org is treated as absent and the defaults apply.
const RFQ_PLACE_SQL = `SELECT title, delivery_city, delivery_country
  FROM quote_requests WHERE id = ?1 AND quote_requests.org_id = ?2`;

const AGREED = "to be agreed";
const GENERIC_DEFAULT_TITLE = "Battery purchase";
const LEGACY_OPEN_STATUSES = ["sent", "responses_received"] as const;

function formatDelivery(city: string | null, country: string | null): string {
  const parts = [city, country]
    .map((part) => (part ?? "").trim())
    .filter((part) => part !== "");
  return parts.length === 0 ? AGREED : parts.join(", ");
}

function isoDateFromUnixSeconds(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return AGREED;
  return new Date(value * 1000).toISOString().slice(0, 10);
}

function isoDateFromText(value: string | null): string {
  const firstTen = value?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(firstTen) ? firstTen : AGREED;
}

function largestLeadTime(lines: readonly { leadTimeDays: number | null }[]): number | null {
  const values = lines
    .map((line) => line.leadTimeDays)
    .filter((value): value is number => value !== null);
  return values.length === 0 ? null : Math.max(...values);
}

function goodsFromGenericLines(
  lines: ReadonlyArray<{
    description: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>,
): LetterGoodsLine[] {
  return lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPriceMinor / 100,
    lineTotal: line.lineTotalMinor / 100,
  }));
}

function defaultName(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? AGREED : trimmed;
}

async function loadLegacyLetterContext(
  db: D1Database,
  quoteId: string,
  responseId: string | null,
  auth: LetterLoadAuth,
  now: Date,
): Promise<{ ok: true; context: LetterContext } | { ok: false; error: LetterContextError }> {
  const scope = orgScope("qr", auth.userId);
  const quote = await db
    .prepare(
      `SELECT qr.id, qr.user_id, qr.title, qr.status, qr.delivery_city, qr.delivery_country,
              qr.buyer_name, qr.buyer_company,
              CASE WHEN ${scope.orgSql} THEN 1 ELSE 0 END AS is_owner
         FROM quote_requests qr
        WHERE qr.id = ?2`,
    )
    .bind(...scope.orgParams, quoteId)
    .first<QuoteRequestRow>();
  if (quote === null) return { ok: false, error: "not_found" };
  if (quote.is_owner !== 1) return { ok: false, error: "not_owner" };
  if (!(LEGACY_OPEN_STATUSES as readonly string[]).includes(quote.status)) {
    return { ok: false, error: "invalid_state" };
  }
  if (responseId === null || responseId === "") {
    return { ok: false, error: "response_not_found" };
  }
  const response = await db
    .prepare(QUOTE_RESPONSE_SQL)
    .bind(responseId)
    .first<QuoteResponseRow>();
  if (response === null || response.quote_request_id !== quoteId) {
    return { ok: false, error: "response_not_found" };
  }
  if (response.status !== "submitted") return { ok: false, error: "invalid_state" };

  const total =
    response.total_price_amount ?? response.unit_price_amount * response.quantity_offered;
  const context: LetterContext = {
    quoteId,
    responseId: response.id,
    buyerNameDefault: defaultName(quote.buyer_name),
    buyerCompany: defaultName(quote.buyer_company),
    buyerEmail: auth.email,
    supplierCompany: response.manufacturer_name,
    projectTitle: defaultName(quote.title),
    deliveryTo: formatDelivery(quote.delivery_city, quote.delivery_country),
    quoteReference: response.id,
    quoteDate: isoDateFromUnixSeconds(response.submitted_at),
    letterDate: now.toISOString().slice(0, 10),
    currency: response.unit_price_currency,
    goods: [
      {
        description: response.offered_model_name,
        quantity: response.quantity_offered,
        unitPrice: response.unit_price_amount,
        lineTotal: total,
      },
    ],
    total,
    leadTimeDays: response.lead_time_days,
    incoterm: response.incoterm,
  };
  return { ok: true, context };
}

async function loadGenericLetterContext(
  db: D1Database,
  quoteId: string,
  auth: LetterLoadAuth,
  now: Date,
): Promise<{ ok: true; context: LetterContext } | { ok: false; error: LetterContextError }> {
  const view = await getQuoteViewForActor(db, quoteId, auth.actor, now);
  if (view === null) return { ok: false, error: "not_found" };
  if (view.viewer !== "buyer") return { ok: false, error: "not_buyer" };
  if (view.status !== "issued" || view.firmness !== "firm") {
    return { ok: false, error: "invalid_state" };
  }
  if (view.buyerOrgId === null) return { ok: false, error: "not_found" };

  const partyRows = await db
    .prepare(PARTY_NAMES_SQL)
    .bind(view.buyerOrgId, view.sellerOrgId)
    .all<OrganisationRow>();
  const names = new Map((partyRows.results ?? []).map((row) => [row.id, row.name]));
  const buyerCompany = names.get(view.buyerOrgId);
  const supplierCompany = names.get(view.sellerOrgId);
  if (buyerCompany === undefined || supplierCompany === undefined) {
    return { ok: false, error: "not_found" };
  }

  let projectTitle = GENERIC_DEFAULT_TITLE;
  let deliveryTo = AGREED;
  if (view.rfqId !== null) {
    const rfq = await db
      .prepare(RFQ_PLACE_SQL)
      .bind(view.rfqId, view.buyerOrgId)
      .first<RfqPlaceRow>();
    if (rfq !== null) {
      projectTitle = defaultName(rfq.title);
      deliveryTo = formatDelivery(rfq.delivery_city, rfq.delivery_country);
    }
  }

  const context: LetterContext = {
    quoteId,
    responseId: null,
    buyerNameDefault: defaultName(view.buyerName),
    buyerCompany,
    buyerEmail: auth.email,
    supplierCompany,
    projectTitle,
    deliveryTo,
    quoteReference: view.id,
    quoteDate: isoDateFromText(view.issuedAt),
    letterDate: now.toISOString().slice(0, 10),
    currency: view.currency,
    goods: goodsFromGenericLines(view.lines),
    total: view.totalMinor / 100,
    leadTimeDays: largestLeadTime(view.lines),
    incoterm: null,
  };
  return { ok: true, context };
}

/**
 * The context a buyer's letter renders from, for a legacy RFQ + response (`responseId` required)
 * or a generic `q_` quote. `now` is injected so the letter date is testable; the route omits it.
 */
export async function loadLetterContext(
  db: D1Database,
  quoteId: string,
  responseId: string | null,
  auth: LetterLoadAuth,
  now: Date = new Date(),
): Promise<{ ok: true; context: LetterContext } | { ok: false; error: LetterContextError }> {
  return quoteId.startsWith("q_")
    ? loadGenericLetterContext(db, quoteId, auth, now)
    : loadLegacyLetterContext(db, quoteId, responseId, auth, now);
}
