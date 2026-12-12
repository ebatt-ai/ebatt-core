/**
 * Org-scope kernel for project rows (MT-P1B-S2, EBATT-673; ADR-049 rule 2, docs/multi-tenancy/03 §2.2).
 * The one place that turns "who is asking" into the SQL predicate on project_contexts. Every SQL
 * string that reads or updates an org-owned table interpolates `orgSql` from here or names org_id
 * itself; scripts/org-scope-guard.ts enforces that.
 *
 * A2: an operator-staff actor acts in their PERSONAL organisation for project data, never in
 * `org_ebatt`; the personal org id is `org_u_<userId>` (migration 0086, ensurePersonalOrg).
 * A4: the acting org's membership is re-read inside the SQL, so a stale role/access at request
 * start can grant nothing the live membership row does not hold.
 */
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole, ProjectAccess } from "@/lib/orgs/types";

/** Roles that may change a project they can see; `viewer` is read-only. Same list as ACCEPT_SQL. */
export const PROJECT_WRITE_ROLES: readonly MembershipRole[] = ["owner", "admin", "member"];
/** Access levels that see every row of the acting org (no team entity exists; 02 §1). */
export const PROJECT_SHARED_ACCESS: readonly ProjectAccess[] = ["team", "all"];

/**
 * `org`: the request's acting org and the membership it came from.
 * `creator`: the legacy rule `user_id = ?` for a caller with no ActorContext (AI tools until
 * MT_P1B_S5, the filing primitives) or with no membership. It grants only the caller's own rows.
 */
export type ProjectScope =
  | { kind: "org"; userId: string; orgId: string; projectAccess: ProjectAccess; role: MembershipRole }
  | { kind: "creator"; userId: string };

/** A bare user id is the creator rule, so existing string callers keep their behaviour. */
export type ProjectScopeInput = ProjectScope | string;

/** A predicate fragment and its positional parameters, in order. */
export interface OrgClause {
  orgSql: string;
  orgParams: string[];
}

/** Matches no row: the write clause for a read-only scope. */
const NO_ROWS = "(0)";

/** The alias must stay a code literal: it is interpolated into SQL. `psm` is reserved. */
const ALIAS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The id of a user's personal organisation (migration 0086:69, ensurePersonalOrg). */
export function personalOrgId(userId: string): string {
  return `org_u_${userId}`;
}

/**
 * The scope of an authenticated request. No acting org → the creator rule.
 * An operator-staff actor (or any actor whose org is the operator org) resolves to the personal
 * org per A2, with the role/access the personal membership holds (owner/all).
 */
export function projectScope(ctx: { userId: string; actor?: ActorContext }): ProjectScope {
  const actor = ctx.actor;
  if (!actor?.org || !actor.membershipRole || !actor.projectAccess) {
    return { kind: "creator", userId: ctx.userId };
  }
  if (actor.org.kind === "operator") {
    return {
      kind: "org",
      userId: ctx.userId,
      orgId: personalOrgId(ctx.userId),
      projectAccess: "all",
      role: "owner",
    };
  }
  return {
    kind: "org",
    userId: ctx.userId,
    orgId: actor.org.id,
    projectAccess: actor.projectAccess,
    role: actor.membershipRole,
  };
}

/** Normalises the union; a string is the creator rule. */
export function toProjectScope(input: ProjectScopeInput): ProjectScope {
  return typeof input === "string" ? { kind: "creator", userId: input } : input;
}

/** Whether the scope may create or change projects. */
export function canWriteProjects(scope: ProjectScope): boolean {
  return scope.kind === "creator" || PROJECT_WRITE_ROLES.includes(scope.role);
}

/** The org to stamp on a new row; null lets the 0091 insert trigger assign the personal org. */
export function orgIdForInsert(input: ProjectScopeInput): string | null {
  const scope = toProjectScope(input);
  return scope.kind === "org" ? scope.orgId : null;
}

/** SQL literals for a compile-time constant list; never user input. */
function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(", ");
}

/**
 * The visibility predicate on project_contexts aliased `alias`. `write` additionally requires a
 * write role. Always parenthesised, so it can follow `AND` safely. For an org scope the membership
 * is re-read inside the subquery (A4), so its live role and access decide, not the request's copy.
 */
export function orgScope(
  alias: string,
  input: ProjectScopeInput,
  mode: "read" | "write" = "read",
): OrgClause {
  if (!ALIAS_PATTERN.test(alias) || alias === "psm") {
    throw new Error(`orgScope: invalid alias ${JSON.stringify(alias)}`);
  }
  const scope = toProjectScope(input);
  if (scope.kind === "creator") {
    return { orgSql: `(${alias}.user_id = ?)`, orgParams: [scope.userId] };
  }
  if (mode === "write" && !canWriteProjects(scope)) {
    return { orgSql: NO_ROWS, orgParams: [] };
  }
  const roleTerm = mode === "write" ? ` AND psm.role IN (${sqlList(PROJECT_WRITE_ROLES)})` : "";
  const accessTerm = `(psm.project_access IN (${sqlList(PROJECT_SHARED_ACCESS)}) OR ${alias}.user_id = ?)`;
  return {
    orgSql:
      `(${alias}.org_id = ? AND EXISTS (SELECT 1 FROM memberships psm` +
      ` WHERE psm.user_id = ? AND psm.org_id = ${alias}.org_id${roleTerm} AND ${accessTerm}))`,
    orgParams: [scope.orgId, scope.userId, scope.userId],
  };
}
