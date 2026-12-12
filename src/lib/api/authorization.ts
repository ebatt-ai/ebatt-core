/**
 * Authorization guard for role-based access control.
 * Role hierarchy: super_admin > admin > user/expert > recipient.
 *
 * `recipient` is a NEGATIVE role added in EBATT-217 — it sits below
 * `user` so that any existing `requireRole(_, 'user')` call continues
 * to deny recipients. Use `requireNonRecipient` to explicitly gate the
 * 8 paid surfaces (project creation, calculators, AI chat, save,
 * Pro-upgrade, etc.) that recipients must not access.
 *
 * `expert` is a peer role to `user` added in EBATT-225 — it sits at
 * the same hierarchy level so the consultant's session can still hit
 * read-only user surfaces while reviewing a request. The expert-only
 * dashboard at /expert-queue is gated by `requireExpert`.
 *
 * `requirePlatformRole` (MT-P0-S2, completed by MT-P1A-S1B / OD-20 / ADR-044 rule 3)
 * requires platform roles to follow membership of the operator organisation.
 */
import type { UserRole } from "@/lib/auth/types";
import type { AuthContext } from "@/lib/api/auth-middleware";

const ROLE_HIERARCHY: Record<UserRole, number> = {
  recipient: -1,
  user: 0,
  expert: 0,
  admin: 1,
  super_admin: 2,
};

export type AuthorizationResult =
  | { authorized: true }
  | { authorized: false; error: string; status: 403 };

/**
 * Check if the authenticated user meets the minimum role requirement.
 * Returns { authorized: true } on success, or { authorized: false, error, status: 403 } on failure.
 * Reads only `role`, so a server-component page gate (EBATT-566) passes its
 * getSession() user's role instead of forging an AuthContext.
 */
export function requireRole(
  context: Pick<AuthContext, "role">,
  minimumRole: UserRole,
): AuthorizationResult {
  const userLevel = ROLE_HIERARCHY[context.role] ?? 0;
  const requiredLevel = ROLE_HIERARCHY[minimumRole];

  if (userLevel >= requiredLevel) {
    return { authorized: true };
  }

  return {
    authorized: false,
    error: `This action requires ${minimumRole} role. Your current role is ${context.role}.`,
    status: 403,
  };
}

/** The roles that act on every tenant's data or the global catalogue. */
export type PlatformRole = Extract<UserRole, "admin" | "super_admin">;

/** The 403 message for a platform role held outside the operator organisation. */
export const OPERATOR_ONLY_ERROR = "This action is limited to platform operator staff.";

/**
 * Platform-administration guard (MT-P0-S2, completed by MT-P1A-S1B / OD-20 / ADR-044 rule 3).
 * Passes only when the caller meets `minimumRole` on the role hierarchy (same rule and message
 * as requireRole) AND the request's ActorContext says the caller is a member of the operator
 * organisation. `users.tenant_id` confers nothing: an `admin` of a branded tenant is a branded-tenant admin,
 * never a platform admin, and an operator-org member whose role is `user` still fails the
 * hierarchy. A missing actor fails closed.
 */
export function requirePlatformRole(
  context: Pick<AuthContext, "role"> & { actor?: AuthContext["actor"] },
  minimumRole: PlatformRole,
): AuthorizationResult {
  const byRole = requireRole(context, minimumRole);
  if (!byRole.authorized) return byRole;
  if (context.actor?.isOperatorStaff !== true) {
    return { authorized: false, error: OPERATOR_ONLY_ERROR, status: 403 };
  }
  return { authorized: true };
}

/**
 * Negative-RBAC guard for EBATT-217. Returns a discriminated union with
 * status 401 when no auth context is supplied (caller already failed
 * `authenticateRequest`) and status 403 when the caller's role is
 * `recipient`. All other roles pass.
 *
 * Pattern intentionally mirrors `requireRole` (return-based, not throw-
 * based) for consistency with the existing repo convention. Routes wire
 * it as: authenticateRequest → requireNonRecipient → userOwnsDoc.
 */
export type NonRecipientResult =
  | { authorized: true }
  | { authorized: false; error: string; status: 401 | 403 };

export function requireNonRecipient(
  context: AuthContext | null | undefined,
): NonRecipientResult {
  if (!context) {
    return {
      authorized: false,
      error: "unauthenticated",
      status: 401,
    };
  }
  if (context.role === "recipient") {
    return {
      authorized: false,
      error: "forbidden_for_recipient",
      status: 403,
    };
  }
  return { authorized: true };
}

/**
 * Positive-RBAC guard for EBATT-225. Returns 401 when no auth context
 * is supplied and 403 when the caller's role is anything other than
 * `expert`. Used to gate /expert-queue routes and the consultant
 * dashboard surface. Mirrors `requireNonRecipient` shape so route
 * handlers can keep the existing chain pattern.
 */
export type ExpertGuardResult =
  | { authorized: true }
  | { authorized: false; error: string; status: 401 | 403 };

export function requireExpert(
  context: AuthContext | null | undefined,
): ExpertGuardResult {
  if (!context) {
    return {
      authorized: false,
      error: "unauthenticated",
      status: 401,
    };
  }
  if (context.role !== "expert") {
    return {
      authorized: false,
      error: "forbidden_expert_only",
      status: 403,
    };
  }
  return { authorized: true };
}

/**
 * EBATT-287: the /expert-queue surface (listing + claim + reply) is open to
 * `expert` AND `super_admin`. super_admin is the platform owner acting as the
 * in-house reviewer; the role is left as super_admin (single-valued role —
 * flipping to expert would strip super_admin and lock the account out of admin
 * surfaces, so ITEM 4's role mutation was dropped in favour of this widening).
 *
 * SECURITY — this is an explicit two-role ALLOWLIST, not a hierarchy minimum.
 * In ROLE_HIERARCHY `expert` and `user` both sit at level 0, so a
 * `requireRole(ctx, "expert")` check would admit `user` (0 >= 0) and `admin`
 * (1 >= 0) too — a privilege-escalation bug. `admin` is intentionally DENIED
 * here even though it outranks `expert` in the hierarchy.
 */
export function isExpertQueueRole(role: UserRole): boolean {
  return role === "expert" || role === "super_admin";
}

/**
 * Positive-RBAC guard for the EBATT-287 widening. Returns 401 when no auth
 * context is supplied and 403 when the caller is not `expert` or `super_admin`.
 * Reuses ExpertGuardResult and mirrors requireExpert's shape so route handlers
 * swap the call with no structural change. The 403 error string is kept as
 * "forbidden_expert_only" for parity with requireExpert.
 */
export function requireExpertOrSuperAdmin(
  context: AuthContext | null | undefined,
): ExpertGuardResult {
  if (!context) {
    return { authorized: false, error: "unauthenticated", status: 401 };
  }
  if (!isExpertQueueRole(context.role)) {
    return { authorized: false, error: "forbidden_expert_only", status: 403 };
  }
  return { authorized: true };
}
