/**
 * POST /api/v1/admin/ai/tool-dry-run (EBATT-936 Sprint 1). Platform-operator staff only.
 * Executes one read-only, model-free tool (`recommendProjectBatteries`, `suggestNextActions`,
 * `calculateIEEE485`, `interpretProjectDocument` or `applyExtractedLoads`) with the supplied input
 * and returns its result. Writes nothing and makes no model call; GET answers 404 so a wrong verb
 * is not mistaken for the run route.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, type AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import type { KVNamespace } from "@/lib/ai/cache";
import type { AIEnv } from "@/lib/ai/provider";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { createActionTools } from "@/lib/ai/tools/action-tools";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { createProjectDocumentTools } from "@/lib/ai/tools/project-document-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { loadProjectRecord, withProjectHeldInputs } from "@/lib/ai/tools/project-held-inputs";
import { toolActorFromAuth } from "@/lib/ai/tools/tool-actor";
import type { ProjectContext } from "@/lib/project-context/types";
import { getProjectContext } from "@/lib/project-context/queries";
import { projectScope } from "@/lib/data/project-scope";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  ANTHROPIC_API_KEY?: string;
  AI_CACHE?: KVNamespace;
}
const getEnv = (): Env | undefined =>
  (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;

const BODY = z.object({
  tool: z.enum([
    "recommendProjectBatteries",
    "suggestNextActions",
    "calculateIEEE485",
    "interpretProjectDocument",
    "applyExtractedLoads",
  ]),
  projectId: z.string().min(1).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
});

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
    return apiError(
      "validation_error",
      'Body must be { tool: "recommendProjectBatteries" | "suggestNextActions" | "calculateIEEE485" | "interpretProjectDocument" | "applyExtractedLoads", projectId?, input? }',
      { status: 422, requestId },
    );
  }

  let project: ProjectContext | null = null;
  if (parsed.data.projectId) {
    project = await getProjectContext(env.DB, parsed.data.projectId, projectScope(guarded.context));
    if (!project) return apiError("validation_error", "Project not found", { status: 404, requestId });
  }

  const aiEnv: AIEnv = {
    ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY ?? "",
    DB: env.DB,
    AI_CACHE: env.AI_CACHE,
  };
  const actor = toolActorFromAuth(guarded.context);
  const calculate = createCalculationTools(aiEnv, actor).calculateIEEE485;
  // EBATT-981: the document tool is read-only and model-free; it reads one upload row.
  const documents = createProjectDocumentTools(aiEnv, guarded.context.userId);
  // EBATT-962 Sprint 5: a project request sizes from its saved profile and refuses an incomplete cycle.
  const resolved = project;
  // EBATT-979: the design factory is pure for applyExtractedLoads; project is optional (null id).
  const design = createDesignTools(aiEnv, actor, resolved?.id ?? null);
  const tools = {
    recommendProjectBatteries: createRecommendationTools(
      aiEnv,
      actor,
      { project, generateRationales: false },
    ).recommendProjectBatteries,
    suggestNextActions: createActionTools(aiEnv).suggestNextActions,
    calculateIEEE485: resolved
      ? withProjectHeldInputs(
          { calculateIEEE485: calculate },
          () => loadProjectRecord(env.DB, resolved.id, guarded.context.userId),
        ).calculateIEEE485
      : calculate,
    interpretProjectDocument: documents.interpretProjectDocument,
    // EBATT-979: model-free execution of the proposal tool the confirmation card consumes.
    applyExtractedLoads: design.applyExtractedLoads,
  };
  // The AI SDK types `inputSchema` as a flexible JSON/zod schema without `safeParse`; the tool
  // definition is a zod object, so cast once locally rather than weaken the tool schema.
  const tool = tools[parsed.data.tool] as unknown as {
    inputSchema: {
      safeParse: (input: unknown) =>
        | { success: true; data: unknown }
        | { success: false; error: { issues: unknown } };
    };
    execute?: (input: unknown, options: { toolCallId: string; messages: [] }) => Promise<unknown>;
  };

  const toolInput = tool.inputSchema.safeParse(parsed.data.input ?? {});
  if (!toolInput.success) {
    return apiError("validation_error", "Tool input is invalid", {
      status: 422,
      requestId,
      details: { issues: toolInput.error.issues },
    });
  }

  const result = await tool.execute!(toolInput.data, { toolCallId: requestId, messages: [] });
  return apiSuccess(result, { standard: "EBATT-936", requestId });
}

export async function GET(): Promise<Response> {
  return apiError("validation_error", "Not found", { status: 404 });
}
