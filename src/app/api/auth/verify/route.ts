// API route for email verification
import { NextRequest, NextResponse } from "next/server";
import { VerifyEmailSchema } from "@/lib/auth/types";
import { verifyEmail } from "@/lib/auth/user";
import { createSessionCookie, sessionCookieDomain } from "@/lib/auth/session";
import { DEFAULT_TENANT_ID, resolveTenant, resolveTenantById, type TenantConfig } from "@/lib/api/tenant";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

// CloudFlare Workers D1 binding type
interface Env {
  DB: D1Database;
  RESEND_API_KEY: string;
  AI_CACHE?: KVNamespace;
}

/**
 * The session tenant's cookie fields. Called after verifyEmail consumed the token, so it never
 * throws: the site's own config is reused when the session is for the served site, and a failed
 * lookup falls back to that site's cookie domain, the one domain the current host can set (#1925).
 * A browser on a different alias may still drop the fallback cookie; that is accepted, because
 * the issue asks for the home cookie domain and the session's tenant check is unchanged.
 */
async function sessionTenant(
  tenantId: string,
  site: TenantConfig,
  env: Env,
): Promise<Pick<TenantConfig, "id" | "cookieDomain">> {
  if (tenantId === site.id) return site;
  try {
    return await resolveTenantById(tenantId, env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: "verify_session_tenant_lookup_failed", tenantId, message }));
    return { id: tenantId, cookieDomain: site.cookieDomain };
  }
}

export async function POST(request: NextRequest) {
  try {
    // Parse and validate request body
    const body = await request.json();
    const validatedData = VerifyEmailSchema.parse(body);

    // Get CloudFlare Workers environment
    // any: CloudFlare Workers context symbol access requires any cast for globalThis
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500 },
      );
    }

    // Resolve the Host's site BEFORE the token is consumed: if this lookup fails the route
    // answers 500 and the link still works on retry (#1925).
    const site = await resolveTenant(request, env);

    // Verify email (consumes the token; returns tenantId from the user record)
    const result = await verifyEmail(validatedData, request, env);

    if (result.success && result.user && result.session) {
      // Never throws: nothing after verifyEmail may turn a consumed token into a 500
      const tenant = await sessionTenant(result.tenantId || DEFAULT_TENANT_ID, site, env);

      // Host-only on the session tenant's own branded host, else the tenant's cookie domain
      const sessionCookie = createSessionCookie(result.session.id, sessionCookieDomain(tenant, site.id));

      // Create response with session cookie
      const response = NextResponse.json({
        success: true,
        user: {
          id: result.user.id,
          email: result.user.email,
          first_name: result.user.first_name,
          last_name: result.user.last_name,
          email_verified: result.user.email_verified,
          domain_type: result.user.domain_type,
        },
        message: "Email verified successfully",
      });

      // Set the session cookie
      response.headers.set("Set-Cookie", sessionCookie);

      return response;
    } else {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: 400 },
      );
    }
  } catch (error: any) {
    // Handle validation errors
    if (error.issues) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid verification token",
          details: error.issues,
        },
        { status: 400 },
      );
    }

    // Handle other errors
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

// Only POST method is allowed
export async function GET() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}
