import type { D1Database } from "@/lib/cloudflare-types";
import type {
  UsageCountRow,
  UsageExternalAccountRow,
  UsageSegment,
} from "./types";

function monthRange(month: string): [string, string] {
  const [year, m] = month.split("-").map(Number);
  const next = m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
  return [`${month}-01`, `${next}-01`];
}

export async function monthlyUsageCounts(
  db: D1Database,
  opts: { month: string; tenantId?: string },
): Promise<UsageCountRow[]> {
  const [start, end] = monthRange(opts.month);
  const tenantClause = opts.tenantId ? " AND tenant_id = ?" : "";
  const statement = db.prepare(
    `SELECT substr(occurred_at, 1, 7) AS month, tenant_id AS tenantId,
            segment, kind, COUNT(*) AS count
       FROM usage_events
      WHERE synthetic = 0 AND occurred_at >= ? AND occurred_at < ?${tenantClause}
      GROUP BY month, tenant_id, segment, kind
      ORDER BY month DESC, tenant_id, segment, kind`,
  );
  const result = opts.tenantId
    ? await statement.bind(start, end, opts.tenantId).all<UsageCountRow>()
    : await statement.bind(start, end).all<UsageCountRow>();
  return result.results ?? [];
}

export async function monthlyExternalAccounts(
  db: D1Database,
  opts: { month: string; tenantId?: string },
): Promise<UsageExternalAccountRow[]> {
  const [start, end] = monthRange(opts.month);
  const tenantClause = opts.tenantId ? " AND tenant_id = ?" : "";
  const statement = db.prepare(
    `SELECT substr(occurred_at, 1, 7) AS month,
            COUNT(DISTINCT COALESCE(user_id, anon_id)) AS externalAccounts
       FROM usage_events
      WHERE synthetic = 0 AND segment = ? AND COALESCE(user_id, anon_id) IS NOT NULL
        AND occurred_at >= ? AND occurred_at < ?${tenantClause}
      GROUP BY month`,
  );
  const external: UsageSegment = "external";
  const result = opts.tenantId
    ? await statement.bind(external, start, end, opts.tenantId).all<UsageExternalAccountRow>()
    : await statement.bind(external, start, end).all<UsageExternalAccountRow>();
  return result.results ?? [];
}
