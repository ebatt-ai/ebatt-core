/**
 * POST /api/v1/user-batteries/extract
 * Upload a PDF datasheet, store in R2, extract battery specs via AI.
 * Auth-gated (any authenticated user), rate-limited (3/hour/user).
 * Reuses EBATT-038 extractBatterySpecs() engine.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { extractBatterySpecs } from "@/lib/ai/tools/datasheet-tools";
import {
  createUserExtraction,
  updateUserExtractionStatus,
  getUserBatteryCount,
  MAX_USER_BATTERIES,
} from "@/lib/user-batteries/queries";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  DATASHEET_STORAGE?: R2Bucket;
}

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB

// In-memory rate limiter: 3 extractions per hour per user
const extractRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 3;

function checkExtractRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = extractRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    extractRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const env: Env = { DB: cfCtx?.DB, DATASHEET_STORAGE: cfCtx?.DATASHEET_STORAGE };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Auth check (any authenticated user)
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Rate limit: 3 extractions per hour
    if (!checkExtractRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Extraction rate limit: 3 per hour", {
        requestId,
      });
    }

    // Battery count limit check
    const currentCount = await getUserBatteryCount(env.DB, auth.context.userId);
    if (currentCount >= MAX_USER_BATTERIES) {
      return apiError(
        "validation_error",
        `Battery limit reached. You have ${currentCount}/${MAX_USER_BATTERIES} batteries. Delete some before uploading more.`,
        { requestId },
      );
    }

    // Parse multipart form data
    const formData = await request.formData();
    const file = formData.get("file");
    const manufacturerHint = formData.get("manufacturer");
    const chemistryHint = formData.get("chemistry_hint");
    const productRangeHint = formData.get("product_range_hint");

    if (!file || typeof file === "string") {
      return apiError("validation_error", "PDF file is required (multipart field: file)", {
        requestId,
      });
    }

    // Validate file type
    if (!file.name?.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      return apiError("validation_error", "Only PDF files are accepted", {
        requestId,
      });
    }

    // Validate file size
    if (file.size > MAX_FILE_SIZE) {
      return apiError(
        "validation_error",
        `File exceeds maximum size of ${MAX_FILE_SIZE / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    const pdfBuffer = await file.arrayBuffer();
    const filename = file.name || "datasheet.pdf";

    // Upload PDF to R2 (user-scoped key)
    const r2Key = `user-datasheets/${auth.context.userId}/${crypto.randomUUID()}.pdf`;
    if (env.DATASHEET_STORAGE) {
      await env.DATASHEET_STORAGE.put(r2Key, pdfBuffer, {
        httpMetadata: { contentType: "application/pdf" },
        customMetadata: {
          uploadedBy: auth.context.email,
          userId: auth.context.userId,
        },
      });
    }

    // Create extraction record
    const extractionId = await createUserExtraction(env.DB, {
      userId: auth.context.userId,
      filename,
      r2Key: env.DATASHEET_STORAGE ? r2Key : null,
    });

    // Update status to 'extracting'
    await updateUserExtractionStatus(env.DB, extractionId, {
      status: "extracting",
    });

    // Get API key for AI extraction
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      await updateUserExtractionStatus(env.DB, extractionId, {
        status: "error",
      });
      return apiError("internal_error", "AI extraction service not configured", {
        requestId,
      });
    }

    // Build extraction hints
    const manufacturerName =
      typeof manufacturerHint === "string" && manufacturerHint.trim()
        ? manufacturerHint.trim()
        : "Unknown";

    const validChemistries = ["VRLA", "VLA", "LiFePO4", "NiCd"] as const;
    const chemHint =
      typeof chemistryHint === "string" &&
      validChemistries.includes(chemistryHint as any)
        ? (chemistryHint as (typeof validChemistries)[number])
        : undefined;

    // Run AI extraction (reuse EBATT-038 engine)
    const extraction = await extractBatterySpecs(apiKey, pdfBuffer, {
      manufacturer_name: manufacturerName,
      chemistry_hint: chemHint,
      product_range_hint:
        typeof productRangeHint === "string" ? productRangeHint.trim() || undefined : undefined,
    });

    if (!extraction.success) {
      await updateUserExtractionStatus(env.DB, extractionId, {
        status: "error",
      });
      return apiError("internal_error", `Extraction failed: ${extraction.error}`, {
        requestId,
      });
    }

    // Save extraction result (status: 'review')
    await updateUserExtractionStatus(env.DB, extractionId, {
      status: "review",
      extractedData: JSON.stringify(extraction.data),
    });

    return apiSuccess(
      {
        extractionId,
        manufacturer: extraction.data.manufacturer,
        batteries: extraction.data.batteries,
        dischargeRates: extraction.data.dischargeRates,
        confidence: extraction.data.confidence,
        warnings: extraction.data.warnings,
      },
      { standard: "EBATT-048", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "user_battery_extraction_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
