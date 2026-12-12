/**
 * ActorContext (MT-P1A-S1B, EBATT-656; ADR-044 rule 2, docs/multi-tenancy/02 I2). One acting
 * organisation per request. The acting org is the session's stored choice
 * (user_sessions.acting_org_id, EBATT-669) when it is still one of the caller's active memberships;
 * otherwise the site's owner org when the caller is a member of it; otherwise the caller's personal
 * org. The Host never decides data ownership: facts.siteOwnerOrgId only selects among memberships
 * the caller already holds.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { isOperatorStaff, loadActorFacts } from "./queries";
import type {
  ActorFacts, Capability, MembershipRole, OrgSummary, ProjectAccess,
} from "./types";

/** The acting organisation and the membership it came from. Null means "no membership". */
export interface ActorContext {
  /**
   * The acting org, or null when the caller holds no membership (a user created after migration
   * 0086 whose first sign-in hook has not run yet). Never a suspended org: loadActorFacts drops
   * those rows.
   */
  org: OrgSummary | null;
  membershipRole: MembershipRole | null;
  projectAccess: ProjectAccess | null;
  canSeeCost: boolean;
  /** Active capability grants of the acting org (ADR-045). */
  capabilities: Capability[];
  /** ADR-044 rule 3: a member of the operator organisation. Read by requirePlatformRole. */
  isOperatorStaff: boolean;
}

/**
 * The pure rule, no D1. The session's stored choice wins only when the caller still holds that
 * membership (facts.actingOrgId may name a foreign or removed org, which selects nothing); then the
 * site's owner org when the caller is a member of it; otherwise the personal org (kind "personal",
 * OD-19). A membership of a suspended org is already absent from facts.memberships.
 */
export function resolveActorContext(facts: ActorFacts): ActorContext {
  const chosen = facts.actingOrgId
    ? facts.memberships.find((m) => m.org.id === facts.actingOrgId) ?? null
    : null;
  const siteOwner = facts.siteOwnerOrgId
    ? facts.memberships.find((m) => m.org.id === facts.siteOwnerOrgId) ?? null
    : null;
  const acting = chosen ?? siteOwner ?? facts.memberships.find((m) => m.org.kind === "personal") ?? null;
  return {
    org: acting?.org ?? null,
    membershipRole: acting?.role ?? null,
    projectAccess: acting?.projectAccess ?? null,
    canSeeCost: acting?.canSeeCost ?? false,
    capabilities: acting?.capabilities ?? [],
    isOperatorStaff: isOperatorStaff(facts),
  };
}

/**
 * The rule with its one D1 read. `sessionId` (the cookie path, EBATT-669) supplies the stored
 * acting-org choice; omitted on the API-key path. Errors propagate; the caller produces no context
 * (fail closed).
 */
export async function loadActorContext(
  db: D1Database,
  userId: string,
  siteTenantId: string,
  sessionId?: string,
): Promise<ActorContext> {
  return resolveActorContext(await loadActorFacts(db, userId, siteTenantId, sessionId));
}
