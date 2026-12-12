/**
 * POST /api/v1/cabinets/import
 * Import catalog cabinets from CSV (upsert by name).
 * Accepts: text/csv body or multipart/form-data with 'file' field.
 * Authenticated + admin role. Rate-limited (5 imports/hour/user).
 * EBATT-295 Sprint 4. Mirrors batteries/import (EBATT-022) minus two
 * deliberate divergences: NO ?type= query param (cabinets has a single type)
 * and NO resolveTenant call (cabinets is a global reference table with no
 * tenant_id column).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { importCabinets } from "@/lib/cabinets/import-export";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const MAX_CSV_SIZE = 10 * 1024 * 1024; // 10MB

// In-memory rate limiter (resets on worker restart)
const importRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5;

function checkImportRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = importRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    importRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

async function extractCsvText(request: NextRequest): Promise<string> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file || typeof file === "string") {
      throw new Error("No file field in multipart form data");
    }
    return await file.text();
  }

  // text/csv or application/octet-stream — treat body as raw CSV
  return await request.text();
}

export async function POST(request: NextRequest): Promise<Response> {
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

    // Authorization: platform operator admin required for cabinet import
    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    // Rate limit
    if (!checkImportRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Import rate limit: 5 per hour", {
        requestId,
      });
    }

    // Extract CSV text (multipart 'file' field or raw body)
    let csvText: string;
    try {
      csvText = await extractCsvText(request);
    } catch (err) {
      return apiError(
        "validation_error",
        err instanceof Error ? err.message : "Failed to read request body",
        { requestId },
      );
    }

    if (!csvText || csvText.trim().length === 0) {
      return apiError("validation_error", "CSV body is empty", { requestId });
    }

    if (csvText.length > MAX_CSV_SIZE) {
      return apiError(
        "validation_error",
        `CSV exceeds maximum size of ${MAX_CSV_SIZE / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    const result = await importCabinets(env.DB, csvText);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-295",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "cabinet_import_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
