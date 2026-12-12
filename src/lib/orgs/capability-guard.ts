/**
 * Capability + membership-role pre-check (EBATT-671 Sprint 4, spec §4.6;
 * ADR-045). Pure: no D1, no request state. This is the fast pre-check a route
 * answers with before it touches the database. It is NOT the enforcement: the
 * A1 SQL guard inside every publisher write re-checks the actor (membership,
 * active C1 grant, active org) in the same statement, so a demotion between
 * authentication and the write still fails (the `admin-guard.ts:3-8` rule).
 */
import type { ActorContext } from "./actor-context";
import type { Capability, MembershipRole } from "./types";

/** A refusal a route returns verbatim; success carries the acting org id. */
export type CapabilityGuardResult =
  | { authorized: true; orgId: string }
  | { authorized: false; error: string; status: 403 };

/** The acting org must hold `capability` (active grants only) and the caller's
 *  membership role must be in `roles`. A missing actor or org fails closed. */
export function requireOrgCapability(
  actor: ActorContext | undefined,
  capability: Capability,
  roles: readonly MembershipRole[],
): CapabilityGuardResult {
  if (!actor?.org) {
    return { authorized: false, status: 403, error: "You have no acting organisation." };
  }
  if (!actor.capabilities.includes(capability)) {
    return {
      authorized: false,
      status: 403,
      error: `${actor.org.name} does not hold capability ${capability}.`,
    };
  }
  if (!actor.membershipRole || !roles.includes(actor.membershipRole)) {
    return {
      authorized: false,
      status: 403,
      error: `This action requires the ${roles.join(" or ")} role in ${actor.org.name}.`,
    };
  }
  return { authorized: true, orgId: actor.org.id };
}
