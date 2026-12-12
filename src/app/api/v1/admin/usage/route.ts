import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { monthlyQuotesByTenant } from "@/lib/usage/admin-queries";
import { monthlyExternalAccounts, monthlyUsageCounts } from "@/lib/usage/queries";
import type { UsageEventKind, UsageReport } from "@/lib/usage/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
function resolveEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

/** Operator-only monthly usage report. Never selects an email address (R10). */
export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = resolveEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  const url = new URL(request.url);
  const requested = url.searchParams.get("month");
  if (requested !== null && !MONTH.test(requested)) {
    return apiError("validation_error", "month must be YYYY-MM", { requestId });
  }
  const month = requested ?? new Date().toISOString().slice(0, 7);
  const tenantId = url.searchParams.get("tenant") ?? undefined;
  const [rows, externalAccounts, quotesByTenant] = await Promise.all([
    monthlyUsageCounts(env.DB, { month, tenantId }),
    monthlyExternalAccounts(env.DB, { month, tenantId }),
    monthlyQuotesByTenant(env.DB, { month, tenantId }),
  ]);
  const totals: Partial<Record<UsageEventKind, number>> = {};
  for (const row of rows) totals[row.kind] = (totals[row.kind] ?? 0) + row.count;
  const report: UsageReport = { month, rows, totals, externalAccounts, quotesByTenant };
  return apiSuccess(report, { standard: "EBATT-883", requestId });
}
