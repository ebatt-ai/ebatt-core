import type { D1Database } from "@/lib/cloudflare-types";
import type {
  DesignReviewOrderRow,
  DesignReviewOrderView,
  DesignReviewScope,
} from "./types";

export interface NewDesignReviewOrder {
  userId: string;
  orgId: string | null;
  scope: DesignReviewScope;
  priceMinor: number | null;
  currency: string;
  termsVersion: string;
  termsAcceptedAt: string;
  notes: string | null;
}

/** One parameterised INSERT; project_context_id is NULL in v1 and the timestamps take their defaults. */
export async function insertDesignReviewOrder(
  db: D1Database,
  order: NewDesignReviewOrder,
): Promise<string> {
  const id = `dro_${crypto.randomUUID()}`;
  await db.prepare(
    `INSERT INTO design_review_orders
       (id, user_id, org_id, project_context_id, scope, price_minor, currency, status,
        terms_version, terms_accepted_at, notes)
     VALUES (?, ?, ?, NULL, ?, ?, ?, 'requested', ?, ?, ?)`,
  ).bind(
    id, order.userId, order.orgId, order.scope, order.priceMinor, order.currency,
    order.termsVersion, order.termsAcceptedAt, order.notes,
  ).run();
  return id;
}

/** The owner's own orders, newest first. Never consults the offer. */
export async function listDesignReviewOrdersForUser(
  db: D1Database,
  userId: string,
): Promise<DesignReviewOrderRow[]> {
  const result = await db.prepare(
    `SELECT id, user_id, org_id, project_context_id, scope, price_minor, currency, status,
            terms_version, terms_accepted_at, notes, created_at, updated_at
       FROM design_review_orders
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 100`,
  ).bind(userId).all<DesignReviewOrderRow>();
  return result.results ?? [];
}

/** The public view: camelCase, no user_id and no email. Sprint 4's admin mapper reuses this. */
export function toDesignReviewOrderView(row: DesignReviewOrderRow): DesignReviewOrderView {
  return {
    id: row.id,
    scope: row.scope,
    priceMinor: row.price_minor,
    currency: row.currency,
    status: row.status,
    termsVersion: row.terms_version,
    termsAcceptedAt: row.terms_accepted_at,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
