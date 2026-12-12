/** The statement ledger's charge reads (NR_S6): the tenants gate and the charge receipt/delivery columns; no waiver or quote-line text. */
import type { D1Database } from "@/lib/cloudflare-types";
import { parseSiteSettings } from "@/lib/tenant/site-settings";
import { linesForVendor, verdictsForVendor } from "./lines";
import { toIsoUtc } from "./period";
import {
  STATEMENT_FEE_MINOR,
  type StatementChargeEntry, type StatementCreditedEntry,
  type StatementCurrencyTotal, type StatementEntry, type StatementLine,
  type StatementOrderEntry, type StatementReceivedEntry, type StatementVendor,
} from "./types";

interface SiteRow { id: string; product_name: string | null; site_settings: string | null; }
interface ReceivedRow {
  id: string; received_amount_minor: number; received_currency: string; received_at: string;
}
interface CreditedRow {
  charge_id: string; quote_id: string; currency: string;
  accepted_at: string; credited_minor: number;
}

const SITES_SQL = `SELECT id, product_name, site_settings FROM tenants
 WHERE owner_org_id = ?1 ORDER BY id`;

const RECEIVED_SQL = `SELECT id, received_amount_minor, received_currency, received_at
  FROM engineering_charges
 WHERE vendor_org_id = ?1 AND received_amount_minor IS NOT NULL
   AND received_currency IS NOT NULL AND received_at IS NOT NULL
   AND substr(received_at, 1, 7) = ?2
 ORDER BY received_at, id`;

/** §2.3: the marker NR_S4 writes at delivery, never the line's description text. */
const CREDITED_SQL = `SELECT ec.id AS charge_id, q.id AS quote_id,
       ec.credited_currency AS currency, q.updated_at AS accepted_at,
       ec.credited_amount_minor AS credited_minor
  FROM quotes q
  JOIN engineering_charges ec ON ec.delivered_quote_id = q.id
   AND ec.vendor_org_id = q.seller_org_id
   AND ec.credited_amount_minor IS NOT NULL
   AND ec.credited_currency = q.currency
 WHERE q.status = 'accepted' AND q.seller_org_id = ?1
   AND substr(q.updated_at, 1, 7) = ?2
 ORDER BY q.updated_at, q.id`;

/** True when the vendor's org owns at least one branded tenant with engineeringCharge on. */
export async function statementEntriesEnabled(
  db: D1Database, vendor: StatementVendor,
): Promise<boolean> {
  if (vendor.orgId === null) return false;
  const rows = (await db.prepare(SITES_SQL).bind(vendor.orgId).all<SiteRow>()).results ?? [];
  return rows.some((row) =>
    parseSiteSettings(row.id, row.product_name, row.site_settings).engineeringCharge);
}

export async function chargeEntriesForVendor(
  db: D1Database, vendor: StatementVendor, period: string,
): Promise<StatementChargeEntry[]> {
  if (vendor.orgId === null) return [];
  const [received, credited] = await Promise.all([
    db.prepare(RECEIVED_SQL).bind(vendor.orgId, period).all<ReceivedRow>()
      .then((r) => r.results ?? []),
    db.prepare(CREDITED_SQL).bind(vendor.orgId, period)
      .all<CreditedRow>().then((r) => r.results ?? []),
  ]);
  return [
    ...received.map((row): StatementReceivedEntry => ({
      kind: "charge_received", chargeId: row.id, at: toIsoUtc(row.received_at), period,
      currency: row.received_currency, amountMinor: row.received_amount_minor,
      feeMinor: STATEMENT_FEE_MINOR,
    })),
    ...credited.map((row): StatementCreditedEntry => ({
      kind: "charge_credited", chargeId: row.charge_id, quoteRef: row.quote_id,
      at: toIsoUtc(row.accepted_at), period, currency: row.currency,
      amountMinor: -row.credited_minor, feeMinor: STATEMENT_FEE_MINOR,
    })),
  ];
}

const entryKey = (entry: StatementEntry): string =>
  entry.kind === "order" ? `${entry.quoteKind}:${entry.quoteRef}`
    : entry.kind === "charge_received" ? `charge:${entry.chargeId}`
      : `credit:${entry.chargeId}:${entry.quoteRef}`;
const kindRank = (entry: StatementEntry): number =>
  entry.kind === "order" ? 0 : entry.kind === "charge_received" ? 1 : 2;

export function totalsForEntries(entries: readonly StatementEntry[]): StatementCurrencyTotal[] {
  const sums = new Map<string, number>();
  for (const entry of entries) {
    if (entry.amountMinor === null) continue;
    sums.set(entry.currency, (sums.get(entry.currency) ?? 0) + entry.amountMinor);
  }
  return [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, netMinor]) => ({ currency, netMinor }));
}

export async function statementForVendor(
  db: D1Database, vendor: StatementVendor, period: string,
): Promise<{
  lines: StatementLine[]; entries: StatementEntry[]; totals: StatementCurrencyTotal[];
}> {
  const [lines, verdicts, charges] = await Promise.all([
    linesForVendor(db, vendor, period, { preCredit: true }),
    verdictsForVendor(db, vendor, period),
    chargeEntriesForVendor(db, vendor, period),
  ]);
  const withVerdicts = lines.map((line) => ({
    ...line, verdict: verdicts.get(`${line.quoteKind}:${line.quoteRef}`) ?? null,
  }));
  const orders = withVerdicts.map((line): StatementOrderEntry => ({
    kind: "order", quoteKind: line.quoteKind, quoteRef: line.quoteRef,
    at: line.acceptedAt, period: line.period, currency: line.currency,
    amountMinor: line.orderValueMinor, feeMinor: STATEMENT_FEE_MINOR, verdict: line.verdict,
  }));
  const entries = [...orders, ...charges].sort((a, b) =>
    a.at === b.at
      ? kindRank(a) - kindRank(b) || entryKey(a).localeCompare(entryKey(b))
      : a.at.localeCompare(b.at));
  return { lines: withVerdicts, entries, totals: totalsForEntries(entries) };
}
