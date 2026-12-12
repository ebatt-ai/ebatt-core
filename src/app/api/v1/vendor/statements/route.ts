import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";
import { isPeriod, lastCompleteMonth } from "@/lib/statements/period";
import { resolveStatementVendor } from "@/lib/statements/vendor-auth";
import { linesForVendor, verdictsForVendor } from "@/lib/statements/lines";
import {
  statementEntriesEnabled,
  statementForVendor,
} from "@/lib/statements/charge-entries";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }

function getEnv(): Env | undefined {
  return (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
}

/** The caller's own statement lines. 404 while the switch is off, before any auth. */
export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isVendorStatementsEnabled()) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const auth = await resolveStatementVendor(request, env);
  if (!auth.ok) {
    return apiError(auth.status === 401 ? "authentication_error" : "validation_error", auth.error,
      { status: auth.status, requestId });
  }
  const requested = new URL(request.url).searchParams.get("period");
  if (requested !== null && !isPeriod(requested)) {
    return apiError("validation_error", "period must be YYYY-MM", { requestId });
  }
  const period = requested ?? lastCompleteMonth();
  const enabled = await statementEntriesEnabled(env.DB, auth.principal.vendor);
  if (!enabled) {
    const [lines, verdicts] = await Promise.all([
      linesForVendor(env.DB, auth.principal.vendor, period),
      verdictsForVendor(env.DB, auth.principal.vendor, period),
    ]);
    return apiSuccess(
      {
        period,
        lines: lines.map((line) => ({
          ...line, verdict: verdicts.get(`${line.quoteKind}:${line.quoteRef}`) ?? null,
        })),
      },
      { standard: "EBATT-884", requestId },
    );
  }
  const statement = await statementForVendor(env.DB, auth.principal.vendor, period);
  return apiSuccess(
    { period, lines: statement.lines, entries: statement.entries, totals: statement.totals },
    { standard: "EBATT-884", requestId },
  );
}
