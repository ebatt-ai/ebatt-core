/**
 * D1 query functions for admin user management (EBATT-015 Sprint 2).
 * Raw SQL with parameter binding — no ORM.
 * All queries are tenant-scoped for multi-tenancy isolation.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { UserRole } from "@/lib/auth/types";

export interface AdminUserSummary {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  role: UserRole;
  domain_type: string;
  signup_date: string;
  last_login: string | null;
  account_status: string;
}

export interface AdminUserDetail extends AdminUserSummary {
  email_domain: string;
  email_verified: boolean;
  company_name: string | null;
  credits_total: number;
  credits_used: number;
  credits_remaining: number;
}

export interface PaginatedUsers {
  users: AdminUserSummary[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/** Count total users in a tenant. */
export async function getUserCount(
  db: D1Database,
  tenantId: string,
): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) as count FROM users WHERE tenant_id = ?")
    .bind(tenantId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** List users with pagination, scoped to tenant. */
export async function listUsers(
  db: D1Database,
  tenantId: string,
  page: number,
  pageSize: number,
): Promise<PaginatedUsers> {
  const total = await getUserCount(db, tenantId);
  const totalPages = Math.ceil(total / pageSize);
  const offset = (page - 1) * pageSize;

  const result = await db
    .prepare(
      `SELECT id, email, first_name, last_name, role, domain_type, signup_date, last_login, account_status
       FROM users
       WHERE tenant_id = ?
       ORDER BY signup_date DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(tenantId, pageSize, offset)
    .all<AdminUserSummary>();

  return {
    users: result.results ?? [],
    pagination: { page, pageSize, total, totalPages },
  };
}

/** Get full user detail by ID, scoped to tenant. Includes credit summary. */
export async function getUserDetail(
  db: D1Database,
  userId: string,
  tenantId: string,
): Promise<AdminUserDetail | null> {
  const user = await db
    .prepare(
      `SELECT id, email, first_name, last_name, role, domain_type, signup_date,
              last_login, account_status, email_domain, email_verified, company_name
       FROM users
       WHERE id = ? AND tenant_id = ?`,
    )
    .bind(userId, tenantId)
    .first<Omit<AdminUserDetail, "credits_total" | "credits_used" | "credits_remaining">>();

  if (!user) return null;

  const credits = await db
    .prepare(
      `SELECT COALESCE(SUM(credits_granted), 0) as credits_total,
              COALESCE(SUM(credits_used), 0) as credits_used,
              COALESCE(SUM(credits_remaining), 0) as credits_remaining
       FROM credits
       WHERE user_id = ?`,
    )
    .bind(userId)
    .first<{ credits_total: number; credits_used: number; credits_remaining: number }>();

  return {
    ...user,
    credits_total: credits?.credits_total ?? 0,
    credits_used: credits?.credits_used ?? 0,
    credits_remaining: credits?.credits_remaining ?? 0,
  };
}

/** Update a user's role. Returns number of rows changed (0 = user not found). */
export async function updateUserRole(
  db: D1Database,
  userId: string,
  role: UserRole,
  tenantId: string,
): Promise<{ changes: number }> {
  const result = await db
    .prepare(
      `UPDATE users SET role = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`,
    )
    .bind(role, new Date().toISOString(), userId, tenantId)
    .run();

  return { changes: result.meta.changes };
}

/** Count super_admins in a tenant. Used to prevent last-super_admin demotion. */
export async function countSuperAdmins(
  db: D1Database,
  tenantId: string,
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) as count FROM users WHERE tenant_id = ? AND role = 'super_admin'",
    )
    .bind(tenantId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}
