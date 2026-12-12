import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { getCreditBalance } from "@/lib/credits/manager";
import { creditsWaivedForRequest } from "@/lib/credits/tenant-waiver";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { BUILD_VERSION } from "@/lib/build-version";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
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

export async function GET(request: NextRequest) {
  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    const authResult = await getCurrentUser(request, env);
    if (!authResult) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401, headers: noCacheHeaders() },
      );
    }

    const balance = await getCreditBalance(authResult.user.id, env);

    console.log(JSON.stringify({
      event: "balance_api_response",
      userId: authResult.user.id,
      total_credits: balance?.total_credits ?? null,
      buildVersion: BUILD_VERSION,
    }));

    if (!balance) {
      return NextResponse.json(
        { success: false, error: "Failed to retrieve credit balance" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    return NextResponse.json(
      {
        success: true,
        balance: {
          total_credits: balance.total_credits,
          free_credits: balance.free_credits,
          purchased_credits: balance.purchased_credits,
          used_credits: balance.used_credits,
          next_expiry_date: balance.next_expiry_date,
          creditsWaived: await creditsWaivedForRequest(request, env),
        },
      },
      { headers: noCacheHeaders() },
    );
  } catch (_error) {
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}

export async function POST() {
  return NextResponse.json(
    { error: "Method not allowed" },
    { status: 405, headers: noCacheHeaders() },
  );
}
