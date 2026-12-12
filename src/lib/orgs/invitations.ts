/**
 * Organisation invitations (MT-P1B-S1, EBATT-669 Sprint 3; migration 0089).
 *
 * `acceptInvitationsByEmail` runs as the third sign-in hook (src/lib/orgs/queries.ts) and backs
 * `admitOnSite`'s invitee branch (spec §2.3). Amendment A2 keeps the actor guard inside each
 * write, not in a pre-read; amendment A3 re-checks the inviter at acceptance, so an invitation
 * from a demoted or deleted owner/admin stays pending and is logged instead of accepted.
 *
 * This module imports nothing from ./queries — the hook calls it, never the other way round.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import {
  MEMBERSHIP_ROLES, PROJECT_ACCESS_LEVELS,
  type MembershipRole, type OrgInvitationView, type ProjectAccess,
} from "./types";

export const INVITATION_TTL_DAYS = 14;
const TTL_MODIFIER = `+${INVITATION_TTL_DAYS} days`;

/** A stored vocabulary value, or `fallback` (the least-privileged value) when unknown. */
function pick<T extends string>(allowed: readonly T[], value: string | null, fallback: T): T {
  return (allowed as readonly string[]).includes(value ?? "") ? (value as T) : fallback;
}

/**
 * A3: a pending, unexpired invitation of an active org whose inviter is still an owner, or an
 * admin when the invitation does not grant owner. Alias `i` = org_invitations.
 */
const ACCEPTABLE = `i.status = 'pending' AND i.expires_at > datetime('now')
  AND EXISTS (SELECT 1 FROM organisations o WHERE o.id = i.org_id AND o.status = 'active')
  AND EXISTS (SELECT 1 FROM memberships a WHERE a.org_id = i.org_id AND a.user_id = i.invited_by
              AND (a.role = 'owner' OR (a.role = 'admin' AND i.role <> 'owner')))`;

/** A2: the actor (?actor) may grant `role` (?role) in org ?org. Same rule as roleGrantDenial. */
const actorMayInvite = (org: string, actor: string, role: string): string =>
  `EXISTS (SELECT 1 FROM memberships a WHERE a.org_id = ${org} AND a.user_id = ${actor}
           AND (a.role = 'owner' OR (a.role = 'admin' AND ${role} <> 'owner')))`;

export type CreateInvitationResult =
  | { kind: "created"; invitation: OrgInvitationView }
  | { kind: "already_member" }
  | { kind: "forbidden" };

/** A2: a guarded write's zero-change outcome, classified from a re-read. */
export type InvitationWriteResult = "ok" | "not_found" | "forbidden";

interface InvitationIdRow {
  id: string;
}

/**
 * Accepts every pending invitation for the address that passes A3, then marks them accepted. One
 * `db.batch` of three statements: insert (OR IGNORE) the memberships, mark those invitations
 * accepted, then read whichever pending row of an active org survives — those are the ones A3
 * refused. All refused ids are logged once (never the address). Errors propagate; the caller
 * `runSignInOrgHooks` logs and continues.
 */
export async function acceptInvitationsByEmail(db: D1Database, userId: string, email: string): Promise<void> {
  const address = email.trim().toLowerCase();
  const results = await db.batch([
    db.prepare(
      `INSERT OR IGNORE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source, created_by)
       SELECT ?1, i.org_id, i.role, i.project_access, 0, 'invitation', i.invited_by
         FROM org_invitations i WHERE i.email = ?2 AND ${ACCEPTABLE}`,
    ).bind(userId, address),
    db.prepare(
      `UPDATE org_invitations SET status = 'accepted', accepted_by = ?1, updated_at = datetime('now')
        WHERE id IN (SELECT i.id FROM org_invitations i WHERE i.email = ?2 AND ${ACCEPTABLE})`,
    ).bind(userId, address),
    db.prepare(
      `SELECT i.id AS id FROM org_invitations i
         JOIN organisations o ON o.id = i.org_id AND o.status = 'active'
        WHERE i.email = ?1 AND i.status = 'pending' AND i.expires_at > datetime('now')`,
    ).bind(address),
  ]);
  const refused = (results[2]?.results ?? []) as InvitationIdRow[];
  if (refused.length > 0) {
    console.warn(JSON.stringify({
      event: "org_invitation_not_accepted",
      userId,
      reason: "inviter_not_entitled",
      invitationIds: refused.map((row) => row.id),
    }));
  }
}

/**
 * Creates (or replaces) a pending invitation. A2: both writes carry the actor guard, so a caller
 * who is not still an owner/admin — or an admin granting owner — inserts nothing and revokes
 * nothing. Two concurrent invites for one address serialise inside the batch, so the partial
 * unique index is not hit. Errors propagate.
 */
export async function createInvitation(db: D1Database, input: {
  orgId: string; email: string; role: MembershipRole; projectAccess: ProjectAccess; invitedBy: string;
}): Promise<CreateInvitationResult> {
  const email = input.email.trim().toLowerCase();
  const member = await db.prepare(
    `SELECT 1 AS hit FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ?1 AND lower(u.email) = ?2 LIMIT 1`,
  ).bind(input.orgId, email).first<{ hit: number }>();
  if (member) return { kind: "already_member" };

  const id = `inv_${crypto.randomUUID()}`;
  const results = await db.batch([
    db.prepare(
      `UPDATE org_invitations SET status = 'revoked', updated_at = datetime('now')
        WHERE org_id = ?1 AND email = ?2 AND status = 'pending'
          AND ${actorMayInvite("?1", "?3", "?4")}`,
    ).bind(input.orgId, email, input.invitedBy, input.role),
    db.prepare(
      `INSERT INTO org_invitations (id, org_id, email, role, project_access, invited_by, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, datetime('now', ?7)
        WHERE ${actorMayInvite("?2", "?6", "?4")}`,
    ).bind(id, input.orgId, email, input.role, input.projectAccess, input.invitedBy, TTL_MODIFIER),
  ]);
  if ((results[1]?.meta?.changes ?? 0) !== 1) return { kind: "forbidden" };

  const row = await db.prepare(`SELECT expires_at FROM org_invitations WHERE id = ?1`)
    .bind(id).first<{ expires_at: string }>();
  return {
    kind: "created",
    invitation: {
      id, email, role: input.role, projectAccess: input.projectAccess,
      expiresAt: row?.expires_at ?? "", expired: false,
    },
  };
}

/**
 * Revokes a pending invitation. A2: the guard is in the UPDATE. A zero-change result is
 * classified from one re-read of the actor's role, so a caller demoted mid-request gets
 * "forbidden" rather than a misleading "not_found".
 */
export async function revokeInvitation(
  db: D1Database, orgId: string, id: string, actorUserId: string,
): Promise<InvitationWriteResult> {
  const result = await db.prepare(
    `UPDATE org_invitations SET status = 'revoked', updated_at = datetime('now')
      WHERE id = ?1 AND org_id = ?2 AND status = 'pending'
        AND EXISTS (SELECT 1 FROM memberships a WHERE a.org_id = ?2 AND a.user_id = ?3
                    AND a.role IN ('owner','admin'))`,
  ).bind(id, orgId, actorUserId).run();
  if ((result.meta?.changes ?? 0) === 1) return "ok";
  const actor = await db.prepare(
    `SELECT 1 AS hit FROM memberships WHERE org_id = ?1 AND user_id = ?2
      AND role IN ('owner','admin') LIMIT 1`,
  ).bind(orgId, actorUserId).first<{ hit: number }>();
  return actor ? "not_found" : "forbidden";
}

interface PendingRow {
  id: string;
  email: string;
  role: string | null;
  project_access: string | null;
  expires_at: string;
  expired: number | null;
}

/** Pending invitations of the org, oldest first, with expiry computed by SQLite. */
export async function listPendingInvitations(db: D1Database, orgId: string): Promise<OrgInvitationView[]> {
  const rows = (await db.prepare(
    `SELECT id, email, role, project_access, expires_at,
            CASE WHEN expires_at <= datetime('now') THEN 1 ELSE 0 END AS expired
       FROM org_invitations WHERE org_id = ?1 AND status = 'pending' ORDER BY created_at`,
  ).bind(orgId).all<PendingRow>()).results ?? [];
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: pick(MEMBERSHIP_ROLES, row.role, "viewer"),
    projectAccess: pick(PROJECT_ACCESS_LEVELS, row.project_access, "own"),
    expiresAt: row.expires_at,
    expired: row.expired === 1,
  }));
}

/**
 * Whether the user holds an invitation their own acceptance would accept (A3): pending,
 * unexpired, address matches case-insensitively, org active and the inviter still entitled.
 */
export async function hasPendingInvitation(db: D1Database, userId: string, orgId: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS hit FROM org_invitations i JOIN users u ON lower(u.email) = i.email
      WHERE u.id = ?1 AND i.org_id = ?2 AND ${ACCEPTABLE} LIMIT 1`,
  ).bind(userId, orgId).first<{ hit: number }>();
  return row !== null;
}
