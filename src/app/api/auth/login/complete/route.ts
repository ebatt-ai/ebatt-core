// API route for completing login via magic link
import { NextRequest, NextResponse } from "next/server";
import { completeLogin } from "@/lib/auth/user";
import { createSessionCookie, sessionCookieDomain } from "@/lib/auth/session";
import { resolveTenant, resolveTenantById } from "@/lib/api/tenant";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

// CloudFlare Workers D1 binding type
interface Env {
  DB: D1Database;
  RESEND_API_KEY: string;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest) {
  try {
    // Parse request body
    const body = await request.json();
    const { token } = body;

    if (!token || typeof token !== "string") {
      return NextResponse.json(
        { success: false, error: "Login token is required" },
        { status: 400 },
      );
    }

    // Get CloudFlare Workers environment
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500 },
      );
    }

    // Complete login; tenantId is the site tenant when admitted, else the home tenant
    const site = await resolveTenant(request, env);
    const result = await completeLogin(token, request, env, site.id);

    if (result.success && result.user && result.session) {
      // Resolve tenant config for cookie domain
      const tenantId = result.tenantId || "ebatt";
      const tenant = await resolveTenantById(tenantId, env);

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
        message: "Login successful",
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
  } catch (_error: any) {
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
