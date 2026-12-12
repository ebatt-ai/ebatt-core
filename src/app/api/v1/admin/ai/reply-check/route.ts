/**
 * POST /api/v1/admin/ai/reply-check (EBATT-924 Sprint 3). Platform-operator staff only. Re-runs the
 * pure reply check on a stored turn (`{ messageId }`) or a supplied turn (dry run). Writes nothing;
 * GET answers 404 so a wrong verb is not mistaken for the check route.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { buildProjectRecord } from "@/lib/ai/project-record";
import { checkReply, recordQuantities, type ReplyCheckRecord } from "@/lib/ai/reply-check";
import { loadRecordForStoredTurn, loadStoredTurnForCheck } from "@/lib/ai/reply-check/turn";
import { getProjectContext } from "@/lib/project-context/queries";
import { projectScope } from "@/lib/data/project-scope";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

const BODY = z.union([
  z.object({ messageId: z.string().min(1) }),
  z.object({
    text: z.string().min(1),
    toolResults: z.array(z.object({
      toolName: z.string().min(1), input: z.unknown().optional(), output: z.unknown(),
    })).default([]),
    projectId: z.string().min(1).optional(),
    userText: z.string().optional(),
  }),
]);

async function guardOperator(
  request: NextRequest,
  env: Env,
  requestId: string,
): Promise<{ context: AuthContext } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  return { context: auth.context };
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const env = getEnv();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const guarded = await guardOperator(request, env, requestId);
  if (guarded instanceof Response) return guarded;
  const parsed = BODY.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("validation_error",
      "Body must be { messageId } or { text, toolResults, projectId, userText }", { requestId });
  }

  if ("messageId" in parsed.data) {
    const turn = await loadStoredTurnForCheck(env.DB, parsed.data.messageId);
    if (!turn) return apiError("validation_error", "Message not found", { status: 404, requestId });
    const record = await loadRecordForStoredTurn(env.DB, turn);
    const result = checkReply({
      text: turn.text, toolResults: turn.toolResults, record, userText: turn.userText,
    });
    return apiSuccess(
      { violations: result.violations, modelId: turn.modelId, recordAvailable: record != null },
      { standard: "EBATT-924", requestId },
    );
  }

  let record: ReplyCheckRecord | null = null;
  if (parsed.data.projectId) {
    const project = await getProjectContext(env.DB, parsed.data.projectId, projectScope(guarded.context));
    if (!project) return apiError("validation_error", "Project not found", { status: 404, requestId });
    record = recordQuantities(buildProjectRecord(project));
  }
  const result = checkReply({
    text: parsed.data.text,
    toolResults: parsed.data.toolResults.map((tool) => ({
      toolName: tool.toolName, input: tool.input ?? null, output: tool.output,
    })),
    record,
    userText: parsed.data.userText,
  });
  return apiSuccess(
    { violations: result.violations, modelId: null, recordAvailable: record != null },
    { standard: "EBATT-924", requestId },
  );
}

export async function GET(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
