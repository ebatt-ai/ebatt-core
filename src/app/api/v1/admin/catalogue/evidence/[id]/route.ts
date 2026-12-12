/**
 * GET /api/v1/admin/catalogue/evidence/{id} — stream one stored evidence file (EBATT-714 Sprint 2,
 * spec §4.3). Signed-in operator admins only, through the POST route's resolver; an API key is
 * refused before the read. Authorisation follows the row, never the R2 key (spec §2.3): a row that is
 * not operator evidence and a row whose object is gone are one 404, one message, nothing leaked. The
 * body streams through unbuffered; A11's `private, no-store` and `nosniff` are deliberate.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { openEvidenceFile } from "@/lib/products/evidence-store";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database; DATASHEET_STORAGE: R2Bucket }

const SESSION_ONLY_ERROR = "Catalogue evidence needs a signed-in operator session; API keys are refused.";

/** CF Workers env via the AsyncLocalStorage context, never globalThis bindings; a missing binding → 503. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB || !env.DATASHEET_STORAGE) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return { DB: env.DB, DATASHEET_STORAGE: env.DATASHEET_STORAGE };
}

/** authenticateRequest → requirePlatformRole (one line: census) → session only. */
async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<{ userId: string } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
  if (auth.context.authMethod !== "session") return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  return { userId: auth.context.userId };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;
    const { id } = await params;
    const opened = await openEvidenceFile(env.DB, env.DATASHEET_STORAGE, id);
    if (opened === null) return apiError("validation_error", "Evidence file not found", { status: 404, requestId });
    return new Response(opened.object.body, {
      status: 200,
      headers: {
        "Content-Type": opened.document.mimeType,
        "Content-Disposition": `inline; filename="${opened.document.id}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "catalogue_evidence_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
