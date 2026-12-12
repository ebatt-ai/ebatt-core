import type { D1Database } from "@/lib/cloudflare-types";
import type { UsageQuoteTenantRow } from "./types";
function monthRange(month: string): [string, string] {
  const [year, m] = month.split("-").map(Number);
  const next = m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
  return [`${month}-01`, `${next}-01`];
}

/** Quotes issued per seller organisation (A6): one row per org, each quote counted once,
 *  label falling back from site to organisation to a literal (never an `org:` id). */
export async function monthlyQuotesByTenant(
  db: D1Database,
  opts: { month: string; tenantId?: string },
): Promise<UsageQuoteTenantRow[]> {
  const [start, end] = monthRange(opts.month);
  const tenantClause = opts.tenantId ? " AND e.tenant_id = ?" : "";
  const statement = db.prepare(
    `SELECT substr(e.occurred_at, 1, 7) AS month,
            MIN(t.id) AS tenantId,
            COALESCE(MIN(t.name), MIN(o.name), 'Unnamed organisation') AS tenantLabel,
            COUNT(DISTINCT e.id) AS quotesIssued
       FROM usage_events e
       LEFT JOIN organisations o ON o.id = e.org_id
       LEFT JOIN tenants t ON t.owner_org_id = e.org_id
      WHERE e.synthetic = 0 AND e.kind = 'quote.issued'
        AND e.occurred_at >= ? AND e.occurred_at < ?${tenantClause}
      GROUP BY month, e.org_id
      ORDER BY month DESC, quotesIssued DESC`,
  );
  const result = opts.tenantId
    ? await statement.bind(start, end, opts.tenantId).all<UsageQuoteTenantRow>()
    : await statement.bind(start, end).all<UsageQuoteTenantRow>();
  return result.results ?? [];
}
