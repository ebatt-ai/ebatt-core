/**
 * POST /api/v1/admin/extract-datasheet
 * Upload a manufacturer PDF datasheet, store in R2, extract battery specs via AI.
 * Admin-only, rate-limited (5/hour/user).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { resolveTenant } from "@/lib/api/tenant";
import { generateR2Key, type ExtractionHints } from "@/lib/ai/tools/datasheet-tools";
import { upsertManufacturer } from "@/lib/batteries/queries";
import {
  EXTRACTION_MAX_BYTES,
  checkExtractRateLimit,
  runDatasheetExtraction,
} from "@/lib/import-export/extraction-run";
import type { D1Database, R2Bucket, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  DATASHEET_STORAGE?: R2Bucket;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const env: Env = { DB: cfCtx?.DB, DATASHEET_STORAGE: cfCtx?.DATASHEET_STORAGE, AI_CACHE: cfCtx?.AI_CACHE };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Auth + admin role
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    // Rate limit
    if (!checkExtractRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Extraction rate limit: 5 per hour", {
        requestId,
      });
    }

    // Parse multipart form data
    const formData = await request.formData();
    const file = formData.get("file");
    const manufacturerName = formData.get("manufacturer_name");
    const manufacturerCountry = formData.get("manufacturer_country");
    const chemistryHint = formData.get("chemistry_hint");
    const productRangeHint = formData.get("product_range_hint");

    if (!file || typeof file === "string") {
      return apiError("validation_error", "PDF file is required (multipart field: file)", {
        requestId,
      });
    }

    if (!manufacturerName || typeof manufacturerName !== "string" || manufacturerName.trim() === "") {
      return apiError("validation_error", "manufacturer_name is required", {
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
    if (file.size > EXTRACTION_MAX_BYTES) {
      return apiError("validation_error", `File exceeds maximum size of ${EXTRACTION_MAX_BYTES / (1024 * 1024)}MB`, {
        requestId,
      });
    }

    const pdfBuffer = await file.arrayBuffer();
    const filename = file.name || "datasheet.pdf";
    const tenant = await resolveTenant(request, env);

    // Ensure manufacturer exists in D1
    const manufacturerId = await upsertManufacturer(env.DB, {
      tenant_id: tenant.id,
      name: manufacturerName.trim(),
      country: typeof manufacturerCountry === "string" ? manufacturerCountry.trim() || undefined : undefined,
    });

    // Store PDF in R2 (if available)
    const r2Key = generateR2Key(manufacturerName.trim(), filename);
    if (env.DATASHEET_STORAGE) {
      await env.DATASHEET_STORAGE.put(r2Key, pdfBuffer, {
        httpMetadata: { contentType: "application/pdf" },
        customMetadata: {
          manufacturer: manufacturerName.trim(),
          uploadedBy: auth.context.email,
        },
      });
    }

    const validChemistries = ["VRLA", "VLA", "LiFePO4", "NiCd"] as const;
    const chemHint =
      typeof chemistryHint === "string" &&
      validChemistries.includes(chemistryHint as any)
        ? (chemistryHint as (typeof validChemistries)[number])
        : undefined;

    const hints: ExtractionHints = {
      manufacturer_name: manufacturerName.trim(),
      manufacturer_country:
        typeof manufacturerCountry === "string" ? manufacturerCountry.trim() || undefined : undefined,
      chemistry_hint: chemHint,
      product_range_hint:
        typeof productRangeHint === "string" ? productRangeHint.trim() || undefined : undefined,
    };

    // Create the record, run the model and save the reading — one shared sequence (SPEC §4.6).
    const outcome = await runDatasheetExtraction(env.DB, {
      manufacturerId,
      r2Key,
      filename,
      bytes: pdfBuffer,
      hints,
    });

    if (outcome.kind === "not_configured") {
      return apiError("internal_error", "AI extraction service not configured", {
        requestId,
      });
    }

    if (outcome.kind === "failed") {
      return apiError("internal_error", `Extraction failed: ${outcome.error}`, {
        requestId,
      });
    }

    return apiSuccess(
      {
        extractionId: outcome.extractionId,
        r2Key,
        manufacturer: outcome.data.manufacturer,
        batteries: outcome.data.batteries,
        dischargeRates: outcome.data.dischargeRates,
        confidence: outcome.data.confidence,
        warnings: outcome.data.warnings,
        status: "review",
      },
      { standard: "EBATT-038", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "datasheet_extraction_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
