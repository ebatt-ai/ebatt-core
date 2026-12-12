/**
 * API response envelope helpers for /api/v1/ endpoints.
 * Consistent response format: { success, result|error, metadata }
 */
import { NextResponse } from "next/server";
import { BUILD_VERSION } from "@/lib/build-version";

const API_VERSION = "1.0.0";

function baseHeaders(requestId: string): Headers {
  const headers = new Headers();
  headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("X-Build-Version", BUILD_VERSION);
  headers.set("X-Request-Id", requestId);
  return headers;
}

function generateRequestId(): string {
  const array = new Uint8Array(8);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Return a successful API response with result data.
 */
export function apiSuccess<T>(
  result: T,
  opts: {
    standard: string;
    requestId?: string;
    responseTimeMs?: number;
    status?: number;
  },
): NextResponse {
  const requestId = opts.requestId || generateRequestId();
  return NextResponse.json(
    {
      success: true,
      result,
      metadata: {
        standard: opts.standard,
        apiVersion: API_VERSION,
        calculatedAt: new Date().toISOString(),
        responseTimeMs: opts.responseTimeMs ?? 0,
        requestId,
      },
    },
    { status: opts.status ?? 200, headers: baseHeaders(requestId) },
  );
}

/**
 * Most validation issues one error envelope carries (EBATT-BUGFIX-2299). zod 4 reports one issue
 * per bad element of an array with no maximum, so a flooded body would otherwise be echoed back
 * as megabytes of JSON. Longer lists are cut to this many and flagged with issueCount/issuesTruncated.
 */
export const MAX_VALIDATION_ISSUES = 20;

/** `details` with `issues` cut to MAX_VALIDATION_ISSUES; any other `details` is returned as-is. */
function boundIssues(details: Record<string, unknown>): Record<string, unknown> {
  const { issues } = details;
  if (!Array.isArray(issues) || issues.length <= MAX_VALIDATION_ISSUES) return details;
  return {
    ...details,
    issues: issues.slice(0, MAX_VALIDATION_ISSUES),
    issueCount: issues.length,
    issuesTruncated: true,
  };
}

/**
 * Return an API error response.
 */
export function apiError(
  type: "validation_error" | "authentication_error" | "authorization_error" | "rate_limit_exceeded" | "internal_error",
  message: string,
  opts?: {
    status?: number;
    requestId?: string;
    details?: Record<string, unknown>;
  },
): NextResponse {
  const requestId = opts?.requestId || generateRequestId();
  const status =
    opts?.status ??
    (type === "validation_error"
      ? 400
      : type === "authentication_error"
        ? 401
        : type === "authorization_error"
          ? 403
          : type === "rate_limit_exceeded"
            ? 429
            : 500);

  return NextResponse.json(
    {
      success: false,
      error: {
        type,
        message,
        ...(opts?.details ? { details: boundIssues(opts.details) } : {}),
      },
      metadata: {
        apiVersion: API_VERSION,
        requestId,
      },
    },
    { status, headers: baseHeaders(requestId) },
  );
}
