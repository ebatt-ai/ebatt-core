/**
 * GET /api/v1/quotes/:id/letter/status — the buyer's read of a stored Letter of Intent
 * (EBATT-874 Sprint 5).
 *
 * The route owns HTTP and buyer authorisation only. A `q_` quote admits the buyer org through the
 * quote view (`viewer === "buyer"`); a legacy RFQ mirrors P04's creator predicate
 * (`orgScope("qr", userId)`) so a caller cannot read another organisation's letter. The status
 * module never returns contact details, only the state the buyer's sentence depends on.
 *
 * The switch does not gate this read (EBATT-878 amendment 1): the discriminator is the stored
 * letter, so a quote accepted through the letter keeps showing "Quote accepted" if the owner later
 * switches the flow off. With no letter row the signed-in answer is still 404.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getQuoteViewForActor } from "@/lib/quotes/quote-view";
import { getBuyerLetterStatus } from "@/lib/quotes/letter-vendor-view";
import { orgScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

interface OwnershipRow {
  owned: number;
}

function getCloudflareEnv(): { env: Env } | undefined {
  return (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env: Env } | undefined;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  let quoteId = "";
  try {
    const cf = getCloudflareEnv();
    if (!cf?.env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateRequest(request, cf.env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id } = await params;
    quoteId = id;
    if (id.startsWith("q_")) {
      const view = await getQuoteViewForActor(cf.env.DB, id, auth.context.actor);
      if (view === null || view.viewer !== "buyer") {
        return apiError("validation_error", "Not found", { status: 404, requestId });
      }
    } else {
      const scope = orgScope("qr", auth.context.userId);
      const owned = await cf.env.DB
        .prepare(
          `SELECT 1 AS owned FROM quote_requests qr WHERE ${scope.orgSql} AND qr.id = ? LIMIT 1`,
        )
        .bind(...scope.orgParams, id)
        .first<OwnershipRow>();
      if (owned === null) {
        return apiError("validation_error", "Not found", { status: 404, requestId });
      }
    }

    const status = await getBuyerLetterStatus(cf.env.DB, id);
    if (status === null) {
      return apiError("validation_error", "Not found", { status: 404, requestId });
    }
    return apiSuccess({ status }, { standard: "EBATT-874", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "letter_status_error",
        requestId,
        quoteId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
