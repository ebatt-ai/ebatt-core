/**
 * GET   /api/v1/projects/[id] — Get a single project context.
 * PATCH /api/v1/projects/[id] — Update fields on a project context.
 * Auth-gated, rate-limited.
 * EBATT-201
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getProjectContext,
  patchProjectContext,
} from "@/lib/project-context/queries";
import { ProjectContextPatchSchema } from "@/lib/project-context/schemas";
import { projectScope } from "@/lib/data/project-scope";
import type { ProjectContextPatch } from "@/lib/project-context/types";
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

export async function GET(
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

    const project = await getProjectContext(env.DB, id, projectScope(auth.context));
    if (!project) {
      return apiError("internal_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    return apiSuccess({ project }, { standard: "EBATT-201", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_get_error",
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

    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const parsed = ProjectContextPatchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }

    if (Object.keys(parsed.data).length === 0) {
      return apiError("validation_error", "Patch body must contain at least one field", {
        requestId,
      });
    }

    const project = await patchProjectContext(
      env.DB,
      id,
      projectScope(auth.context),
      parsed.data as ProjectContextPatch,
    );
    if (!project) {
      return apiError("internal_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    return apiSuccess({ project }, { standard: "EBATT-201", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_patch_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
