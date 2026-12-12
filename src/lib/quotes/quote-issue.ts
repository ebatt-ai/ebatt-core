/**
 * Issue a firm draft quote to its buyer (EBATT-666 Sprint 2; ADR-048 rules 1–2, docs/multi-tenancy
 * 02 I13/I14, amendments A5 and A7).
 *
 * Issuing is a separate seller action, not folded into the last line confirmation: EBATT-664
 * shipped a fully confirmed draft that its buyer reads as 404, and its landed runtime leg depends
 * on that, so the transition is its own guarded UPDATE.
 *
 * A5: every firmness condition lives inside `ISSUE_SQL` (`status = 'draft'`, the seller org,
 * `tax_resolved = 1`, an unset-but-unexpired `valid_until`, no unconfirmed line, no failed engine
 * check). The read before the write only classifies a zero-change result, so a concurrent issue or
 * a read/write race cannot issue twice or issue a quote that stopped being firm.
 *
 * A7: a seller-only action answers `not_seller` rather than disclosing that the quote exists; the
 * HTTP route maps it to 404 (the confirm route's 403 is the documented divergence).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { scheduleBackground } from "@/lib/schedule-background";
import { recordUsageEvent } from "@/lib/usage/record";
import { QUOTE_WRITE_ROLES, type QuoteView } from "./quote-types";
import { getQuoteViewForActor } from "./quote-view";

export type IssueQuoteError =
  | "quote_not_found"
  | "not_seller"
  | "read_only"
  | "not_draft"
  | "not_firm";

// `valid_until` is stored as YYYY-MM-DD (quote-schemas.ts) and `date('now')` is UTC, which is the
// SQL form of computeFirmness's "firm while validUntil >= today UTC" rule (firmness.ts).
const ISSUE_SQL = `UPDATE quotes
   SET status = 'issued', issued_at = datetime('now'), firmness = 'firm', updated_at = datetime('now')
 WHERE id = ?1 AND seller_org_id = ?2 AND status = 'draft'
   AND tax_resolved = 1
   AND valid_until IS NOT NULL AND valid_until >= date('now')
   AND NOT EXISTS (SELECT 1 FROM quote_lines l WHERE l.quote_id = ?1 AND l.confirmation <> 'confirmed')
   AND NOT EXISTS (SELECT 1 FROM quote_lines l WHERE l.quote_id = ?1 AND l.engine_check = 'fail')`;

/**
 * The request facts the HTTP route holds and this library cannot derive. Absent (an existing
 * caller or a test) means no usage event is written.
 */
export interface QuoteIssueUsage {
  tenantId: string;
  userId: string;
  email: string;
  isOperatorOrgMember: boolean;
  synthetic: boolean;
}

/**
 * Move a firm draft to `issued` and return the re-read view. Existence of a foreign quote is not
 * disclosed (`not_seller`); a role that may not write is `read_only`.
 */
export async function issueQuote(
  db: D1Database,
  quoteId: string,
  actor: ActorContext | undefined,
  now: Date = new Date(),
  usage?: QuoteIssueUsage,
): Promise<{ ok: true; view: QuoteView } | { ok: false; error: IssueQuoteError }> {
  if (!actor?.org) return { ok: false, error: "not_seller" };
  if (!(QUOTE_WRITE_ROLES as readonly string[]).includes(actor.membershipRole ?? "")) {
    return { ok: false, error: "read_only" };
  }
  const view = await getQuoteViewForActor(db, quoteId, actor, now);
  if (view === null) return { ok: false, error: "quote_not_found" };
  if (view.viewer !== "seller") return { ok: false, error: "not_seller" };
  if (view.status !== "draft") return { ok: false, error: "not_draft" };
  if (view.firmness !== "firm") return { ok: false, error: "not_firm" };

  const changed = await db.prepare(ISSUE_SQL).bind(quoteId, actor.org.id).run();
  const after = await getQuoteViewForActor(db, quoteId, actor, now);
  if (after === null) return { ok: false, error: "quote_not_found" };
  if ((changed.meta?.changes ?? 0) === 0) {
    return { ok: false, error: after.status === "draft" ? "not_firm" : "not_draft" };
  }
  if (usage) {
    scheduleBackground(
      recordUsageEvent(db, {
        kind: "quote.issued",
        tenantId: usage.tenantId,
        userId: usage.userId,
        email: usage.email,
        orgId: actor.org.id,
        isOperatorOrgMember: usage.isOperatorOrgMember,
        synthetic: usage.synthetic,
      }),
      "usage_event_schedule_failed",
    );
  }
  return { ok: true, view: after };
}
