/**
 * RFQ invitation inbox (MT-P1A-S2, EBATT-659; ADR-047 rule 4). One indexed read keyed by
 * invitee_org_id, joined to the RFQ, capped at INVITATION_LIST_LIMIT. Stored vocabularies are
 * mapped through `pick()`; an unknown stored value is logged and the row skipped (A7), never
 * silently mapped to the least-privileged value. Errors propagate: the route answers 500.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  INVITATION_REASONS, INVITATION_ROLES, INVITATION_STATUSES,
  type InvitationReason, type InvitationRole, type InvitationStatus,
} from "./routing";

export interface InvitationRfqSummary {
  id: string;
  title: string;
  status: string;
  deliveryCountry: string | null;
  deliveryRegion: string | null;
  createdAt: number;
  /** The stored snapshot from quote_requests; null on a pre-0116 row. Never an email or org name. */
  buyerName: string | null;
  buyerCompany: string | null;
}

export interface InvitationListItem {
  id: string;
  rfqId: string;
  inviteeOrgId: string;
  role: InvitationRole;
  reason: InvitationReason;
  status: InvitationStatus;
  slaDeadline: number | null;
  createdAt: number;
  rfq: InvitationRfqSummary;
}

interface InvitationRow {
  id: string;
  rfq_id: string;
  invitee_org_id: string;
  role: string;
  reason: string;
  status: string;
  sla_deadline: number | null;
  created_at: number;
  title: string;
  rfq_status: string;
  delivery_country: string | null;
  delivery_region: string | null;
  rfq_created_at: number;
  buyer_name: string | null;
  buyer_company: string | null;
}

/** Phase 1A inbox cap. MT-P1B-S1 adds cursor pagination with the org admin console. */
export const INVITATION_LIST_LIMIT = 50;

/** A stored vocabulary value, or null after logging: the caller skips that row (A7). */
function pick<T extends string>(
  allowed: readonly T[],
  value: string,
  field: "role" | "reason" | "status",
  rowId: string,
): T | null {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  console.warn(JSON.stringify({ event: "rfq_invitation_vocabulary", field, rowId, value }));
  return null;
}

const INVITATIONS_SQL = `SELECT i.id, i.rfq_id, i.invitee_org_id, i.role, i.reason, i.status,
       i.sla_deadline, i.created_at,
       q.title, q.status AS rfq_status, q.delivery_country, q.delivery_region,
       q.buyer_name, q.buyer_company,
       q.created_at AS rfq_created_at
  FROM rfq_invitations i
  JOIN quote_requests q ON q.id = i.rfq_id
 WHERE i.invitee_org_id = ?1
 ORDER BY i.created_at DESC, i.id DESC
 LIMIT ${INVITATION_LIST_LIMIT}`;

/** The acting organisation's invitations, newest first. Errors propagate. */
export async function listInvitationsForOrg(
  db: D1Database,
  orgId: string,
): Promise<InvitationListItem[]> {
  const rows = (await db.prepare(INVITATIONS_SQL).bind(orgId).all<InvitationRow>()).results ?? [];
  const items: InvitationListItem[] = [];
  for (const r of rows) {
    const role = pick(INVITATION_ROLES, r.role, "role", r.id);
    const reason = pick(INVITATION_REASONS, r.reason, "reason", r.id);
    const status = pick(INVITATION_STATUSES, r.status, "status", r.id);
    if (role === null || reason === null || status === null) continue;
    items.push({
      id: r.id,
      rfqId: r.rfq_id,
      inviteeOrgId: r.invitee_org_id,
      role,
      reason,
      status,
      slaDeadline: r.sla_deadline,
      createdAt: r.created_at,
      rfq: {
        id: r.rfq_id,
        title: r.title,
        status: r.rfq_status,
        deliveryCountry: r.delivery_country,
        deliveryRegion: r.delivery_region,
        createdAt: r.rfq_created_at,
        buyerName: r.buyer_name ?? null,
        buyerCompany: r.buyer_company ?? null,
      },
    });
  }
  return items;
}
