import type { D1Database } from "@/lib/cloudflare-types";
import {
  STATEMENT_FEE_MINOR, STATEMENT_REASON_MAX_CHARS,
  type StatementLine, type StatementLineVerdictView, type StatementQuoteKind,
  type StatementVendor, type StatementVerdict,
} from "./types";
import { linesForVendor } from "./lines";
import { statementEntriesEnabled } from "./charge-entries";

/** Find the caller's own line for a quote, or null when the quote is not theirs. */
export async function findOwnLine(
  db: D1Database, vendor: StatementVendor, quoteKind: StatementQuoteKind, quoteRef: string,
): Promise<StatementLine | null> {
  const month = await acceptMonth(db, quoteKind, quoteRef);
  if (month === null) return null;
  // A3: with the ledger on, snapshot the value the vendor saw on screen (pre-credit).
  const lines = await linesForVendor(db, vendor, month, {
    preCredit: await statementEntriesEnabled(db, vendor),
  });
  return lines.find((line) => line.quoteKind === quoteKind && line.quoteRef === quoteRef) ?? null;
}

async function acceptMonth(
  db: D1Database, quoteKind: StatementQuoteKind, quoteRef: string,
): Promise<string | null> {
  if (quoteKind === "generic") {
    const row = await db.prepare(`SELECT updated_at FROM quotes WHERE id = ? AND status = 'accepted'`)
      .bind(quoteRef).first<{ updated_at: string }>();
    return row === null ? null : row.updated_at.slice(0, 7);
  }
  const row = await db.prepare(`SELECT strftime('%Y-%m', reviewed_at, 'unixepoch') AS month
        FROM quote_responses
       WHERE quote_request_id = ? AND status = 'accepted' AND reviewed_at IS NOT NULL`)
    .bind(quoteRef).first<{ month: string | null }>();
  return row?.month ?? null;
}

/**
 * One verdict per quote. A repeat replaces the answer and re-snapshots what the vendor saw; each
 * accepted answer also appends one row to `statement_line_verdict_history` in the same D1 batch.
 * Returns null when the stored row belongs to another vendor (B5): the ON CONFLICT UPDATE is
 * guarded, so another vendor's quote cannot be overwritten; the route answers 404.
 */
export async function upsertVerdict(
  db: D1Database, line: StatementLine, verdict: StatementVerdict, reason: string | null,
  decidedBy: string, now: Date = new Date(),
): Promise<StatementLineVerdictView | null> {
  const decidedAt = now.toISOString();
  const trimmed = verdict === "challenged"
    ? (reason ?? "").trim().slice(0, STATEMENT_REASON_MAX_CHARS)
    : null;
  const upsert = db.prepare(
    `INSERT INTO statement_line_verdicts
       (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period,
        verdict, reason, order_value_minor, currency, fee_minor, decided_by, decided_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT(quote_kind, quote_ref) DO UPDATE SET
       verdict = excluded.verdict, reason = excluded.reason,
       order_value_minor = excluded.order_value_minor, currency = excluded.currency,
       fee_minor = excluded.fee_minor, decided_by = excluded.decided_by,
       decided_at = excluded.decided_at
     WHERE statement_line_verdicts.vendor_kind = excluded.vendor_kind
       AND statement_line_verdicts.vendor_ref = excluded.vendor_ref`,
  ).bind(
    `slv_${crypto.randomUUID()}`,
    line.quoteKind, line.quoteRef, line.vendor.kind, line.vendor.ref, line.vendor.orgId,
    line.period, verdict, trimmed, line.orderValueMinor, line.currency, STATEMENT_FEE_MINOR,
    decidedBy, decidedAt,
  );

  // D1 executes a batch in order in one transaction, so this SELECT sees the row the upsert
  // just wrote. When the B5 guard changed zero rows the stored row belongs to another vendor,
  // so this WHERE names the new vendor and matches nothing: no history row is written.
  const history = db.prepare(
    `INSERT INTO statement_line_verdict_history
       (id, verdict_id, quote_kind, quote_ref, vendor_kind, vendor_ref, period,
        verdict, reason, order_value_minor, currency, fee_minor, decided_by, decided_at)
     SELECT ?1, v.id, v.quote_kind, v.quote_ref, v.vendor_kind, v.vendor_ref, v.period,
            v.verdict, v.reason, v.order_value_minor, v.currency, v.fee_minor,
            v.decided_by, v.decided_at
       FROM statement_line_verdicts v
      WHERE v.quote_kind = ?2 AND v.quote_ref = ?3
        AND v.vendor_kind = ?4 AND v.vendor_ref = ?5
        AND v.decided_by = ?6 AND v.decided_at = ?7`,
  ).bind(
    `slvh_${crypto.randomUUID()}`,
    line.quoteKind, line.quoteRef, line.vendor.kind, line.vendor.ref, decidedBy, decidedAt,
  );

  const [result] = await db.batch([upsert, history]);
  if ((result?.meta?.changes ?? 0) === 0) return null;
  return { verdict, reason: trimmed, decidedAt };
}
