import type { D1Database } from "@/lib/cloudflare-types";
import { acceptInvitationsByEmail } from "./invitations";
import {
  CAPABILITIES, MEMBERSHIP_ROLES, OPERATOR_ORG_ID, ORG_KINDS, PROJECT_ACCESS_LEVELS,
  type ActorFacts, type Capability, type MembershipFact,
} from "./types";

interface FactRow {
  site_owner_org_id: string | null;
  org_id: string | null;
  slug: string | null;
  kind: string | null;
  name: string | null;
  role: string | null;
  project_access: string | null;
  can_see_cost: number | null;
  acting_org_id: string | null;
  capabilities: string | null;
}

const ACTING_NONE = "NULL AS acting_org_id";
// ?3 = session id. user_id is matched too, so another user's session id selects nothing.
const ACTING_FROM_SESSION =
  "(SELECT s.acting_org_id FROM user_sessions s WHERE s.id = ?3 AND s.user_id = ?1) AS acting_org_id";

// One read. LEFT JOINs so a user with no membership still yields the site's owner org;
// rows whose org is missing or suspended come back with org_id NULL and are dropped.
// The session variant adds one scalar subquery on user_sessions' primary key, so it is still one read.
function factsSql(withSession: boolean): string {
  return `SELECT t.owner_org_id AS site_owner_org_id, o.id AS org_id, o.slug, o.kind, o.name,
       m.role, m.project_access, m.can_see_cost, ${withSession ? ACTING_FROM_SESSION : ACTING_NONE},
       (SELECT group_concat(g.capability) FROM capability_grants g
         WHERE g.org_id = o.id AND g.status = 'active') AS capabilities
  FROM tenants t
  LEFT JOIN memberships m ON m.user_id = ?1
  LEFT JOIN organisations o ON o.id = m.org_id AND o.status = 'active'
 WHERE t.id = ?2
 ORDER BY o.id`;
}

/** Hoisted so the SQL is built once per process, not per request. */
const FACTS_SQL_SESSIONLESS = factsSql(false);
const FACTS_SQL_WITH_SESSION = factsSql(true);

/** A stored vocabulary value, or `fallback` (the least-privileged value) when unknown. */
function pick<T extends string>(allowed: readonly T[], value: string | null, fallback: T): T {
  return (allowed as readonly string[]).includes(value ?? "") ? (value as T) : fallback;
}

function toFact(r: FactRow): MembershipFact {
  const caps = (r.capabilities ?? "").split(",");
  return {
    org: { id: r.org_id as string, slug: r.slug ?? "", kind: pick(ORG_KINDS, r.kind, "business"), name: r.name ?? "" },
    role: pick(MEMBERSHIP_ROLES, r.role, "viewer"),
    projectAccess: pick(PROJECT_ACCESS_LEVELS, r.project_access, "own"),
    canSeeCost: r.can_see_cost === 1,
    capabilities: CAPABILITIES.filter((c): c is Capability => caps.includes(c)),
  };
}

/**
 * The user's memberships in active orgs (with active grants), the site's owner org and, when a
 * `sessionId` is given, that session's stored acting org (user_sessions.acting_org_id). Errors propagate.
 */
export async function loadActorFacts(
  db: D1Database, userId: string, siteTenantId: string, sessionId?: string,
): Promise<ActorFacts> {
  const stmt = db.prepare(sessionId !== undefined ? FACTS_SQL_WITH_SESSION : FACTS_SQL_SESSIONLESS);
  const bound = sessionId !== undefined ? stmt.bind(userId, siteTenantId, sessionId) : stmt.bind(userId, siteTenantId);
  const rows = (await bound.all<FactRow>()).results ?? [];
  const facts: ActorFacts = {
    siteOwnerOrgId: rows[0]?.site_owner_org_id ?? null,
    memberships: rows.filter((r) => r.org_id !== null).map(toFact),
  };
  // Only the session variant returns the column; the sessionless shape stays byte-equal to today's.
  if (sessionId !== undefined) facts.actingOrgId = rows[0]?.acting_org_id ?? null;
  return facts;
}

const SET_ACTING_SQL = `UPDATE user_sessions SET acting_org_id = ?3
 WHERE id = ?1 AND user_id = ?2
   AND (?3 IS NULL OR EXISTS (SELECT 1 FROM memberships m JOIN organisations o ON o.id = m.org_id
         WHERE m.user_id = ?2 AND m.org_id = ?3 AND o.status = 'active'))`;

/**
 * Stores (or clears, `orgId` null) the session's acting org. False when the session is not the
 * user's or the org is not one of their active memberships. Errors propagate.
 */
export async function setActingOrg(
  db: D1Database, sessionId: string, userId: string, orgId: string | null,
): Promise<boolean> {
  const result = await db.prepare(SET_ACTING_SQL).bind(sessionId, userId, orgId).run();
  return (result.meta?.changes ?? 0) === 1;
}

/** Member of the operator organisation (ADR-044 rule 3). Id AND kind must match. */
export function isOperatorStaff(facts: ActorFacts): boolean {
  return facts.memberships.some((m) => m.org.id === OPERATOR_ORG_ID && m.org.kind === "operator");
}

/**
 * Creates the user's personal organisation and owner membership if absent (OD-19, 02 I4; the
 * sign-in half of migration 0086's backfill). Ids are the migration's scheme, so the two are
 * idempotent with each other. Amendment A5: the two statements run in one db.batch (implicit
 * transaction). Errors propagate; the sign-in caller's helper catches and logs.
 */
export async function ensurePersonalOrg(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT OR IGNORE INTO organisations (id, slug, kind, name, personal_user_id)
       VALUES ('org_u_' || ?1, 'u-' || ?1, 'personal', 'Personal workspace', ?1)`,
    ).bind(userId),
    db.prepare(
      `INSERT OR IGNORE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
       VALUES (?1, 'org_u_' || ?1, 'owner', 'all', 1, 'signup')`,
    ).bind(userId),
  ]);
}

/**
 * Joins the user to a vendor organisation when a VERIFIED, ACTIVE manufacturer_users row carries
 * the same email (ADR-044 rule 5). Amendment A2 adds account_status, matching the portal
 * (src/lib/manufacturer-auth/session.ts:112). manufacturers.org_id is set only for approved
 * vendors (0086 step 6). An existing membership is left alone, so an operator-set role survives.
 */
export async function joinVendorOrgByEmail(db: D1Database, userId: string, email: string): Promise<void> {
  await db.prepare(
    `INSERT OR IGNORE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
     SELECT ?1, m.org_id, 'member', 'own', 0, 'vendor_join'
       FROM manufacturer_users mu JOIN manufacturers m ON m.id = mu.manufacturer_id
      WHERE lower(mu.email) = lower(?2) AND mu.email_verified = 1
        AND mu.account_status = 'active' AND m.org_id IS NOT NULL`,
  ).bind(userId, email).run();
}

/**
 * The three sign-in hooks in FK order (personal org, vendor join, invitations; the org row before
 * its membership). Errors propagate (spec §5 test 5).
 */
export async function ensureSignInOrgs(db: D1Database, userId: string, email: string): Promise<void> {
  await ensurePersonalOrg(db, userId);
  await joinVendorOrgByEmail(db, userId, email);
  await acceptInvitationsByEmail(db, userId, email);
}

/**
 * Amendment A5: the one helper `src/lib/auth/user.ts` calls. It owns the try/catch and the
 * structured log and never throws. No hook confers site admission: invitation admission is
 * decided earlier, in `admitOnSite` (EBATT-669 §2.3).
 */
export async function runSignInOrgHooks(db: D1Database, userId: string, email: string): Promise<void> {
  try {
    await ensureSignInOrgs(db, userId, email);
  } catch (error) {
    console.error(JSON.stringify({
      event: "sign_in_orgs_failed",
      userId,
      error: error instanceof Error ? error.message : String(error),
    }));
  }
}
