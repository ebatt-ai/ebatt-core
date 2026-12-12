import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { resolveTenant } from "@/lib/api/tenant";
import { getCloudflareEnv, isLocalDev } from "@/lib/cloudflare-env";
import { D1Database } from "@/lib/cloudflare-types";
import { BUILD_VERSION } from "@/lib/build-version";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function noCacheHeaders(): Headers {
  const headers = new Headers();
  headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("X-Build-Version", BUILD_VERSION);
  return headers;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const env = getCloudflareEnv<Env>();
    if (!env?.DB) {
      if (isLocalDev()) {
        return NextResponse.json(
          {
            authenticated: true,
            user: {
              id: "dev-user",
              email: "dev@localhost",
              firstName: "Dev",
              lastName: "User",
              emailVerified: true,
              accountStatus: "active",
              role: "super_admin",
            },
          },
          { headers: noCacheHeaders() },
        );
      }
      return NextResponse.json(
        {
          authenticated: false,
          user: null,
          error: "Service temporarily unavailable",
        },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    // Scope to the site tenant so "signed in" matches what the data APIs accept.
    const tenant = await resolveTenant(request, env);
    const userSession = await getCurrentUser(request, env, tenant.id);

    if (!userSession) {
      return NextResponse.json(
        {
          authenticated: false,
          user: null,
        },
        { headers: noCacheHeaders() },
      );
    }

    return NextResponse.json(
      {
        authenticated: true,
        user: {
          id: userSession.user.id,
          email: userSession.user.email,
          firstName: userSession.user.first_name,
          lastName: userSession.user.last_name,
          emailVerified: userSession.user.email_verified,
          accountStatus: userSession.user.account_status,
          role: userSession.user.role,
        },
      },
      { headers: noCacheHeaders() },
    );
  } catch (_error) {
    return NextResponse.json(
      {
        authenticated: false,
        user: null,
        error: "Failed to check authentication",
      },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}

export async function POST(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Use GET to check authentication status." },
    { status: 405, headers: noCacheHeaders() },
  );
}
