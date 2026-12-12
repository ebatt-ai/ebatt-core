/**
 * GET|POST|DELETE /api/v1/admin/public-issues/terms — the operator redaction-term panel
 * (EBATT-951 Sprint 4, SPEC §4.6). Every write calls `saveTerm`/`removeTerm`, which reset every
 * source's sync watermark in the same batch, so the next sync is a full read and the term applies.
 * The 4-character floor is `MIN_TERM_CHARS` (`src/lib/public-issues/redact.ts`); a shorter term
 * would be silently ignored by the redactor, so the route refuses it. The platform guard is
 * literal in this file because the admin-route census reads it here.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { listTerms, removeTerm, saveTerm } from "@/lib/public-issues/operator";
import { resolveAdminRequest, type OperatorRouteEnv } from "@/lib/public-issues/route-context";

export const dynamic = "force-dynamic";

const termValue = z.string().trim().min(4).max(64);
const termBodySchema = z.object({ term: termValue, kind: z.enum(["name", "abuse"]) }).strict();
const termQuerySchema = z.object({ term: termValue });

async function authorize(request: NextRequest, requestId: string): Promise<OperatorRouteEnv | Response> {
  const resolved = await resolveAdminRequest(request, requestId);
  if (resolved instanceof Response) return resolved;
  const authorization = requirePlatformRole(resolved.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status, requestId,
    });
  }
  return resolved.env;
}

function invalid(requestId: string, message: string, error: z.ZodError): Response {
  return apiError("validation_error", message, {
    requestId,
    details: {
      issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    },
  });
}

function failed(requestId: string, error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "public_issues_terms_error", requestId, error: message }));
  return apiError("internal_error", "An unexpected error occurred", { requestId });
}

function success(result: unknown, requestId: string, startTime: number): Response {
  const responseTimeMs = Math.round(performance.now() - startTime);
  return apiSuccess(result, { standard: "EBATT-951", requestId, responseTimeMs });
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = await authorize(request, requestId);
    if (env instanceof Response) return env;
    const terms = await listTerms(env.DB);
    return success({ terms }, requestId, startTime);
  } catch (error) {
    return failed(requestId, error);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = await authorize(request, requestId);
    if (env instanceof Response) return env;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Body must be JSON", { requestId });
    }
    const parsed = termBodySchema.safeParse(body);
    if (!parsed.success) return invalid(requestId, "Invalid term", parsed.error);
    const { term, kind } = parsed.data;
    await saveTerm(env.DB, term, kind);
    return success({ term, kind }, requestId, startTime);
  } catch (error) {
    return failed(requestId, error);
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = await authorize(request, requestId);
    if (env instanceof Response) return env;
    const parsed = termQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return invalid(requestId, "Invalid term query", parsed.error);
    const removed = await removeTerm(env.DB, parsed.data.term);
    return success({ removed }, requestId, startTime);
  } catch (error) {
    return failed(requestId, error);
  }
}
