/**
 * GET   /api/v1/quotes/:id — Get quote request detail with responses.
 *       result.workflowId: the caller's project_workflows row that created this RFQ, or null (EBATT-772).
 *       result.recipients: who a non-draft RFQ was sent to, from its stored rows; [] for a draft (EBATT-785).
 * PATCH /api/v1/quotes/:id — Update a draft quote request.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { updateQuoteRequestSchema } from "@/lib/quotes/schemas";
import {
  getQuoteRequestById,
  updateQuoteRequest,
  getQuoteResponsesByQuoteId,
} from "@/lib/quotes/queries";
import { getQuoteViewForActor } from "@/lib/quotes/quote-view";
import { listRfqRecipients } from "@/lib/quotes/recipients";
import { projectScope } from "@/lib/data/project-scope";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// Statuses where responses should be included in detail view
const RESPONSE_STATUSES = new Set([
  "sent",
  "responses_received",
  "completed",
]);

// In-memory rate limiter: 20 PATCH requests/min/user
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

/**
 * The caller's own project_workflows row that created this RFQ (the rfq step stores
 * quote_request_id, step-executors.ts:528), or null. The quote page mounts
 * WorkflowProgressBar only for this id, so it never asks /api/v1/project-workflow/
 * about a project_contexts id (EBATT-772). Scoped by user_id like the state route.
 */
async function loadLinkedWorkflowId(
  db: D1Database,
  quoteId: string,
  userId: string,
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT id FROM project_workflows
        WHERE quote_request_id = ?1 AND user_id = ?2
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
    )
    .bind(quoteId, userId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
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

    const { id } = await params;

    // Generic quotes (EBATT-664) use a `q_` id; RFQ ids are bare UUIDs, so the prefix is a
    // unambiguous dispatch. The DB-less and auth guards above already apply to both paths.
    if (id.startsWith("q_")) {
      const view = await getQuoteViewForActor(env.DB, id, auth.context.actor);
      if (!view) {
        return apiError("validation_error", "Quote not found", {
          status: 404,
          requestId,
        });
      }
      return apiSuccess(
        { quote: view },
        {
          standard: "EBATT-664",
          requestId,
          responseTimeMs: Math.round(performance.now() - startTime),
        },
      );
    }

    const quote = await getQuoteRequestById(
      env.DB,
      id,
      projectScope(auth.context),
    );

    if (!quote) {
      return apiError("validation_error", "Quote request not found", {
        status: 404,
        requestId,
      });
    }

    // Include responses for quotes that have been sent to manufacturers
    const responses = RESPONSE_STATUSES.has(quote.status)
      ? await getQuoteResponsesByQuoteId(env.DB, id)
      : [];

    const workflowId = await loadLinkedWorkflowId(env.DB, id, auth.context.userId);
    // EBATT-785: who the RFQ was sent to, from the rows submit wrote. Matching is not re-run.
    const recipients = quote.status === "draft" ? [] : await listRfqRecipients(env.DB, id);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(
      { quote, responses, workflowId, recipients },
      { standard: "EBATT-040", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_detail_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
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

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before updating more quotes.",
        { status: 429, requestId },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = updateQuoteRequestSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid update data", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const { id } = await params;
    const scope = projectScope(auth.context);

    // A11: re-pointing to a project requires write access to that project. `projectId: null`
    // (detach) skips the gate. A refusal is 404 "Project not found", as on POST.
    if (
      validation.data.projectId &&
      !(await verifyProjectContextOwnership(
        env.DB,
        auth.context.tenantId,
        validation.data.projectId,
        scope,
      ))
    ) {
      return apiError("validation_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    const result = await updateQuoteRequest(env.DB, id, scope, validation.data);

    if (result.error === "not_found") {
      return apiError("validation_error", "Quote request not found", {
        status: 404,
        requestId,
      });
    }

    if (result.error === "not_draft") {
      return apiError(
        "validation_error",
        "Only draft quotes can be updated. Current status does not allow modifications.",
        { status: 409, requestId },
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result.quote, {
      standard: "EBATT-040",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_update_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
