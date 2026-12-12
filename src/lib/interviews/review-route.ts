/**
 * Shared steps for the IC_S8 operator review routes (EBATT-721, PRD §7.9). Like route-context.ts it
 * holds no platform guard: each route.ts calls requirePlatformRole literally for the admin-route
 * census. Logs carry the event, request id and error name only: a row may hold the respondent's words.
 */
import type { NextRequest } from "next/server";
import type { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";

export const REVIEW_STANDARD = "EBATT-721";

export type ReviewRefusalStatus = 400 | 404 | 409; // 409: A2's response_not_complete (Sprint 4)

/** A refusal with its machine code in error.details.code (PRD §6 API). */
export function reviewRefusal(
  requestId: string, status: ReviewRefusalStatus, code: string, message: string,
  extra: Record<string, unknown> = {},
): Response {
  return apiError("validation_error", message, { status, requestId, details: { code, ...extra } });
}

/** A JSON body through a strict schema; otherwise 400 invalid_body with issue paths only (no values). */
export async function readReviewBody<S extends z.ZodTypeAny>(
  request: NextRequest, schema: S, requestId: string,
): Promise<z.infer<S> | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (error) {
    void error;
    return reviewRefusal(requestId, 400, "invalid_body", "A JSON body is required");
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => issue.path.join("."));
  return reviewRefusal(requestId, 400, "invalid_body", "Invalid request body", { fields });
}

/** The success envelope with this spec's standard and the elapsed time. */
export function reviewSuccess<T>(result: T, requestId: string, startTime: number): Response {
  return apiSuccess(result, {
    standard: REVIEW_STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
  });
}

/** The catch path: one log line of event, request id and error name; never a message. */
export function reviewRouteFailure(event: string, requestId: string, error: unknown): Response {
  const errorName = error instanceof Error ? error.name : typeof error;
  console.error(JSON.stringify({ event, requestId, errorName }));
  return apiError("internal_error", "An unexpected error occurred", { requestId });
}
