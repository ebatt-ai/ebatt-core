import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { adminStatementReport } from "@/lib/statements/admin-queries";
import { isPeriod, lastCompleteMonth } from "@/lib/statements/period";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";

export const dynamic = "force-dynamic";
interface Env { DB: D1Database }
const getEnv = (): Env | undefined => (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
/** Operator-only vendor statement report. 404 while off, before auth; no email in the body (B1/R10).
 * Each vendor object carries the same signed `entries` and per-currency `totals` the vendor sees. */
export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isVendorStatementsEnabled()) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status, requestId,
    });
  }
  const url = new URL(request.url);
  if (url.searchParams.get("probe") === "1") {
    return apiSuccess({ enabled: true }, { standard: "EBATT-884", requestId });
  }
  const requested = url.searchParams.get("period");
  if (requested !== null && !isPeriod(requested)) {
    return apiError("validation_error", "period must be YYYY-MM", { requestId });
  }
  const period = requested ?? lastCompleteMonth();
  const vendors = await adminStatementReport(env.DB, period);
  return apiSuccess({ period, vendors }, { standard: "EBATT-884", requestId });
}
