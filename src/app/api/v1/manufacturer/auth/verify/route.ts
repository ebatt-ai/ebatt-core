/**
 * GET /api/v1/manufacturer/auth/verify?token=...
 * Verify magic link token, create session, redirect to portal.
 * GET because email clients follow links as GET requests.
 */
import { NextRequest, NextResponse } from "next/server";
import { completeManufacturerLogin } from "@/lib/manufacturer-auth/magic-link";
import { createManufacturerSessionCookie } from "@/lib/manufacturer-auth/session";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.redirect(
      new URL("/manufacturer/login?error=missing_token", request.url),
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const env = { DB: cfCtx?.env?.DB as D1Database };

  const result = await completeManufacturerLogin(token, request, env);
  if (!result) {
    return NextResponse.redirect(
      new URL("/manufacturer/login?error=invalid_token", request.url),
    );
  }

  const response = NextResponse.redirect(
    new URL("/manufacturer/portal", request.url),
  );
  response.headers.set(
    "Set-Cookie",
    createManufacturerSessionCookie(result.sessionId),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
