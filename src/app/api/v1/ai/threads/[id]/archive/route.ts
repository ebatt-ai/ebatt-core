/**
 * EBATT-221 Sprint 3 — POST /api/v1/ai/threads/[id]/archive
 *
 * Body `{ action: 'archive' | 'delete' }` (§2.7, §4.3).
 *  - archive: flip the active thread → 'archived' and auto-create a fresh active
 *    thread for the same (user, project); response carries `newThreadId`.
 *  - delete: soft-delete (status → 'deleted', set deleted_at); 30-day retention.
 *
 * Auth: full session via `authenticateRequest` → 401 on unauth.
 * Ownership: a thread not owned by the caller (cross-user) OR absent → **404**,
 * never 403 (§8.2 — do not leak thread existence). `apiError`'s type union has
 * no "not_found", so the 404 reuses "validation_error" with `{ status: 404 }`
 * (plan R2). Re-archiving an already-archived thread is a 404, not a 200 no-op,
 * because `archiveThread` requires an active row (plan R4).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { archiveThread, softDeleteThread } from "@/lib/ai/chat-store";
import type { AiThreadRow } from "@/lib/ai/chat-store";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface RouteEnv {
  DB: D1Database;
}

const ArchiveBodySchema = z.object({ action: z.enum(["archive", "delete"]) });

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const env = readEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Database unavailable", { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status });
  }

  const { id } = await params;
  const { tenantId, userId } = auth.context;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiError("validation_error", "Invalid JSON body", { status: 400 });
  }
  const parsed = ArchiveBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError("validation_error", "action must be 'archive' or 'delete'", {
      status: 400,
    });
  }

  // Ownership/existence pre-check, scoped to the caller's tenant + user (§8.2).
  // A miss → 404 for both cross-user and genuinely-absent threads, with no
  // status leak. Doing this before the mutators also cleanly separates an
  // expected ownership miss (404) from an unexpected DB failure (500 below).
  const existing = await env.DB.prepare(
    `SELECT * FROM ai_threads WHERE id = ? AND tenant_id = ? AND user_id = ?`,
  )
    .bind(id, tenantId, userId)
    .first<AiThreadRow>();
  if (!existing) {
    return apiError("validation_error", "Thread not found", { status: 404 });
  }

  try {
    if (parsed.data.action === "archive") {
      // R4: only an active thread is archivable; re-archiving an archived/
      // deleted thread is a 404 (not a 200 no-op).
      if (existing.status !== "active") {
        return apiError("validation_error", "Thread not found", { status: 404 });
      }

      const archived = await archiveThread(env.DB, tenantId, userId, id);

      // R1: archiveThread auto-creates the new active thread (with an internal
      // crypto.randomUUID()) but does NOT return its id. Re-SELECT it here
      // (route-only; no chat-store change) to surface `newThreadId` (§4.3).
      const fresh = await env.DB.prepare(
        `SELECT * FROM ai_threads
          WHERE tenant_id = ? AND user_id = ? AND project_context_id = ? AND status = 'active'`,
      )
        .bind(tenantId, userId, archived.project_context_id)
        .first<AiThreadRow>();

      return apiSuccess(
        { archived, newThreadId: fresh?.id },
        { standard: "EBATT-221" },
      );
    }

    // action === 'delete'
    const { deletedAt } = await softDeleteThread(env.DB, tenantId, userId, id);
    return apiSuccess({ deleted: { deletedAt } }, { standard: "EBATT-221" });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "ai_threads_archive_post_error",
        action: parsed.data.action,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError("internal_error", "Failed to update thread", { status: 500 });
  }
}
