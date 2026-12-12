/**
 * GET /api/v1/manufacturer/auth/verify-registration?token=...
 * Verify manufacturer registration email token.
 * Redirects to /manufacturer/register with status query param.
 * GET because email clients follow links as GET requests.
 */
import { NextRequest, NextResponse } from "next/server";
import { verifyRegistrationEmail } from "@/lib/manufacturer-auth/registration-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.redirect(
      new URL("/manufacturer/register?status=invalid", request.url),
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const db = cfCtx?.env?.DB as D1Database;

  if (!db) {
    return NextResponse.redirect(
      new URL("/manufacturer/register?status=error", request.url),
    );
  }

  const result = await verifyRegistrationEmail(db, token);

  if (!result) {
    return NextResponse.redirect(
      new URL("/manufacturer/register?status=invalid", request.url),
    );
  }

  const response = NextResponse.redirect(
    new URL("/manufacturer/register?status=verified", request.url),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
