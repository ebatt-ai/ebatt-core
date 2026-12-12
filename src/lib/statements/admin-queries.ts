import type { D1Database } from "@/lib/cloudflare-types";
import type {
  StatementCurrencyTotal, StatementEntry, StatementQuoteKind, StatementVendor,
  StatementVendorKind, StatementVerdict,
} from "./types";
import { statementForVendor } from "./charge-entries";
export interface AdminStatementVendor {
  vendorKey: string; vendorLabel: string; lines: number; confirmed: number;
  challenged: number; unanswered: number; confirmRate: number; reasons: string[];
  /** The same signed ledger the vendor sees, including order entries and per-currency totals. */
  entries: StatementEntry[];
  totals: StatementCurrencyTotal[];
}
interface LineRow { quoteKind: StatementQuoteKind; quoteRef: string; acceptedAt: string; vendorKind: StatementVendorKind; vendorRef: string; vendorOrgId: string | null; vendorLabel: string }
type Group = Omit<LineRow, "quoteKind" | "quoteRef" | "acceptedAt"> & { lines: number; confirmed: number; challenged: number; unanswered: number; reasons: string[] };
const GENERIC_SQL = `SELECT 'generic' AS quoteKind, q.id AS quoteRef,
       datetime(q.updated_at) AS acceptedAt, 'org' AS vendorKind,
       q.seller_org_id AS vendorRef, q.seller_org_id AS vendorOrgId,
       COALESCE(o.name, 'Vendor') AS vendorLabel
  FROM quotes q LEFT JOIN organisations o ON o.id = q.seller_org_id
 WHERE q.status = 'accepted' AND substr(q.updated_at, 1, 7) = ?1`;
const LEGACY_SQL = `SELECT 'legacy' AS quoteKind, qr.quote_request_id AS quoteRef,
       datetime(qr.reviewed_at, 'unixepoch') AS acceptedAt,
       CASE WHEN m.org_id IS NULL THEN 'manufacturer' ELSE 'org' END AS vendorKind,
       COALESCE(m.org_id, CAST(m.id AS TEXT)) AS vendorRef, m.org_id AS vendorOrgId,
       COALESCE(o.name, m.name, 'Vendor') AS vendorLabel
  FROM quote_responses qr JOIN manufacturers m ON m.id = qr.manufacturer_id
  LEFT JOIN organisations o ON o.id = m.org_id
 WHERE qr.status = 'accepted' AND qr.reviewed_at IS NOT NULL
   AND strftime('%Y-%m', qr.reviewed_at, 'unixepoch') = ?1`;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** B1: replace every email-shaped substring; the stored reason is never altered. */
export function redactEmails(value: string): string {
  return value.replace(EMAIL, "[email removed]");
}
/** R10/B1: an order entry carries its verdict; its reason is redacted like the `reasons` array. */
function redactEntry(entry: StatementEntry): StatementEntry {
  if (entry.kind !== "order" || entry.verdict === null) return entry;
  const reason = entry.verdict.reason;
  return {
    ...entry,
    verdict: { ...entry.verdict, reason: reason === null ? null : redactEmails(reason) },
  };
}
/** Every vendor's lines for one period, grouped and counted. No email and no vendor id (B1). */
export async function adminStatementReport(db: D1Database, period: string): Promise<AdminStatementVendor[]> {
  const [generic, legacy, verdicts] = await Promise.all([
    db.prepare(GENERIC_SQL).bind(period).all<LineRow>().then((r) => r.results ?? []),
    db.prepare(LEGACY_SQL).bind(period).all<LineRow>().then((r) => r.results ?? []),
    db.prepare(`SELECT quote_kind, quote_ref, verdict, reason FROM statement_line_verdicts WHERE period = ?`)
      .bind(period)
      .all<{ quote_kind: StatementQuoteKind; quote_ref: string; verdict: StatementVerdict; reason: string | null }>()
      .then((r) => r.results ?? []),
  ]);
  const byQuote = new Map(verdicts.map((v) => [`${v.quote_kind}:${v.quote_ref}`, v]));
  const rows = [...generic, ...legacy].sort((a, b) =>
    a.acceptedAt === b.acceptedAt
      ? a.quoteRef.localeCompare(b.quoteRef)
      : a.acceptedAt.localeCompare(b.acceptedAt));
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const key = `${row.vendorKind}:${row.vendorRef}`;
    const group = groups.get(key) ?? {
      vendorKind: row.vendorKind, vendorRef: row.vendorRef, vendorOrgId: row.vendorOrgId,
      vendorLabel: row.vendorLabel, lines: 0, confirmed: 0, challenged: 0, unanswered: 0, reasons: [],
    };
    group.lines += 1;
    const answer = byQuote.get(`${row.quoteKind}:${row.quoteRef}`);
    if (answer?.verdict === "confirmed") group.confirmed += 1;
    else if (answer?.verdict === "challenged") {
      group.challenged += 1;
      if (answer.reason) group.reasons.push(answer.reason);
    } else group.unanswered += 1;
    groups.set(key, group);
  }
  const sorted = Array.from(groups.values())
    .sort((a, b) => a.vendorLabel.localeCompare(b.vendorLabel) || a.vendorRef.localeCompare(b.vendorRef));
  return Promise.all(sorted.map(async (group, index) => {
    const vendor: StatementVendor = {
      kind: group.vendorKind, ref: group.vendorRef, orgId: group.vendorOrgId,
    };
    const statement = await statementForVendor(db, vendor, period);
    return {
      vendorKey: String(index), vendorLabel: group.vendorLabel, lines: group.lines,
      confirmed: group.confirmed, challenged: group.challenged, unanswered: group.unanswered,
      confirmRate: group.lines === 0 ? 0 : group.confirmed / group.lines,
      reasons: group.reasons.map(redactEmails),
      entries: statement.entries.map(redactEntry),
      totals: statement.totals,
    };
  }));
}
