/**
 * EBATT-222 Sprint 3 (FR-wiz-5) — GET /api/v1/ai/threads/recent
 *
 * Backs the authenticated Resume Surface (§8.2). Lists the caller's recent
 * ACTIVE project chat-threads, most-recent activity first, paginated.
 *
 * Auth: full session via `authenticateRequest` (mirrors the §2.4 active route).
 * Unauthenticated / anonymous → 401 (FR-wiz-6: the Resume Surface is hidden for
 * anon users; the route never leaks another tenant's threads).
 *
 * Query params: `limit` (default 20, max 50) and `offset` (default 0). Negative
 * or non-numeric values → 400.
 *
 * Envelope: repo-standard `apiSuccess` (`{ success, result, metadata }`); the
 * §4.3 `RecentThreadsResponse` is the `result` body —
 * `{ threads, total, limit, offset }` (plan deviation R5: NOT a bare `{threads}`).
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { projectScope } from "@/lib/data/project-scope";
import {
  listRecentThreadsForUser,
  RECENT_THREADS_DEFAULT_LIMIT,
  RECENT_THREADS_MAX_LIMIT,
} from "@/lib/ai/chat-store";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface RouteEnv {
  DB: D1Database;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
}

/**
 * Parse a non-negative integer query param. Returns `null` for a present-but-
 * invalid value (negative, non-numeric) so the caller can 400; falls back to
 * `fallback` when the param is absent.
 */
function parseNonNegativeInt(raw: string | null, fallback: number): number | null {
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw.trim())) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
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

  const params = request.nextUrl.searchParams;

  const rawLimit = parseNonNegativeInt(params.get("limit"), RECENT_THREADS_DEFAULT_LIMIT);
  if (rawLimit === null) {
    return apiError("validation_error", "limit must be a non-negative integer", { status: 400 });
  }
  const offset = parseNonNegativeInt(params.get("offset"), 0);
  if (offset === null) {
    return apiError("validation_error", "offset must be a non-negative integer", { status: 400 });
  }

  // Clamp limit into [1, 50]; a 0 falls back to the default page size.
  const limit = Math.min(rawLimit === 0 ? RECENT_THREADS_DEFAULT_LIMIT : rawLimit, RECENT_THREADS_MAX_LIMIT);

  try {
    const { threads, total } = await listRecentThreadsForUser(
      env.DB,
      auth.context.tenantId,
      auth.context.userId,
      projectScope(auth.context),
      limit,
      offset,
    );

    return apiSuccess({ threads, total, limit, offset }, { standard: "EBATT-222" });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_threads_recent_get_error",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to load recent threads", { status: 500 });
  }
}
