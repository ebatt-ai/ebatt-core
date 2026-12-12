/**
 * EBATT-221 Sprint 3 — GET /api/v1/ai/threads/active?projectId=<uuid>
 *
 * Rehydrate the caller's single active thread for a project (§2.4, §4.3):
 * latest checkpoint summary + last ≤20 raw turns + free-tier cap status.
 *
 * Auth: full session via `authenticateRequest` (§2.4). Unauthenticated /
 * anonymous → 401 (§8.2/§10 explicit test; the "{thread:null} 200" wording in
 * the §5 sprint table is the authed-but-no-active-thread case — see plan R3).
 * Cross-tenant access yields `thread: null` (loadActiveThreadForUser scopes by
 * tenant_id), so it returns the same null-shape 200 (§8.2 — no existence leak).
 *
 * Envelope: repo-standard `apiSuccess` (`{ success, result, metadata }`); the
 * §4.3 `ActiveThreadGetResponse` is the `result` body. Sprint 4's
 * `useActiveThread` reads `.result` (flagged in the builder handoff, R5).
 *
 * EBATT-972: the optional `before=<turn_index>` query parameter pages the
 * history backwards (strict `turn_index <`), and the result carries the
 * additive `hasOlder` and `conversationTurns` fields. `before` is validated
 * before any D1 call and is bound as a SQL parameter, never interpolated.
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  loadActiveThreadPage,
  getThreadCapStatus,
  FREE_TURN_CAP,
} from "@/lib/ai/chat-store";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface RouteEnv {
  DB: D1Database;
}

const POSITIVE_INTEGER = /^[1-9]\d*$/;

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
}

/** `undefined` when absent; a positive safe integer when valid; `null` when invalid. */
function parseBefore(raw: string | null): number | undefined | null {
  if (raw === null) return undefined;
  if (!POSITIVE_INTEGER.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export async function GET(request: NextRequest) {
  const env = readEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Database unavailable", { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status });
  }

  const projectId = request.nextUrl.searchParams.get("projectId");
  if (!projectId) {
    return apiError("validation_error", "projectId is required", { status: 400 });
  }

  const before = parseBefore(request.nextUrl.searchParams.get("before"));
  if (before === null) {
    return apiError("validation_error", "before must be a positive integer", { status: 400 });
  }

  try {
    const { thread, messages, checkpoint, hasOlder, conversationTurns } =
      await loadActiveThreadPage(
        env.DB,
        auth.context.tenantId,
        auth.context.userId,
        projectId,
        { before },
      );

    if (!thread) {
      // Authed-but-no-active-thread, or cross-tenant projectId (scoped out by
      // loadActiveThreadPage) — both collapse to the null shape (§4.3, §8.2).
      return apiSuccess(
        {
          thread: null,
          messages: [],
          checkpoint: null,
          cap: { totalTurns: 0, cap: FREE_TURN_CAP, warning: false, exceeded: false },
          hasOlder: false,
          conversationTurns: 0,
        },
        { standard: "EBATT-221" },
      );
    }

    const cap = await getThreadCapStatus(env.DB, auth.context.userId, thread);
    return apiSuccess(
      { thread, messages, checkpoint, cap, hasOlder, conversationTurns },
      { standard: "EBATT-221" },
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_threads_active_get_error",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to load active thread", { status: 500 });
  }
}
