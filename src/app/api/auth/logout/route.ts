import { NextRequest, NextResponse } from "next/server";
import {
  createLogoutCookie,
  destroySession,
  extractSessionId,
  extractSessionIds,
  getSession,
} from "@/lib/auth/session";
import { DEFAULT_TENANT_ID, resolveTenant, type TenantConfig } from "@/lib/api/tenant";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

/** Every presented session cookie valid for the site tenant, in header order (#1925: none outlives logout). */
async function siteSessionIds(
  request: Request,
  env: Env,
  siteTenantId: string,
): Promise<string[]> {
  const ids: string[] = [];
  for (const id of extractSessionIds(request)) {
    if (await getSession(id, env, siteTenantId)) ids.push(id);
  }
  return ids;
}

/** The single last-wins cookie, for when the site-scoped lookup cannot run. */
function fallbackSessionIds(request: Request): string[] {
  const id = extractSessionId(request);
  return id ? [id] : [];
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const env = getCloudflareEnv<Env>();

  // Resolve tenant first: it picks both the session to end and the cookie
  // domain, so the Set-Cookie targets the host createSessionCookie used.
  let site: TenantConfig | null = null;
  if (env?.DB) {
    try {
      site = await resolveTenant(request, env);
    } catch {
      // Fall back to default cookie domain on tenant lookup failure.
    }
  }

  if (env?.DB) {
    // End every session valid for this site, so logging out on one tenant never ends another
    // tenant's session. Fall back to the single cookie only when the site-scoped lookup cannot
    // run (no tenant, or D1 error).
    let sessionIds: string[];
    try {
      sessionIds = site
        ? await siteSessionIds(request, env, site.id)
        : fallbackSessionIds(request);
    } catch {
      sessionIds = fallbackSessionIds(request);
    }
    for (const sessionId of sessionIds) {
      try {
        await destroySession(sessionId, env);
      } catch {
        // Logout must always succeed client-side, even if D1 is transiently
        // unavailable. The Set-Cookie below clears the cookie regardless;
        // the server-side row is best-effort and will expire on its TTL.
      }
    }
  }

  const branded = site !== null && site.id !== DEFAULT_TENANT_ID;
  const response = NextResponse.json({ success: true }, { status: 200 });
  response.headers.append(
    "Set-Cookie",
    createLogoutCookie(branded ? null : (site?.cookieDomain ?? "ebatt.ai")),
  );
  // A Domain=<host> cookie issued before EBATT-682 S3 survives a host-only clear; clear it on the exact host.
  if (branded) {
    const host = (request.headers.get("Host") ?? "")
      .split(":")[0]
      .toLowerCase();
    if (host) response.headers.append("Set-Cookie", createLogoutCookie(host));
  }
  return response;
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Use POST to sign out." },
    { status: 405 },
  );
}
