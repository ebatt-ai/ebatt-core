/**
 * EBATT-479 Sprint 5 — GET /api/v1/ai/threads/[id]/feedback
 *
 * The read half of the feedback API (spec §4.1): the caller's OWN votes for one
 * thread, so P03's `ThumbFeedback` control can rehydrate after a reload. `[id]`
 * is `ai_threads.id`; the segment name is fixed by the existing
 * `threads/[id]/{archive,export-pdf}` siblings (Next.js forbids two dynamic
 * segment names at one path position).
 *
 * NO 404, EVER (§2.5). A foreign or non-existent thread id returns
 * `200 {feedback: []}` — indistinguishable from a real thread with no votes.
 * `listThreadFeedbackForUser` joins `ai_threads` scoped by BOTH tenant_id and
 * user_id, so the route never learns which case it was, and the caller must not
 * either. Adding a 404 "for symmetry" with POST/DELETE would *introduce* the
 * existence leak the collapse property exists to prevent.
 *
 * NO RATE LIMITER (§4.1). This is a read path and matches `threads/active`.
 * `resolvePreamble` in the write route bakes the limiter in and is deliberately
 * not shared: a boolean flag that disables a security control is worse than the
 * short preamble below.
 *
 * NO RE-SORTING (§2.3 of the Sprint 5 plan). The store emits
 * `ORDER BY f.created_at ASC` (feedback-store.ts:218); a `.sort()` here would be
 * a second, divergent ordering authority.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listThreadFeedbackForUser } from "@/lib/ai/feedback-store";
import { toPublicFeedback } from "@/lib/ai/feedback-projection";
import {
  getCloudflareEnv,
  isLocalDev,
  DEV_MODE_MESSAGE,
} from "@/lib/cloudflare-env";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return apiError(
      "internal_error",
      isLocalDev() ? DEV_MODE_MESSAGE : "Service temporarily unavailable",
      { status: 503 },
    );
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, {
      status: auth.status,
    });
  }

  const { id: threadId } = await context.params;

  try {
    // Argument order is security-relevant: (db, tenantId, userId, threadId).
    // A transposed tenantId/userId still typechecks — both are `string` — and
    // would return another tenant's votes.
    const rows = await listThreadFeedbackForUser(
      env.DB,
      auth.context.tenantId,
      auth.context.userId,
      threadId,
    );
    return apiSuccess(
      { feedback: rows.map(toPublicFeedback) },
      { standard: "EBATT-479" },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_thread_feedback_error",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to load feedback", {
      status: 500,
    });
  }
}
