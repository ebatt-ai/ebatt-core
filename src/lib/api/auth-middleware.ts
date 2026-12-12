/**
 * Dual auth middleware for /api/v1/ endpoints.
 * Supports two authentication paths:
 * 1. Session cookie (CORS-restricted to tenant origin)
 * 2. API key (Bearer ek_live_*)
 */
import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { resolveTenant, type TenantConfig } from "@/lib/api/tenant";
import { tenantAllowedOrigins, tenantSiteHost } from "@/lib/api/tenant-hosts";
import { isLocalDevOrigin } from "@/lib/api/local-dev-origin";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import type { UserRole } from "@/lib/auth/types";
import { hashKey } from "@/lib/api-keys/generate";
import { getApiKeyByHash, updateLastUsed, mapRateLimitTier } from "@/lib/api-keys/queries";
import { checkApiKeyRateLimit } from "@/lib/api-keys/rate-limiter";
import {
  readAnonCookie,
  generateAnonId,
  buildAnonCookieHeader,
} from "@/lib/auth/anon-session";
import { loadActorContext, type ActorContext } from "@/lib/orgs/actor-context";

export interface AuthContext {
  authMethod: "session" | "api_key";
  userId: string;
  email: string;
  /** The one tenant this request acts as; always tenant.id on a success. */
  tenantId: string;
  /**
   * The account's home tenant (`users.tenant_id`). Differs from tenantId when the
   * account is admitted on another site as operator staff or as a member of the site's
   * owner org (src/lib/auth/site-admission.ts, ADR-044 rule 6). Read only by
   * requirePlatformRole. Optional so existing typed test mocks keep compiling; absent
   * means "not operator staff" (fails closed).
   */
  homeTenantId?: string;
  /**
   * The user_sessions row id on the cookie path; absent on the API-key path (EBATT-669). Selects
   * the session's stored acting org and is read by PUT /api/v1/orgs/current.
   */
  sessionId?: string;
  /**
   * The acting organisation and the membership it came from (MT-P1A-S1B, ADR-044 rule 2).
   * One D1 read per authenticated request (§7). Read by GET /api/v1/orgs/current and by
   * requirePlatformRole. The site never decides ownership: `org` is the session's stored choice
   * when still held (EBATT-669), else the site's owner org when the caller is a member of it,
   * else the personal org.
   *
   * Both authentication paths populate it. It is optional only because 16 pre-existing typed
   * test fixtures build an `AuthResult` literal without it (plan §5 fallback, >6 files);
   * requirePlatformRole fails closed on absence (EBATT-656 Sprint 2).
   */
  actor?: ActorContext;
  role: UserRole;
  apiKeyId?: string;
  rateLimitTier: "free" | "basic" | "pro" | "enterprise";
}

/**
 * Anonymous caller context returned by {@link authenticateRequestAllowAnon}
 * when no session cookie or API key is present. EBATT-216 Sprint 2.
 * Deliberately missing userId/email/role — downstream callers must gate
 * session-only features (e.g. saveDeliverableToRegister) on authMethod.
 */
export interface AnonAuthContext {
  authMethod: "anon";
  tenantId: string;
  anonId: string;
}

export type AuthResultAllowAnon =
  | { success: true; anon: false; context: AuthContext; tenant: TenantConfig }
  | {
      success: true;
      anon: true;
      context: AnonAuthContext;
      tenant: TenantConfig;
      /** Set-Cookie header value to attach iff a new anon id was minted. */
      anonCookieToSet?: string;
    }
  | { success: false; error: string; status: 401 | 403 | 429 };

interface CloudflareEnv {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export type AuthResult =
  | { success: true; context: AuthContext; tenant: TenantConfig }
  | { success: false; error: string; status: 401 | 403 | 429 };

/**
 * The single tenant an authenticated request acts as.
 *
 * `authenticateRequest` guarantees `tenant.id === context.tenantId`: an API key
 * whose row names another tenant is rejected with 403 (MT-P0-S1 / R7), and a
 * session is only found on the host it was minted on (`getCurrentUser` filters
 * `user_sessions.tenant_id`). Routes that read or write tenant-scoped data call
 * this instead of resolving the Host a second time. The throw is a
 * programming-error guard, not a user-facing path.
 */
export function requestTenant(auth: {
  context: { tenantId: string };
  tenant: TenantConfig;
}): TenantConfig {
  if (auth.tenant.id !== auth.context.tenantId) {
    throw new Error(
      `tenant split in one request: auth context ${auth.context.tenantId}, host ${auth.tenant.id}`,
    );
  }
  return auth.tenant;
}

/** True when the request carries an API key (`Authorization: Bearer ek_live_…`). */
export function isApiKeyRequest(request: Request): boolean {
  return request.headers.get("Authorization")?.startsWith("Bearer ek_live_") ?? false;
}

/** CORS origins for a tenant: its cors origin, every host it answers on, and www. of the primary. */
function getAllowedOrigins(tenant: TenantConfig): string[] {
  return tenantAllowedOrigins(tenant);
}

/**
 * Authenticate a request via session cookie or API key.
 * Returns AuthContext on success, error details on failure.
 */
export async function authenticateRequest(
  request: NextRequest,
  env: CloudflareEnv,
): Promise<AuthResult> {
  // Resolve tenant from Host header
  const tenant = await resolveTenant(request, env);

  // Check for API key first (Bearer ek_live_*)
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ek_live_")) {
    return authenticateApiKey(authHeader.slice(7), env.DB, tenant);
  }

  // CORS check: session auth only accepted from the tenant's origins. Same-origin requests (no
  // Origin header) pass; an http://localhost: origin passes only on a local request host (#1925).
  const origin = request.headers.get("Origin");
  if (origin) {
    const allowedOrigins = getAllowedOrigins(tenant);
    const isAllowed =
      allowedOrigins.includes(origin) ||
      isLocalDevOrigin(origin, request.headers.get("Host"));
    if (!isAllowed) {
      return {
        success: false,
        error: `Session authentication is only available from ${tenantSiteHost(tenant)}. Use an API key for programmatic access.`,
        status: 403,
      };
    }
  }

  // Fall back to session cookie authentication (tenant-filtered)
  const authResult = await getCurrentUser(request, env, tenant.id);
  if (!authResult) {
    return {
      success: false,
      error: `Authentication required. Please log in at https://${tenantSiteHost(tenant)}/auth/login`,
      status: 401,
    };
  }

  return {
    success: true,
    context: {
      authMethod: "session",
      userId: authResult.user.id,
      email: authResult.user.email,
      tenantId: authResult.tenantId,
      homeTenantId: authResult.homeTenantId,
      sessionId: authResult.session.id,
      actor: await loadActorContext(env.DB, authResult.user.id, tenant.id, authResult.session.id),
      role: authResult.user.role,
      rateLimitTier: "free",
    },
    tenant,
  };
}

/**
 * Validate an API key: hash -> D1 lookup -> check revocation -> rate limit -> build context.
 * CORS Origin check is skipped for API key auth (programmatic requests have no Origin).
 */
async function authenticateApiKey(
  rawKey: string,
  db: D1Database,
  tenant: TenantConfig,
): Promise<AuthResult> {
  const keyHash = await hashKey(rawKey);
  const keyRecord = await getApiKeyByHash(db, keyHash);

  if (!keyRecord) {
    return {
      success: false,
      error: "Invalid API key.",
      status: 401,
    };
  }

  if (keyRecord.revoked_at) {
    return {
      success: false,
      error: "API key has been revoked.",
      status: 401,
    };
  }

  // MT-P0-S1 / R7: one tenant per request. A key acts only as its own tenant;
  // a request whose Host resolves elsewhere is refused before rate limiting,
  // last-used accounting or any route code sees it. Phase 0 interim rule:
  // strict equality (mt-p1a replaces it with "the site admits the key's org").
  if (keyRecord.tenant_id !== tenant.id) {
    return {
      success: false,
      error: "This API key is not valid on this site.",
      status: 403,
    };
  }

  const rateLimitTier = mapRateLimitTier(keyRecord.rate_limit_tier);

  if (!checkApiKeyRateLimit(keyRecord.id, rateLimitTier)) {
    return {
      success: false,
      error: "API key rate limit exceeded. Please wait before making more requests.",
      status: 429,
    };
  }

  // Fire-and-forget: update last_used_at (non-blocking)
  updateLastUsed(db, keyRecord.id).catch(() => {
    /* intentional: non-critical, ignore errors */
  });

  return {
    success: true,
    context: {
      authMethod: "api_key",
      userId: keyRecord.user_id,
      email: keyRecord.user_email,
      tenantId: keyRecord.tenant_id,
      homeTenantId: keyRecord.user_tenant_id,
      actor: await loadActorContext(db, keyRecord.user_id, tenant.id),
      role: keyRecord.user_role as UserRole,
      apiKeyId: keyRecord.id,
      rateLimitTier,
    },
    tenant,
  };
}

/**
 * Variant of {@link authenticateRequest} that falls through to an anonymous
 * session when no API key and no valid session cookie are present.
 * EBATT-216 Sprint 2: used by /api/v1/ai/chat to open chat to unauthenticated
 * visitors. Tenant is still resolved by Host header (R10) so per-tenant
 * rate limits and UI branding work without a user_id.
 *
 * Hard failures (invalid API key → 401, CORS mismatch → 403, API key
 * rate-limit → 429) still propagate — only the "no auth at all" case is
 * converted to an anon success.
 */
export async function authenticateRequestAllowAnon(
  request: NextRequest,
  env: CloudflareEnv,
): Promise<AuthResultAllowAnon> {
  const hasBearer = isApiKeyRequest(request);
  const result = await authenticateRequest(request, env);
  if (result.success) {
    return { success: true, anon: false, context: result.context, tenant: result.tenant };
  }
  // Propagate hard failures; only fall through to anon when the failure was
  // "no session cookie" (401) AND the caller did not attempt an API key.
  if (result.status !== 401 || hasBearer) {
    return result;
  }
  const tenant = await resolveTenant(request, env);
  const existing = readAnonCookie(request);
  const anonId = existing ?? generateAnonId();
  return {
    success: true,
    anon: true,
    context: { authMethod: "anon", tenantId: tenant.id, anonId },
    tenant,
    anonCookieToSet: existing ? undefined : buildAnonCookieHeader(anonId),
  };
}
