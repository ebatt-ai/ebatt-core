import type { D1Database } from "@/lib/cloudflare-types";
import type { AuthResultAllowAnon } from "@/lib/api/auth-middleware";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { classifySegment } from "./segment";
import type { UsageEventKind, UsageSegment } from "./types";

export interface UsageContext {
  tenantId: string;
  userId: string | null;
  anonId: string | null;
  orgId: string | null;
  email: string | null;
  isOperatorOrgMember: boolean;
}

export interface UsageEventInput extends Partial<UsageContext> {
  kind: UsageEventKind;
  tenantId: string;
  synthetic: boolean;
  occurredAt?: string;
}

/** The session/anon facts every calculation route already holds. */
export function usageContextFromAuth(
  auth: Extract<AuthResultAllowAnon, { success: true }>,
): UsageContext {
  if (auth.anon) {
    return {
      tenantId: auth.context.tenantId,
      userId: null,
      anonId: auth.context.anonId,
      orgId: null,
      email: null,
      isOperatorOrgMember: false,
    };
  }
  return {
    tenantId: auth.context.tenantId,
    userId: auth.context.userId,
    anonId: null,
    orgId: auth.context.actor?.org?.id ?? null,
    email: auth.context.email,
    isOperatorOrgMember: auth.context.actor?.isOperatorStaff === true,
  };
}

/** One insert; a failed write is logged and never thrown into the caller. */
export async function recordUsageEvent(db: D1Database, input: UsageEventInput): Promise<void> {
  try {
    const segment = await resolveSegment(db, input);
    await db.prepare(
      `INSERT INTO usage_events
         (id, occurred_at, kind, tenant_id, org_id, user_id, anon_id, segment, synthetic)
       VALUES (?, COALESCE(?, datetime('now')), ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      `ue_${crypto.randomUUID()}`,
      input.occurredAt ?? null,
      input.kind,
      input.tenantId,
      input.orgId ?? null,
      input.userId ?? null,
      input.anonId ?? null,
      segment,
      input.synthetic ? 1 : 0,
    ).run();
  } catch (error) {
    console.log(JSON.stringify({
      event: "usage_event_write_failed",
      kind: input.kind,
      tenantId: input.tenantId,
      error: error instanceof Error ? error.message : String(error),
    }));
  }
}

async function resolveSegment(db: D1Database, input: UsageEventInput): Promise<UsageSegment> {
  let email = input.email ?? null;
  let orgId = input.orgId ?? null;
  let isOperator = input.isOperatorOrgMember === true;
  if (input.userId && (email === null || orgId === null)) {
    const facts = await loadSegmentFactsForUser(db, input.userId);
    email = email ?? facts.email;
    orgId = orgId ?? facts.orgId;
    isOperator = isOperator || facts.isOperatorOrgMember;
  }
  const ownsNonDefaultTenant = orgId ? await orgOwnsNonDefaultTenant(db, orgId) : false;
  return classifySegment({ email, isOperatorOrgMember: isOperator, ownsNonDefaultTenant });
}

/** A bare `email` projection keeps this site inside the column census guard. */
export async function loadSegmentFactsForUser(
  db: D1Database,
  userId: string,
): Promise<{ email: string | null; orgId: string | null; isOperatorOrgMember: boolean }> {
  const user = await db
    .prepare(`SELECT email FROM users WHERE id = ?`)
    .bind(userId)
    .first<{ email: string | null }>();
  const operator = await db
    .prepare(
      `SELECT 1 AS ok FROM memberships m
         JOIN organisations o ON o.id = m.org_id
        WHERE m.user_id = ? AND o.id = ? AND o.kind = 'operator' LIMIT 1`,
    )
    .bind(userId, OPERATOR_ORG_ID)
    .first<{ ok: number }>();
  const membership = await db
    .prepare(
      `SELECT m.org_id AS orgId FROM memberships m
         JOIN organisations o ON o.id = m.org_id
        WHERE m.user_id = ? AND o.status = 'active'
        ORDER BY CASE o.kind WHEN 'operator' THEN 0 WHEN 'business' THEN 1 ELSE 2 END
        LIMIT 1`,
    )
    .bind(userId)
    .first<{ orgId: string }>();
  return {
    email: user?.email ?? null,
    orgId: membership?.orgId ?? null,
    isOperatorOrgMember: operator !== null,
  };
}

async function orgOwnsNonDefaultTenant(db: D1Database, orgId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS ok FROM tenants WHERE owner_org_id = ? AND id <> ? LIMIT 1`)
    .bind(orgId, DEFAULT_TENANT_ID)
    .first<{ ok: number }>();
  return row !== null;
}
