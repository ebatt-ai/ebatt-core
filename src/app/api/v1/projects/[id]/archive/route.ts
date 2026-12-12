/**
 * PATCH /api/v1/projects/[id]/archive — Archive or restore a project context.
 * Empty body or {} → archive. { restore: true } → restore.
 * Auth-gated, rate-limited.
 * EBATT-201
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  archiveProjectContext,
  restoreProjectContext,
  getProjectContext,
} from "@/lib/project-context/queries";
import { projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const writeRateMap = new Map<string, { count: number; windowStart: number }>();
const WINDOW_MS = 60_000;
const WRITE_MAX = 30;

function checkWriteRate(userId: string): boolean {
  const now = Date.now();
  const entry = writeRateMap.get(userId);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    writeRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= WRITE_MAX) return false;
  entry.count++;
  return true;
}

function getEnv(): Env {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  return { DB: cfCtx?.DB };
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkWriteRate(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Rate limit: 30 writes per minute",
        { requestId },
      );
    }

    const body = await request.json().catch(() => ({}));
    const shouldRestore = body?.restore === true;
    const scope = projectScope(auth.context);

    let changed: boolean;
    if (shouldRestore) {
      changed = await restoreProjectContext(env.DB, id, scope);
    } else {
      changed = await archiveProjectContext(env.DB, id, scope);
    }

    if (!changed) {
      return apiError("internal_error", "Project not found or already in desired state", {
        status: 404,
        requestId,
      });
    }

    const project = await getProjectContext(env.DB, id, scope);

    return apiSuccess(
      { id, archivedAt: project?.archivedAt ?? null },
      { standard: "EBATT-201", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_archive_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
