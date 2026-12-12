/**
 * POST /api/v1/manufacturer/auth/logout
 * Destroy manufacturer session and clear cookie.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import {
  destroyManufacturerSession,
  clearManufacturerSessionCookie,
} from "@/lib/manufacturer-auth/session";
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const env = { DB: cfCtx?.env?.DB as D1Database };

  const authResult = await authenticateManufacturerRequest(request, env);
  if (!authResult.success) {
    return apiError("authentication_error", authResult.error, {
      status: authResult.status,
    });
  }

  await destroyManufacturerSession(authResult.context.sessionId, env);

  const response = NextResponse.json(
    { success: true, message: "Logged out successfully" },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
  response.headers.set("Set-Cookie", clearManufacturerSessionCookie());
  return response;
}
