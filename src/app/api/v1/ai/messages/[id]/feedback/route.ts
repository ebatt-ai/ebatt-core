/**
 * EBATT-479 Sprint 3 — POST / DELETE /api/v1/ai/messages/[id]/feedback
 *
 * The write path for a per-user, per-message thumbs vote on a persisted
 * assistant answer (spec §4.1). POST upserts the caller's vote; DELETE retracts
 * it. `[id]` is the server-side `ai_messages.id`, not the AI-SDK `UIMessage.id`.
 *
 * 404 CONVENTION (§2.4). `apiError`'s type union has no `not_found` member, so
 * every 404 here is `apiError("validation_error", …, { status: 404 })` — the
 * same workaround ~20 other routes use (e.g. threads/[id]/archive/route.ts:78).
 *
 * COLLAPSE (§2.5). Missing message, foreign tenant, foreign user and
 * non-assistant role all return the BYTE-IDENTICAL 404 body. `findOwnedMessage`
 * resolves ownership in SQL scoped by both tenant and user, so the route never
 * learns which of those four it was — and the caller must not either.
 *
 * THE SNAPSHOT COMES FROM SIBLING ROWS (§2.3). `surfaced_manufacturers_json` is
 * derived from the turn's `role:'tool'` rows via `listToolResultsForTurn`, NOT
 * from `owned.tool_results_json` — that column is ALWAYS NULL on an assistant
 * row, because persistAssistantTurns (chat/route.ts:167-192) writes tool results
 * to separate sibling rows. Reading it directly compiles, passes every mocked
 * test, and silently stores "[]" forever; only §8.A RA-3 catches it.
 *
 * RATE LIMIT (§2.6). DELETE shares POST's bucket: a DELETE loop against random
 * ids costs the same as a POST loop. The limiter is an in-memory per-isolate
 * Map, so this is NOT a global cap — accepted house behaviour at every existing
 * call site; do not assert a global cap in a test. `recordHit` fires only on
 * admit, so denials and failures do not burn quota.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  findOwnedMessage,
  listToolResultsForTurn,
  upsertMessageFeedback,
  deleteMessageFeedback,
} from "@/lib/ai/feedback-store";
import { toPublicFeedback } from "@/lib/ai/feedback-projection";
import { upsertFeedbackBodySchema } from "@/lib/ai/feedback-schemas";
import { extractSurfacedManufacturers } from "@/lib/ai/surfaced-manufacturers";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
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

const RATE_SCOPE = "ai_feedback_user";
const FEEDBACK_MAX_PER_HOUR = 30;
const FEEDBACK_WINDOW_MS = 60 * 60 * 1000;
const NOT_FOUND_MESSAGE = "Message not found";

// PublicFeedback / toPublicFeedback moved to @/lib/ai/feedback-projection in
// Sprint 5 so the GET /api/v1/ai/threads/[id]/feedback read route can share
// the projection without importing a runtime value from this route module.

/** Resolved preamble shared by both handlers, or the error response to return. */
type Preamble =
  | { ok: false; response: Response }
  | {
      ok: true;
      env: Env;
      tenantId: string;
      userId: string;
      messageId: string;
    };

/**
 * env-guard (503) → auth (401) → params → rate limit (429), in that order.
 *
 * The limit is checked before any body parsing so a flooding caller does not get
 * free JSON work, and before the D1 reads so it does not get free queries.
 */
async function resolvePreamble(
  request: NextRequest,
  context: RouteContext,
): Promise<Preamble> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return {
      ok: false,
      response: apiError(
        "internal_error",
        isLocalDev() ? DEV_MODE_MESSAGE : "Service temporarily unavailable",
        { status: 503 },
      ),
    };
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return {
      ok: false,
      response: apiError("authentication_error", auth.error, {
        status: auth.status,
      }),
    };
  }

  const { id: messageId } = await context.params;

  const rl = checkRollingWindow(
    RATE_SCOPE,
    auth.context.userId,
    FEEDBACK_MAX_PER_HOUR,
    FEEDBACK_WINDOW_MS,
  );
  if (!rl.allowed) {
    return {
      ok: false,
      response: apiError(
        "rate_limit_exceeded",
        "Too many feedback submissions. Try again later.",
        { status: 429, details: { retryAfterSec: rl.retryAfterSec } },
      ),
    };
  }

  return {
    ok: true,
    env,
    tenantId: auth.context.tenantId,
    userId: auth.context.userId,
    messageId,
  };
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const pre = await resolvePreamble(request, context);
  if (!pre.ok) return pre.response;
  const { env, tenantId, userId, messageId } = pre;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    // Body is unreadable; there is nothing to report but the fact itself.
    return apiError("validation_error", "Invalid JSON body", { status: 400 });
  }
  const parsed = upsertFeedbackBodySchema.safeParse(raw);
  if (!parsed.success) {
    // The failure shape feedback-schemas.ts documents for this route.
    return apiError("validation_error", "Invalid feedback body", {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  try {
    // Ownership is resolved in SQL, scoped by BOTH tenant and user. A
    // non-assistant role collapses into the SAME 404: voting on one's own user
    // turn is meaningless, and distinguishing it would leak that the id exists.
    const owned = await findOwnedMessage(env.DB, tenantId, userId, messageId);
    if (!owned || owned.role !== "assistant") {
      return apiError("validation_error", NOT_FOUND_MESSAGE, { status: 404 });
    }

    // §2.3: the snapshot comes from the turn's sibling tool rows, NOT from
    // owned.tool_results_json — which is always NULL on an assistant row.
    const surfaced = extractSurfacedManufacturers(
      await listToolResultsForTurn(env.DB, owned.thread_id, owned.turn_index),
    );

    const row = await upsertMessageFeedback(env.DB, {
      tenantId,
      userId,
      threadId: owned.thread_id,
      messageId: owned.message_id,
      vote: parsed.data.vote,
      qualifier: parsed.data.qualifier ?? null,
      comment: parsed.data.comment ?? null,
      modelId: owned.model_id,
      // Always a JSON array string, never null: "[]" means "computed, nothing
      // surfaced"; null would mean "never computed" and P05 cannot tell those
      // apart after the fact.
      surfacedManufacturersJson: JSON.stringify(surfaced),
    });

    recordHit(RATE_SCOPE, userId);
    console.log(
      JSON.stringify({
        event: "ai_feedback_recorded",
        vote: parsed.data.vote,
        qualifier: parsed.data.qualifier ?? null,
        model_id: owned.model_id,
        message_id: owned.message_id,
        thread_id: owned.thread_id,
        tenant_id: tenantId,
        surfaced_count: surfaced.length,
        // NO `comment` field. PRD FR-2 + §4 non-functional: comment text leaves
        // D1 only via P05's admin CSV. A Sprint 4 test asserts this key is absent.
      }),
    );
    return apiSuccess(
      { feedback: toPublicFeedback(row) },
      { standard: "EBATT-479" },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_feedback_post_error",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to record feedback", {
      status: 500,
    });
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const pre = await resolvePreamble(request, context);
  if (!pre.ok) return pre.response;
  const { env, tenantId, userId, messageId } = pre;

  try {
    const owned = await findOwnedMessage(env.DB, tenantId, userId, messageId);
    if (!owned || owned.role !== "assistant") {
      return apiError("validation_error", NOT_FOUND_MESSAGE, { status: 404 });
    }

    // Scoped by user_id inside the store, so this can only ever remove the
    // caller's own vote. `false` means there was nothing to retract, which
    // collapses to the same 404 body as "no such message".
    const retracted = await deleteMessageFeedback(
      env.DB,
      userId,
      owned.message_id,
    );
    if (!retracted) {
      return apiError("validation_error", NOT_FOUND_MESSAGE, { status: 404 });
    }

    recordHit(RATE_SCOPE, userId);
    return apiSuccess({ retracted: true }, { standard: "EBATT-479" });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_feedback_delete_error",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to retract feedback", {
      status: 500,
    });
  }
}
