/**
 * GET /api/v1/admin/ai-feedback/export
 *
 * Read-only CSV export of assistant-response feedback (EBATT-480 / P05,
 * Sprint 4). Same auth boundary, same filters and same query as the list route;
 * the differences are the `text/csv` attachment response and that `question` /
 * `answer` are emitted UNTRUNCATED, because a 500-char-clipped answer is not a
 * usable few-shot example for the eval curation this file feeds (spec §4.3).
 *
 * Strictly GET-only. The tenant ALWAYS comes from the session, never the query
 * string.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import {
  listAdminFeedback,
  AGGREGATE_ROW_CAP,
  FULL_TEXT_LIMITS,
} from "@/lib/ai/admin-feedback-queries";
import { parseAdminFeedbackFilters } from "@/lib/ai/admin-feedback-filters";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

/** Column order is a contract (spec §4.3) — it is the curation input for
 *  `atlas/eval/datasets/`. Do not reorder or insert columns in the middle. */
const CSV_HEADERS = [
  "created_at_iso",
  "vote",
  "qualifier",
  "model_id",
  "manufacturers",
  "thread_id",
  "message_id",
  "question",
  "answer",
  "comment",
];

// `escapeCsvField` / `buildCsvLine` / `csvResponse` are COPIED from
// `src/app/api/v1/batteries/export/route.ts:46-62,197-208` rather than imported.
// Spec §4.3: "If a third CSV route appears, that is the moment to lift all three
// into `src/lib/api/csv.ts` — not this one."
function escapeCsvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  // `\r` added to the upstream trigger set (batteries/export/route.ts:49, which
  // tests only , " and \n). A lone CR inside a free-text `comment` would split a
  // record for a strict RFC 4180 reader and corrupt the curation feed. Quoting a
  // field is always valid CSV, so this cannot regress anything.
  if (
    str.includes(",") ||
    str.includes('"') ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvLine(fields: (string | number | null | undefined)[]): string {
  return fields.map(escapeCsvField).join(",");
}

function csvResponse(body: string, filename: string): Response {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for("__cloudflare-context__")
    ]?.env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    // Every failure above exits through `apiError` BEFORE any CSV is emitted, so
    // an error is always JSON and never downloads as a spreadsheet. Do not move
    // CSV emission above this point.
    const url = new URL(request.url);
    const filters = parseAdminFeedbackFilters(url);
    // No paging parameters (spec §4.2): one page sized to the cap, so the export
    // reuses the audited list query rather than opening a second SELECT that
    // could drift from it (spec §5 Sprint 4).
    const { rows, pagination } = await listAdminFeedback(
      env.DB,
      auth.context.tenantId,
      1,
      AGGREGATE_ROW_CAP,
      filters,
      FULL_TEXT_LIMITS,
    );

    const lines: string[] = [CSV_HEADERS.join(",")];
    for (const row of rows) {
      lines.push(
        buildCsvLine([
          new Date(row.createdAt * 1000).toISOString(), // created_at is unix SECONDS
          row.vote === 1 ? "up" : "down",
          row.qualifier,
          row.modelId,
          row.manufacturers.join("; "),
          row.threadId,
          row.messageId,
          row.questionText,
          row.answerText,
          row.comment,
        ]),
      );
    }

    const filename = `ebatt-ai-feedback-${new Date().toISOString().slice(0, 10)}.csv`;
    const response = csvResponse(lines.join("\n") + "\n", filename);

    // Only detectable on the fast path. With `filters.manufacturer` set the list
    // query's scan is itself capped, so `total` can never exceed the cap and a
    // manufacturer-filtered export that overflowed is indistinguishable here
    // from one that did not. Closing this needs the query layer to report scan
    // truncation (it already computes it for the aggregate) — out of scope for
    // this sprint; carried in the handoff as a known issue.
    if (pagination.total > AGGREGATE_ROW_CAP) {
      response.headers.set("X-Export-Truncated", String(pagination.total));
    }
    return response;
  } catch (error) {
    // Logs the event, requestId and message only — never a row, comment, answer
    // or question (spec §9).
    console.error(
      JSON.stringify({
        event: "admin_ai_feedback_export_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
