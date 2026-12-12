// Session management for CloudFlare Workers environment
import { User, UserSession, UserRole, SESSION_CONFIG, SessionLookup } from "./types";
import { D1Database } from "../cloudflare-types";
import { admitOnSite } from "./site-admission";
import { DEFAULT_TENANT_ID, type TenantConfig } from "../api/tenant";

interface CloudflareEnv {
  DB: D1Database;
}

/**
 * Creates a new user session
 */
export async function createSession(
  userId: string,
  request: Request,
  env: CloudflareEnv,
  tenantId: string = "ebatt",
): Promise<UserSession> {
  const sessionId = generateSessionId();
  const expiresAt = new Date(
    Date.now() + SESSION_CONFIG.DURATION_DAYS * 24 * 60 * 60 * 1000,
  );
  const userAgent = request.headers.get("user-agent") || undefined;
  const ipAddress =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for") ||
    undefined;

  const session: UserSession = {
    id: sessionId,
    user_id: userId,
    expires_at: expiresAt.toISOString(),
    last_accessed: new Date().toISOString(),
    user_agent: userAgent,
    ip_address: ipAddress,
    is_active: true,
  };

  // Store session in D1 with tenant_id
  await env.DB.prepare(
    `
    INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, user_agent, ip_address, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `,
  )
    .bind(
      session.id,
      session.user_id,
      tenantId,
      session.expires_at,
      session.last_accessed,
      session.user_agent,
      session.ip_address,
      session.is_active,
    )
    .run();

  return session;
}

/**
 * Validates and retrieves a session.
 * Returns user, session, and the session's tenant_id.
 * When expectedTenantId is provided, enforces tenant isolation
 * (defense-in-depth alongside per-domain cookie scoping).
 */
export async function getSession(
  sessionId: string,
  env: CloudflareEnv,
  expectedTenantId?: string,
): Promise<SessionLookup | null> {
  if (!sessionId) return null;

  // Build query with optional tenant filter
  const query = expectedTenantId
    ? `
    SELECT
      s.id as session_id,
      s.user_id,
      s.tenant_id as session_tenant_id,
      s.expires_at,
      s.last_accessed,
      s.user_agent,
      s.ip_address,
      s.is_active,
      u.id as user_id,
      u.email,
      u.email_verified,
      u.email_domain,
      u.domain_type,
      u.signup_date,
      u.last_login,
      u.company_name,
      u.first_name,
      u.last_name,
      u.account_status,
      u.role,
      u.tenant_id as user_tenant_id
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ? AND s.is_active = TRUE AND s.expires_at > datetime('now')
      AND u.account_status = 'active'
      AND s.tenant_id = ?
    `
    : `
    SELECT
      s.id as session_id,
      s.user_id,
      s.tenant_id as session_tenant_id,
      s.expires_at,
      s.last_accessed,
      s.user_agent,
      s.ip_address,
      s.is_active,
      u.id as user_id,
      u.email,
      u.email_verified,
      u.email_domain,
      u.domain_type,
      u.signup_date,
      u.last_login,
      u.company_name,
      u.first_name,
      u.last_name,
      u.account_status,
      u.role,
      u.tenant_id as user_tenant_id
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ? AND s.is_active = TRUE AND s.expires_at > datetime('now')
      AND u.account_status = 'active'
    `;

  const stmt = env.DB.prepare(query);
  const result = expectedTenantId
    ? await stmt.bind(sessionId, expectedTenantId).first<any>()
    : await stmt.bind(sessionId).first<any>();

  if (!result) return null;

  const user: User = {
    id: result.user_id,
    email: result.email,
    email_verified: result.email_verified === 1,
    email_domain: result.email_domain,
    domain_type: result.domain_type as "business" | "personal" | "disposable",
    signup_date: result.signup_date,
    last_login: result.last_login,
    company_name: result.company_name,
    first_name: result.first_name,
    last_name: result.last_name,
    account_status: result.account_status as "active" | "suspended" | "deleted",
    role: (result.role as UserRole) || "user",
  };

  const session: UserSession = {
    id: result.session_id,
    user_id: result.user_id,
    expires_at: result.expires_at,
    last_accessed: result.last_accessed,
    user_agent: result.user_agent,
    ip_address: result.ip_address,
    is_active: result.is_active === 1,
  };

  // MT-P1A-S1 (ADR-044 rule 6): admission is re-checked on every site-scoped lookup, so a
  // session on a non-home site stops working once the membership that admitted it is gone.
  // Home-site rows skip the read (admitOnSite answers without D1). Errors propagate.
  if (expectedTenantId) {
    const account = { homeTenantId: result.user_tenant_id ?? "", emailVerified: user.email_verified,
      accountStatus: user.account_status };
    if (!(await admitOnSite(env.DB, user.id, account, expectedTenantId))) return null;
  }

  // Use session's tenant_id (belt-and-suspenders: should match user's)
  const tenantId = result.session_tenant_id || result.user_tenant_id || "ebatt";

  // Update last accessed timestamp
  await env.DB.prepare(
    `
    UPDATE user_sessions
    SET last_accessed = datetime('now')
    WHERE id = ?
  `,
  )
    .bind(sessionId)
    .run();

  return { user, session, tenantId, homeTenantId: result.user_tenant_id ?? undefined };
}

/**
 * Invalidates a session
 */
export async function destroySession(
  sessionId: string,
  env: CloudflareEnv,
): Promise<void> {
  await env.DB.prepare(
    `
    UPDATE user_sessions
    SET is_active = FALSE
    WHERE id = ?
  `,
  )
    .bind(sessionId)
    .run();
}

/**
 * Cleans up expired sessions (should be called periodically)
 */
export async function cleanupExpiredSessions(
  env: CloudflareEnv,
): Promise<number> {
  const result = await env.DB.prepare(
    `
    UPDATE user_sessions
    SET is_active = FALSE
    WHERE expires_at < datetime('now') AND is_active = TRUE
  `,
  ).run();

  return result.changes || 0;
}

/** EBATT-682 A15: null (host-only) when the cookie's tenant is the tenant this Host resolved to and is
 *  branded; else the tenant's cookie_domain (home tenant: Domain=ebatt.ai; foreign host: browser drops it). */
export function sessionCookieDomain(
  tenant: Pick<TenantConfig, "id" | "cookieDomain">,
  siteTenantId: string | null,
): string | null {
  if (tenant.id === DEFAULT_TENANT_ID) return tenant.cookieDomain;
  return siteTenantId === tenant.id ? null : tenant.cookieDomain;
}

/**
 * Creates session cookie value.
 * Cookie domain is set dynamically per tenant; null omits Domain (host-only cookie).
 */
export function createSessionCookie(
  sessionId: string,
  cookieDomain: string | null = "ebatt.ai",
): string {
  const options = [
    `${SESSION_CONFIG.COOKIE_NAME}=${sessionId}`,
    `Max-Age=${SESSION_CONFIG.DURATION_DAYS * 24 * 60 * 60}`,
    "Path=/",
    ...(cookieDomain !== null ? [`Domain=${cookieDomain}`] : []),
    "SameSite=Strict",
  ];

  if (SESSION_CONFIG.SECURE) {
    options.push("Secure");
  }

  if (SESSION_CONFIG.HTTP_ONLY) {
    options.push("HttpOnly");
  }

  return options.join("; ");
}

/**
 * Extracts session ID from request cookies
 */
export function extractSessionId(request: Request): string | null {
  try {
    const cookieHeader = request.headers.get("Cookie");
    if (!cookieHeader) return null;

    const cookies = cookieHeader.split(";").reduce(
      (acc, cookie) => {
        const [key, value] = cookie.trim().split("=");
        if (key && value) {
          acc[key] = value;
        }
        return acc;
      },
      {} as Record<string, string>,
    );

    return cookies[SESSION_CONFIG.COOKIE_NAME] || null;
  } catch (error) {
    // Log cookie parsing error but don't throw
    console.error("Failed to extract session ID from cookies:", error);
    return null;
  }
}

/** Most same-name session cookies read per request, bounding D1 reads: Domain=ebatt.ai, legacy Domain=<host>, host-only, and two alias hosts (#1925). */
const MAX_SESSION_COOKIES = 5;
/** Every session cookie value in header order, de-duplicated, empty values skipped, at most MAX_SESSION_COOKIES. */
export function extractSessionIds(request: Request): string[] {
  const ids: string[] = [];
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key !== SESSION_CONFIG.COOKIE_NAME || !value || ids.includes(value))
      continue;
    ids.push(value);
    if (ids.length === MAX_SESSION_COOKIES) break;
  }
  return ids;
}

/**
 * Creates session logout cookie (expires immediately).
 * Cookie domain must match the domain used in createSessionCookie; null clears the host-only cookie.
 */
export function createLogoutCookie(cookieDomain: string | null = "ebatt.ai"): string {
  if (cookieDomain === null) {
    return `${SESSION_CONFIG.COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Strict; HttpOnly`;
  }
  return `${SESSION_CONFIG.COOKIE_NAME}=; Max-Age=0; Path=/; Domain=${cookieDomain}; SameSite=Strict; HttpOnly`;
}

// Helper functions

function generateSessionId(): string {
  // Generate a cryptographically secure random session ID
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Middleware helper to get current user from request.
 * Returns user, session, and tenantId from the session.
 * With expectedTenantId, enforces tenant isolation: first same-name cookie valid for it wins.
 */
export async function getCurrentUser(
  request: Request,
  env: CloudflareEnv,
  expectedTenantId?: string,
): Promise<SessionLookup | null> {
  if (!expectedTenantId) {
    const sessionId = extractSessionId(request);
    return sessionId ? getSession(sessionId, env, expectedTenantId) : null;
  }
  for (const sessionId of extractSessionIds(request)) {
    const hit = await getSession(sessionId, env, expectedTenantId);
    if (hit) return hit;
  }
  return null;
}
