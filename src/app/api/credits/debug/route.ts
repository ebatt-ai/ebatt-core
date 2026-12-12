import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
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
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { error: "Service temporarily unavailable" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return NextResponse.json(
        { error: auth.error },
        { status: auth.status, headers: noCacheHeaders() },
      );
    }

    // Owner-email allowlists are forbidden in a public tree: gate on the same
    // operator-staff rule every other platform route uses (ADR-044 rule 3).
    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return NextResponse.json(
        { error: authz.error },
        { status: authz.status, headers: noCacheHeaders() },
      );
    }

    const userId = auth.context.userId;

    const credits = await env.DB.prepare(
      `SELECT id, credits_granted, credits_used, credits_remaining, credit_type, expiry_date
       FROM credits WHERE user_id = ?`,
    )
      .bind(userId)
      .all<any>();

    const downloads = await env.DB.prepare(
      `SELECT id, pdf_tier, credits_deducted, credit_transaction_id, download_timestamp
       FROM pdf_downloads WHERE user_id = ? ORDER BY download_timestamp DESC LIMIT 10`,
    )
      .bind(userId)
      .all<any>();

    const trigger = await env.DB.prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'update_credits_remaining'`,
    ).first<any>();

    return NextResponse.json(
      {
        buildVersion: BUILD_VERSION,
        timestamp: new Date().toISOString(),
        credits: credits.results,
        recentDownloads: downloads.results,
        triggerExists: !!trigger,
        triggerSql: trigger?.sql ?? null,
      },
      { headers: noCacheHeaders() },
    );
  } catch (_error) {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}
