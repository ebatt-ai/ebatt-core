/**
 * POST /api/v1/components/import: power_components CSV upsert (EBATT-580 Sprint 5;
 * cabinets/import precedent). Body: text/csv, or multipart/form-data `file`
 * (CsvImportExportButtons). Auth: session or API key; role ≥ admin; 10 imports
 * per hour per user (rolling window, per isolate). Row write scope =
 * canWriteComponent vs the caller's tenant (EBATT-570 D5). Once auth passes the
 * answer is 200 with the result: header, row-limit and row problems are in
 * result.errors (cabinets parity; CsvImportExportButtons derives the outcome).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { importComponents } from "@/lib/components/import-export";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

/** 200 rows (MAX_IMPORT_ROWS) of ~1 KB each fit with wide margin. */
const MAX_CSV_LENGTH = 2 * 1024 * 1024;
const RATE_SCOPE = "components-import";
const RATE_MAX = 10;
const RATE_WINDOW_MS = 60 * 60 * 1000;

async function readCsv(request: NextRequest): Promise<string> {
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const file = (await request.formData()).get("file");
    if (!file || typeof file === "string") throw new Error("No file field in multipart form data");
    return file.text();
  }
  return request.text();
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    // CF context symbol is untyped (opennextjs-cloudflare); same access as sibling routes
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    const limit = checkRollingWindow(RATE_SCOPE, auth.context.userId, RATE_MAX, RATE_WINDOW_MS);
    if (!limit.allowed) {
      return apiError("rate_limit_exceeded", `Import rate limit: ${RATE_MAX} per hour`, {
        requestId, details: { retryAfterSec: limit.retryAfterSec },
      });
    }
    let csvText: string;
    try {
      csvText = await readCsv(request);
    } catch (err) {
      // an unreadable body is a client error, answered with 400
      return apiError("validation_error", err instanceof Error ? err.message : "Failed to read request body", { requestId });
    }
    if (csvText.trim() === "") return apiError("validation_error", "CSV body is empty", { requestId });
    if (csvText.length > MAX_CSV_LENGTH) return apiError("validation_error", "CSV exceeds 2 MB", { requestId });
    recordHit(RATE_SCOPE, auth.context.userId);
    const result = await importComponents(env.DB, auth.context.tenantId, csvText);
    return apiSuccess(result, { standard: "EBATT-580", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({
      event: "components_import_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
