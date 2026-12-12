/**
 * Manufacturer portal session management.
 * Parallel auth pool isolated from engineer sessions.
 * Cookie: ebatt_mfr_session, path: /, TTL: 30 days.
 * Magic link logic in ./magic-link.ts.
 */
import type {
  ManufacturerUser,
  ManufacturerSession,
} from "../../../generated/types";
import type { D1Database } from "@/lib/cloudflare-types";

// --- Config (from schema/config.json manufacturerAuth) ---

export const MFR_SESSION_CONFIG = {
  SESSION_TTL_DAYS: 30,
  MAGIC_LINK_TTL_MINUTES: 15,
  COOKIE_NAME: "ebatt_mfr_session",
  COOKIE_PATH: "/",
  SECURE: true,
  HTTP_ONLY: true,
  SAME_SITE: "Lax" as const,
} as const;

interface CloudflareEnv {
  DB: D1Database;
}

// --- Session CRUD ---

/** Create a new manufacturer session and INSERT into D1. */
export async function createManufacturerSession(
  userId: string,
  request: Request,
  env: CloudflareEnv,
): Promise<ManufacturerSession> {
  const sessionId = generateSessionId();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt =
    now + MFR_SESSION_CONFIG.SESSION_TTL_DAYS * 24 * 60 * 60;
  const userAgent = request.headers.get("user-agent") || null;
  const ipAddress =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for") ||
    null;

  await env.DB.prepare(
    `INSERT INTO manufacturer_sessions
       (id, manufacturer_user_id, expires_at, last_accessed, user_agent, ip_address, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  )
    .bind(sessionId, userId, expiresAt, now, userAgent, ipAddress, now)
    .run();

  return {
    id: sessionId,
    manufacturerUserId: userId,
    expiresAt,
    lastAccessed: now,
    userAgent,
    ipAddress,
    isActive: true,
    createdAt: now,
  };
}

/**
 * Validate and retrieve a manufacturer session.
 * JOINs manufacturer_sessions + manufacturer_users.
 * Updates last_accessed on valid session.
 */
export async function getManufacturerSession(
  sessionId: string,
  env: CloudflareEnv,
): Promise<{ user: ManufacturerUser; session: ManufacturerSession } | null> {
  if (!sessionId) return null;

  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.manufacturer_user_id,
       s.expires_at AS session_expires_at,
       s.last_accessed AS session_last_accessed,
       s.user_agent AS session_user_agent,
       s.ip_address AS session_ip_address,
       s.is_active AS session_is_active,
       s.created_at AS session_created_at,
       u.id AS user_id,
       u.manufacturer_id,
       u.email,
       u.first_name,
       u.last_name,
       u.role,
       u.email_verified,
       u.last_login,
       u.account_status,
       u.verification_token,
       u.verification_expires,
       u.created_at AS user_created_at,
       u.updated_at AS user_updated_at
     FROM manufacturer_sessions s
     JOIN manufacturer_users u ON s.manufacturer_user_id = u.id
     WHERE s.id = ? AND s.is_active = 1 AND s.expires_at > ?`,
  )
    .bind(sessionId, now)
    .first<Record<string, unknown>>();

  if (!result) return null;

  // Check account not suspended
  if (result.account_status !== "active") return null;

  const user: ManufacturerUser = mapUserRow(result);
  const session: ManufacturerSession = {
    id: result.session_id as string,
    manufacturerUserId: result.manufacturer_user_id as string,
    expiresAt: result.session_expires_at as number,
    lastAccessed: result.session_last_accessed as number,
    userAgent: (result.session_user_agent as string) || null,
    ipAddress: (result.session_ip_address as string) || null,
    isActive: result.session_is_active === 1,
    createdAt: result.session_created_at as number,
  };

  // Fire-and-forget: update last_accessed
  env.DB.prepare(
    `UPDATE manufacturer_sessions SET last_accessed = ? WHERE id = ?`,
  )
    .bind(now, sessionId)
    .run()
    .catch(() => {
      /* intentional: non-critical */
    });

  return { user, session };
}

/** Invalidate a manufacturer session. */
export async function destroyManufacturerSession(
  sessionId: string,
  env: CloudflareEnv,
): Promise<void> {
  await env.DB.prepare(
    `UPDATE manufacturer_sessions SET is_active = 0 WHERE id = ?`,
  )
    .bind(sessionId)
    .run();
}

// --- Cookie helpers ---

/** Create Set-Cookie header value for manufacturer session. */
export function createManufacturerSessionCookie(sessionId: string): string {
  const parts = [
    `${MFR_SESSION_CONFIG.COOKIE_NAME}=${sessionId}`,
    `Max-Age=${MFR_SESSION_CONFIG.SESSION_TTL_DAYS * 24 * 60 * 60}`,
    `Path=${MFR_SESSION_CONFIG.COOKIE_PATH}`,
    `SameSite=${MFR_SESSION_CONFIG.SAME_SITE}`,
  ];
  if (MFR_SESSION_CONFIG.SECURE) parts.push("Secure");
  if (MFR_SESSION_CONFIG.HTTP_ONLY) parts.push("HttpOnly");
  return parts.join("; ");
}

/** Create Set-Cookie header value to clear manufacturer session cookie. */
export function clearManufacturerSessionCookie(): string {
  return [
    `${MFR_SESSION_CONFIG.COOKIE_NAME}=`,
    "Max-Age=0",
    `Path=${MFR_SESSION_CONFIG.COOKIE_PATH}`,
    `SameSite=${MFR_SESSION_CONFIG.SAME_SITE}`,
    "HttpOnly",
  ].join("; ");
}

/** Extract manufacturer session ID from request cookies. */
export function extractManufacturerSessionId(
  request: Request,
): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return null;

  const cookies = cookieHeader.split(";").reduce(
    (acc, cookie) => {
      const [key, value] = cookie.trim().split("=");
      if (key && value) acc[key] = value;
      return acc;
    },
    {} as Record<string, string>,
  );

  return cookies[MFR_SESSION_CONFIG.COOKIE_NAME] || null;
}

// --- Helpers ---

function mapUserRow(row: Record<string, unknown>): ManufacturerUser {
  return {
    id: row.user_id as string,
    manufacturerId: row.manufacturer_id as number,
    email: row.email as string,
    firstName: (row.first_name as string) || null,
    lastName: (row.last_name as string) || null,
    role: row.role as ManufacturerUser["role"],
    emailVerified: row.email_verified === 1,
    lastLogin: (row.last_login as number) || null,
    accountStatus: row.account_status as ManufacturerUser["accountStatus"],
    verificationToken: (row.verification_token as string) || null,
    verificationExpires: (row.verification_expires as number) || null,
    createdAt: row.user_created_at as number,
    updatedAt: row.user_updated_at as number,
  };
}

/** Generate a 32-byte cryptographically secure hex session ID. */
function generateSessionId(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
