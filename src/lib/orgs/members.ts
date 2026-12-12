/**
 * Organisation members — reads and writes (EBATT-669 Sprints 4–5; spec §5).
 *
 * Sprint 5 adds `changeMember`/`removeMember` with A1's last-owner predicates and A2's actor
 * guards inside each statement; `admin-guard.ts` is only the fast pre-check. The org id and actor
 * id always come from the server-side ActorContext, never from the request body or path.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  MEMBERSHIP_ROLES, MEMBERSHIP_SOURCES, PROJECT_ACCESS_LEVELS,
  type MembershipRole, type MembershipSource, type OrgMemberView, type ProjectAccess,
} from "./types";

/** One memberships row joined with its user. */
interface MemberRow {
  user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  role: string | null;
  project_access: string | null;
  source: string | null;
  created_at: string;
}

/** The one column list both statements use, so they cannot drift. */
const MEMBER_COLUMNS = `m.user_id, u.email, u.first_name, u.last_name,
  m.role, m.project_access, m.source, m.created_at`;
const MEMBER_FROM = `FROM memberships m JOIN users u ON u.id = m.user_id`;

/** A stored vocabulary value, or `fallback` (the least-privileged value) when unknown. */
function pick<T extends string>(allowed: readonly T[], value: string | null, fallback: T): T {
  return (allowed as readonly string[]).includes(value ?? "") ? (value as T) : fallback;
}

function toView(row: MemberRow): OrgMemberView {
  return {
    userId: row.user_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: pick<MembershipRole>(MEMBERSHIP_ROLES, row.role, "viewer"),
    projectAccess: pick<ProjectAccess>(PROJECT_ACCESS_LEVELS, row.project_access, "own"),
    source: pick<MembershipSource>(MEMBERSHIP_SOURCES, row.source, "operator"),
    joinedAt: row.created_at,
  };
}

/** Every member of the org, oldest first, then by email. */
export async function listMembers(db: D1Database, orgId: string): Promise<OrgMemberView[]> {
  const rows = (await db.prepare(
    `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM} WHERE m.org_id = ?1 ORDER BY m.created_at, u.email`,
  ).bind(orgId).all<MemberRow>()).results ?? [];
  return rows.map(toView);
}

/** One member of THIS org, or null when the user is not a member of it. */
export async function getMember(
  db: D1Database, orgId: string, userId: string,
): Promise<OrgMemberView | null> {
  const row = await db.prepare(
    `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM} WHERE m.org_id = ?1 AND m.user_id = ?2`,
  ).bind(orgId, userId).first<MemberRow>();
  return row ? toView(row) : null;
}

/** A2: the actor (?3) is an owner/admin of the org (?1) at the moment of the write. */
const ACTOR_MANAGES = `EXISTS (SELECT 1 FROM memberships a WHERE a.org_id = ?1 AND a.user_id = ?3
  AND a.role IN ('owner','admin'))`;
/** A2: the actor (?3) is an owner of the org (?1), computed in SQL, not taken from the ActorContext. */
const ACTOR_OWNS = `EXISTS (SELECT 1 FROM memberships a WHERE a.org_id = ?1 AND a.user_id = ?3 AND a.role = 'owner')`;
/** A1: another owner remains after the target row changes (the outer row is the target membership). */
const OTHER_OWNER = `(SELECT COUNT(*) FROM memberships o WHERE o.org_id = ?1 AND o.role = 'owner') > 1`;

/** A2: a guarded write's outcome. `vendor_join` is the removal A1's DELETE refuses to perform. */
export type MemberWriteResult = "ok" | "not_found" | "forbidden" | "vendor_join" | "last_owner";

/** The requested change, or the removal marker, as the classifier reads it. */
type WriteChange = "remove" | { role?: MembershipRole };

interface ClassifyRow {
  target_role: string | null;
  target_source: string | null;
  actor_role: string | null;
}

/**
 * A2: classify a zero-change guarded write from one re-read. Pure, so the ordering is readable
 * on its own. One inexact case: if a second owner is added between the write and this read, a
 * refusal that really was "last owner" is still reported as `last_owner`; a retry then succeeds.
 */
function classifyRow(row: ClassifyRow | null, change: WriteChange): MemberWriteResult {
  if (!row) return "forbidden";
  if (row.actor_role !== "owner" && row.actor_role !== "admin") return "forbidden";
  const actorIsOwner = row.actor_role === "owner";
  if (row.target_role === null) return "not_found";
  if (row.target_role === "owner" && !actorIsOwner) return "forbidden";
  if (change !== "remove" && change.role === "owner" && !actorIsOwner) return "forbidden";
  if (change === "remove" && row.target_source === "vendor_join") return "vendor_join";
  return "last_owner";
}

/** The classifier's one read: the target's role and source, and the actor's role. */
async function classify(
  db: D1Database, orgId: string, userId: string, actorUserId: string, change: WriteChange,
): Promise<MemberWriteResult> {
  const row = await db.prepare(
    `SELECT (SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?2) AS target_role,
            (SELECT source FROM memberships WHERE org_id = ?1 AND user_id = ?2) AS target_source,
            (SELECT role FROM memberships WHERE org_id = ?1 AND user_id = ?3) AS actor_role`,
  ).bind(orgId, userId, actorUserId).first<ClassifyRow>();
  return classifyRow(row, change);
}

/**
 * Changes a member's role and/or project access. A1's last-owner rule and A2's actor guard are
 * predicates of the same UPDATE, so a demotion between authentication and the write still fails;
 * a zero-change is classified from one re-read. The change's role, when it is `owner`, needs an
 * owner actor. `change` must carry at least one key (the route enforces it).
 */
export async function changeMember(
  db: D1Database, orgId: string, userId: string, actorUserId: string,
  change: { role?: MembershipRole; projectAccess?: ProjectAccess },
): Promise<MemberWriteResult> {
  const result = await db.prepare(
    `UPDATE memberships SET role = COALESCE(?4, role), project_access = COALESCE(?5, project_access)
      WHERE org_id = ?1 AND user_id = ?2
        AND ${ACTOR_MANAGES}
        AND (role <> 'owner' OR ${ACTOR_OWNS})
        AND (?4 IS NULL OR ?4 <> 'owner' OR ${ACTOR_OWNS})
        AND (role <> 'owner' OR COALESCE(?4, role) = 'owner' OR ${OTHER_OWNER})`,
  ).bind(orgId, userId, actorUserId, change.role ?? null, change.projectAccess ?? null).run();
  if ((result.meta?.changes ?? 0) === 1) return "ok";
  return classify(db, orgId, userId, actorUserId, change);
}

/**
 * Removes a member, then revokes that address's pending invitations so a forgotten invitation
 * cannot re-add them at the next sign-in. A1's last-owner rule, A2's actor guard and the
 * vendor-join limit are predicates of the DELETE; the invitation UPDATE fires only when the
 * membership row is gone. A zero-change is classified from one re-read.
 */
export async function removeMember(
  db: D1Database, orgId: string, userId: string, actorUserId: string,
): Promise<MemberWriteResult> {
  const results = await db.batch([
    db.prepare(
      `DELETE FROM memberships
        WHERE org_id = ?1 AND user_id = ?2
          AND ${ACTOR_MANAGES}
          AND (role <> 'owner' OR ${ACTOR_OWNS})
          AND source <> 'vendor_join'
          AND (role <> 'owner' OR ${OTHER_OWNER})`,
    ).bind(orgId, userId, actorUserId),
    db.prepare(
      `UPDATE org_invitations SET status = 'revoked', updated_at = datetime('now')
        WHERE org_id = ?1 AND status = 'pending'
          AND email = (SELECT lower(u.email) FROM users u WHERE u.id = ?2)
          AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ?1 AND m.user_id = ?2)
          AND ${ACTOR_MANAGES}`,
    ).bind(orgId, userId, actorUserId),
  ]);
  if ((results[0]?.meta?.changes ?? 0) === 1) return "ok";
  return classify(db, orgId, userId, actorUserId, "remove");
}
