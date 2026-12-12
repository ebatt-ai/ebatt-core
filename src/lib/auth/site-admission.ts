// Site admission (MT-P1A-S1, EBATT-651; ADR-044 rule 6). Replaces EBATT-618's TENANT_STAFF_ACCESS rule.
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorFacts } from "@/lib/orgs/types";
import { hasPendingInvitation } from "@/lib/orgs/invitations";
import { isOperatorStaff, loadActorFacts } from "@/lib/orgs/queries";

/** The account facts the rule reads (D1's 0/1 email_verified must be converted to a boolean). */
export interface SiteAccount {
  homeTenantId: string;
  emailVerified: boolean;
  accountStatus: string;
}

/**
 * Whether an account may hold a session on the site whose tenant is `siteTenantId`.
 * True for accounts registered on that site (home tenant; unchanged). Otherwise only a
 * verified, active account that is operator staff or a member of the site's owner org.
 * Users registered elsewhere stay out (ADR-040 option C). users.role and the email
 * domain confer nothing.
 */
export function canHoldSessionOnSite(account: SiteAccount, siteTenantId: string, facts: ActorFacts): boolean {
  if (account.homeTenantId === siteTenantId) return true;
  if (!account.emailVerified || account.accountStatus !== "active") return false;
  if (isOperatorStaff(facts)) return true;
  return facts.siteOwnerOrgId !== null && facts.memberships.some((m) => m.org.id === facts.siteOwnerOrgId);
}

/**
 * The rule with its one D1 read, plus one indexed invitation read on the path that would
 * otherwise refuse (EBATT-669 §2.3). Accounts registered on the site skip both reads, so
 * home-site sign-ins and session lookups cost nothing extra. Errors propagate.
 */
export async function admitOnSite(
  db: D1Database, userId: string, account: SiteAccount, siteTenantId: string,
): Promise<boolean> {
  if (account.homeTenantId === siteTenantId) return true;
  const facts = await loadActorFacts(db, userId, siteTenantId);
  if (canHoldSessionOnSite(account, siteTenantId, facts)) return true;
  // EBATT-669: a verified, active invitee of the site's owner org may sign in to accept (§2.3).
  if (!account.emailVerified || account.accountStatus !== "active" || facts.siteOwnerOrgId === null) return false;
  return hasPendingInvitation(db, userId, facts.siteOwnerOrgId);
}
