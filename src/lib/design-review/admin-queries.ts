import type { D1Database } from "@/lib/cloudflare-types";
import type {
  DesignReviewOrderRow,
  DesignReviewOrderView,
  DesignReviewStatus,
} from "./types";
import { toDesignReviewOrderView } from "./queries";

/** The operator view: the public view plus the account email (contacting the requester). */
export interface AdminDesignReviewOrder extends DesignReviewOrderView {
  userEmail: string | null;
}

interface AdminRow extends DesignReviewOrderRow {
  user_email: string | null;
}

const DEFAULT_LIMIT = 200;

/** SELECT of the thirteen columns; `u.email` is the only joined field. */
export async function listAllDesignReviewOrders(
  db: D1Database,
  limit: number = DEFAULT_LIMIT,
): Promise<AdminDesignReviewOrder[]> {
  const result = await db.prepare(
    `SELECT o.id, o.user_id, o.org_id, o.project_context_id, o.scope, o.price_minor,
            o.currency, o.status, o.terms_version, o.terms_accepted_at, o.notes,
            o.created_at, o.updated_at, u.email AS user_email
       FROM design_review_orders o
       LEFT JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at DESC
      LIMIT ?`,
  ).bind(limit).all<AdminRow>();
  return (result.results ?? []).map((row) => ({
    ...toDesignReviewOrderView(row),
    userEmail: row.user_email,
  }));
}

/** False when no row matched the id. */
export async function updateDesignReviewOrderStatus(
  db: D1Database,
  id: string,
  status: DesignReviewStatus,
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE design_review_orders SET status = ?, updated_at = datetime('now') WHERE id = ?`,
  ).bind(status, id).run();
  return (result.meta.changes ?? 0) > 0;
}
