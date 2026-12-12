/**
 * Organisation admin rules (MT-P1B-S1, EBATT-669 Sprint 3; spec §2.2 rules 1–4).
 *
 * Pure: no D1, no request state. These are the fast pre-checks a route answers with before it
 * touches the database. They are NOT the enforcement: the SQL predicates inside
 * `src/lib/orgs/invitations.ts` (and Sprint 5's `members.ts`) re-check the actor in the same
 * statement as the write (amendment A2), so a demotion between authentication and the write still
 * fails.
 */
import type { ActorContext } from "./actor-context";
import type { MembershipRole, MembershipSource } from "./types";

/** A refusal a route returns verbatim. */
export interface Denial {
  status: 403 | 409;
  message: string;
}

const MANAGERS: readonly MembershipRole[] = ["owner", "admin"];

/** Rule 4: a vendor-join membership cannot be removed; it returns at the next sign-in. */
export const VENDOR_JOIN_DENIAL: Denial = {
  status: 409,
  message: "This membership comes from the vendor portal account and returns at the next sign-in; ask the platform operator.",
};

/** Rule 1: an owner or admin of a business acting org, and nothing else. */
export function orgAdminDenial(actor: ActorContext | undefined): Denial | null {
  const org = actor?.org;
  if (!org || !actor?.membershipRole) return { status: 403, message: "You have no acting organisation." };
  if (org.kind === "operator") return { status: 403, message: "Operator organisation membership is managed by the platform operator." };
  if (org.kind !== "business") return { status: 403, message: "Members are managed only for business organisations." };
  if (!MANAGERS.includes(actor.membershipRole)) return { status: 403, message: `Only an owner or admin of ${org.name} can manage members.` };
  return null;
}

/** Rule 2: only an owner may grant the owner role. */
export function roleGrantDenial(actorRole: MembershipRole, granted: MembershipRole): Denial | null {
  return granted === "owner" && actorRole !== "owner"
    ? { status: 403, message: "Only an owner can grant the owner role." } : null;
}

/** Rules 2 and 4: changing/removing an owner, and the vendor-join membership that returns on sign-in. */
export function memberChangeDenial(
  actorRole: MembershipRole,
  target: { role: MembershipRole; source: MembershipSource },
  change: "remove" | { role?: MembershipRole },
): Denial | null {
  if (target.role === "owner" && actorRole !== "owner") return { status: 403, message: "Only an owner can change or remove an owner." };
  if (change === "remove") {
    return target.source === "vendor_join" ? VENDOR_JOIN_DENIAL : null;
  }
  return change.role ? roleGrantDenial(actorRole, change.role) : null;
}
