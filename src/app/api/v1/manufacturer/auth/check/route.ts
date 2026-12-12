/**
 * GET /api/v1/manufacturer/auth/check
 * Validate manufacturer session and return context.
 * Used by useMfrAuthCheck hook for client-side auth gating.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const env = { DB: cfCtx?.env?.DB as D1Database };

  const auth = await authenticateManufacturerRequest(request, env);
  if (!auth.success) {
    return NextResponse.json(
      { authenticated: false },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      manufacturer: {
        id: auth.context.manufacturerId,
        userId: auth.context.manufacturerUserId,
        email: auth.context.email,
        role: auth.context.role,
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
/* eslint-enable @typescript-eslint/no-explicit-any */
