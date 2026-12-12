/**
 * POST /api/v1/manufacturer/cabinets/upload
 * Manufacturer CSV upload for cabinet submissions.
 * Accepts multipart/form-data with 'file' field (max 1MB).
 * EBATT-058 Sprint 4.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { parseCabinetCsv } from "@/lib/cabinets/csv-import";
import { insertPendingCabinet } from "@/lib/cabinets/pending-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const MAX_CSV_SIZE = 1 * 1024 * 1024; // 1MB
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 3;

const uploadRateMap = new Map<string, { count: number; windowStart: number }>();

function checkUploadRateLimit(manufacturerUserId: string): boolean {
  const now = Date.now();
  const entry = uploadRateMap.get(manufacturerUserId);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    uploadRateMap.set(manufacturerUserId, { count: 1, windowStart: now });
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
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkUploadRateLimit(auth.context.manufacturerUserId)) {
      return apiError(
        "rate_limit_exceeded",
        "Upload rate limit: 3 per hour",
        { requestId },
      );
    }

    // Extract CSV from multipart
    const contentType = request.headers.get("content-type") ?? "";
    let csvText: string;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!file || typeof file === "string") {
        return apiError("validation_error", "No 'file' field in upload", {
          requestId,
        });
      }
      csvText = await file.text();
    } else {
      csvText = await request.text();
    }

    if (!csvText || csvText.trim().length === 0) {
      return apiError("validation_error", "CSV body is empty", { requestId });
    }

    if (csvText.length > MAX_CSV_SIZE) {
      return apiError("validation_error", "CSV exceeds maximum size of 1MB", {
        requestId,
      });
    }

    const parseResult = parseCabinetCsv(csvText);

    // EBATT-297 Sprint 5: pending_cabinets (migration 0018) has no rack
    // columns — insertPendingCabinet would silently strip rack fields and
    // stage an open frame as an enclosed cabinet. Reject rack rows per-row.
    // Row-number reconstruction: parseCabinetCsv assigns each raw row to
    // exactly one of valid[] (in order) or errors[] (tagged 1-based), so the
    // ascending row numbers absent from errors[] map 1:1 onto valid[].
    const parseErrorRows = new Set(parseResult.errors.map((e) => e.row));
    const validRowNumbers: number[] = [];
    for (let r = 1; r <= parseResult.totalRows; r++) {
      if (!parseErrorRows.has(r)) validRowNumbers.push(r);
    }
    const enclosedRows: typeof parseResult.valid = [];
    for (let i = 0; i < parseResult.valid.length; i++) {
      const row = parseResult.valid[i];
      if (row.is_open_frame === 1) {
        parseResult.errors.push({
          row: validRowNumbers[i],
          field: "is_open_frame",
          message:
            "Open-frame rack submissions are not yet supported via manufacturer upload — the pending-review pipeline cannot carry rack fields. Submit enclosed cabinets only.",
        });
      } else {
        enclosedRows.push(row);
      }
    }

    if (enclosedRows.length === 0 && parseResult.errors.length > 0) {
      return apiError("validation_error", "All rows failed validation", {
        status: 422,
        requestId,
        details: { errors: parseResult.errors },
      });
    }

    // Insert valid rows
    const insertedIds: string[] = [];
    for (const row of enclosedRows) {
      const id = await insertPendingCabinet(
        env.DB,
        row,
        auth.context.manufacturerUserId,
        auth.context.manufacturerId,
      );
      insertedIds.push(id);
    }

    return apiSuccess(
      {
        imported: insertedIds.length,
        totalRows: parseResult.totalRows,
        errors: parseResult.errors,
        pendingIds: insertedIds,
      },
      { standard: "EBATT-058", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "cabinet_upload_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
