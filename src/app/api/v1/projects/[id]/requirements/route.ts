/**
 * POST /api/v1/projects/[id]/requirements — the single write path for confirmed
 * project requirements and D8 sizing inputs, each tagged with its provenance
 * (EBATT-535; PRD decisions D2, D8). Auth-gated, owner-scoped, rate-limited.
 * Never writes stage or stageStatuses (D5).
 * EBATT-539: a write citing spec:<uploadId> ends that upload's review when it is
 * filed to this project (best effort).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { RequirementsWriteSchema, type RequirementsWriteInput } from "@/lib/project-context/schemas";
import { writeProjectRequirements } from "@/lib/project-context/requirements";
import { confirmFiledUploads } from "@/lib/project-documents/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const writeRateMap = new Map<string, { count: number; windowStart: number }>();
const WINDOW_MS = 60_000;
const WRITE_MAX = 30;

/** Same limiter as ../route.ts:28-38 (per user, per isolate). */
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

const SPEC_PREFIX = "spec:";

/** The upload ids a write cites as `spec:<id>`, deduplicated (EBATT-539). */
function specUploadIds(input: RequirementsWriteInput): string[] {
  const sources = [input.source, ...Object.values(input.fieldSources ?? {})];
  const ids = sources
    .filter((s): s is `spec:${string}` => typeof s === "string" && s.startsWith(SPEC_PREFIX))
    .map((s) => s.slice(SPEC_PREFIX.length));
  return [...new Set(ids)];
}

function getEnv(): Env {
  // OpenNext exposes bindings on this untyped symbol; same access as ../route.ts:40-43.
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  return { DB: cfCtx?.DB };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    // CloudflareEnv is wider than this route's Env; same cast as ../route.ts:60.
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    if (!checkWriteRate(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Rate limit: 30 writes per minute", { requestId });
    }
    const body = await request.json().catch(() => null);
    if (!body) return apiError("validation_error", "Invalid JSON body", { requestId });
    const parsed = RequirementsWriteSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const result = await writeProjectRequirements(
      env.DB, id, auth.context.userId, parsed.data, new Date().toISOString(),
    );
    if (!result) return apiError("internal_error", "Project not found", { status: 404, requestId });
    // EBATT-539: a Confirm that cites a filed upload ends its review. Best effort —
    // the values are already saved, so a failure here is logged, never a 5xx.
    await confirmFiledUploads(env.DB, specUploadIds(parsed.data), id, auth.context.userId).catch((err: unknown) => {
      console.error(JSON.stringify({
        event: "requirements_upload_confirm_error",
        requestId,
        error: err instanceof Error ? err.message : String(err),
      }));
    });
    return apiSuccess({ project: result.project, saved: result.saved }, { standard: "EBATT-535", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "project_requirements_write_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
