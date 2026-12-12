/**
 * Publisher upload request handling (EBATT-671 Sprint 4, spec §4.8 steps 6–11
 * as amended by drift 3/4): content-type branch, vintage, the A5 size bounds,
 * body read and parsing, plus the per-isolate confirm limiter. Split out of
 * the route file when it crossed the plan's 300-line fallback trigger (see the
 * Sprint 4 plan, fallback table). No `server-only` and no Node builtins: this
 * is plain request plumbing, and the route owns auth and the outcome mapping.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import type { apiError } from "@/lib/api/response";
import { dataVintageSchema } from "./schemas";
import type { PublisherDiffScope } from "./publisher-diff";
import {
  parsePublisherDcSystemCsv,
  parsePublisherDcSystemRow,
  type PublisherDcSystemRow,
  type PublisherRowParseResult,
} from "./publisher-rows";

export const MAX_UPLOAD_BYTES = 1_048_576; // 1 MB

/** Derived from `apiError` so the two unions cannot drift apart. */
export type ApiErrorType = Parameters<typeof apiError>[0];

export interface ParsedUpload {
  rows: PublisherDcSystemRow[];
  scope: PublisherDiffScope;
  dataVintage: string;
}

/** A refusal is the ready apiError argument set; nothing is written on either
 *  branch. */
export interface ParseRefusal {
  type: ApiErrorType;
  message: string;
  details?: Record<string, unknown>;
}

// In-memory confirm limiter (resets on worker restart; per-isolate). Abuse
// damping on an authenticated surface, not the security boundary: auth plus
// the A1 guard inside the write are. Previews are never limited.
const confirmRateMap = new Map<string, { count: number; windowStart: number }>();
const CONFIRM_RATE_LIMIT_MAX = 20;
const CONFIRM_RATE_WINDOW_MS = 60 * 60 * 1000;

export function checkConfirmRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = confirmRateMap.get(userId);
  if (!entry || now - entry.windowStart > CONFIRM_RATE_WINDOW_MS) {
    confirmRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= CONFIRM_RATE_LIMIT_MAX) return false;
  entry.count++;
  return true;
}

/** A5: bound the bytes actually read; null means the body exceeded the limit. */
export async function readBoundedText(
  request: NextRequest,
  maxBytes: number,
): Promise<string | null> {
  if (request.body === null) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function validationFailure(result: PublisherRowParseResult): ParseRefusal {
  return {
    type: "validation_error",
    message: "Validation failed — nothing written",
    details: { errors: result.errors, totalRows: result.totalRows },
  };
}

const jsonUploadSchema = z.object({
  dataVintage: dataVintageSchema,
  row: z.unknown(),
});

function parseCsvUpload(text: string, dataVintage: string): ParsedUpload | ParseRefusal {
  const result = parsePublisherDcSystemCsv(text);
  if (result.errors.length > 0) return validationFailure(result);
  return { rows: result.rows, scope: "range", dataVintage };
}

function parseJsonUpload(text: string): ParsedUpload | ParseRefusal {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { type: "validation_error", message: "Body must be JSON { dataVintage, row }" };
  }
  const parsed = jsonUploadSchema.safeParse(body);
  if (!parsed.success) {
    return { type: "validation_error", message: "dataVintage is required (YYYY or YYYY-YYYY)" };
  }
  const result = parsePublisherDcSystemRow(parsed.data.row);
  if (result.errors.length > 0) return validationFailure(result);
  return { rows: result.rows, scope: "rows", dataVintage: parsed.data.dataVintage };
}

/** Content type, vintage, size, body read and parsing (spec §4.8 steps 6–10). */
export async function parseUploadRequest(
  request: NextRequest,
  params: URLSearchParams,
): Promise<ParsedUpload | ParseRefusal> {
  const contentType = request.headers.get("content-type") ?? "";
  const isCsv = contentType.includes("text/csv");
  const isJson = contentType.includes("application/json");
  if (!isCsv && !isJson) {
    return {
      type: "validation_error",
      message: "Send text/csv (whole range) or application/json { dataVintage, row }",
    };
  }
  let dataVintage = "";
  if (isCsv) {
    const vintage = params.get("data_vintage");
    if (vintage === null) {
      return { type: "validation_error", message: "data_vintage is required" };
    }
    if (!dataVintageSchema.safeParse(vintage).success) {
      return { type: "validation_error", message: 'data_vintage must be "YYYY" or "YYYY-YYYY"' };
    }
    dataVintage = vintage;
  }
  const declaredLength = parseInt(request.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
    return { type: "validation_error", message: "Upload exceeds 1 MB" };
  }
  const text = await readBoundedText(request, MAX_UPLOAD_BYTES);
  if (text === null) {
    return { type: "validation_error", message: "Upload exceeds 1 MB" };
  }
  if (text.trim().length === 0) {
    return { type: "validation_error", message: "Request body is empty" };
  }
  return isCsv ? parseCsvUpload(text, dataVintage) : parseJsonUpload(text);
}
