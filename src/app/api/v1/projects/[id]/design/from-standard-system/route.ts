/**
 * POST /api/v1/projects/[id]/design/from-standard-system — persist an escalation: a published
 * standard system, at an exact version, becomes the project's DC selection with its origin.
 * Auth-gated and write-scoped; the origin pair comes from the dc_systems row, never the body.
 * EBATT-684 (spec §4.4, ADR-055 decisions 1–2).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { canWriteProjects, projectScope, type ProjectScope } from "@/lib/data/project-scope";
import { getProjectContext } from "@/lib/project-context/queries";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import {
  resolvePublishedDcSystemVersion,
  writeDcEscalation,
} from "@/lib/project-context/dc-origin";
import {
  buildEscalatedSnapshot,
  escalateRequestSchema,
  escalationPickMatches,
  type EscalateRequest,
} from "@/lib/dc-systems/escalation";
import { resolveDcProductRefs } from "@/lib/dc-systems/product-refs";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getEnv(): Env {
  const cfCtx = (globalThis as Record<symbol, { env?: { DB?: D1Database } } | undefined>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
  return { DB: cfCtx?.DB as D1Database };
}

/** R5–R10: project read, published-row read, catalogue refs, the one write. */
async function escalate(
  db: D1Database,
  id: string,
  scope: ProjectScope,
  body: EscalateRequest,
  requestId: string,
): Promise<Response> {
  const project = await getProjectContext(db, id, scope);
  if (!project) return apiError("validation_error", "Project not found", { status: 404, requestId });
  const row = await resolvePublishedDcSystemVersion(db, body.standardSystemId, body.version);
  if (!row) {
    return apiError("validation_error", "This version of the standard system is not published", {
      status: 409,
      requestId,
    });
  }
  // R7: before the write, so a failed read is a 500 with nothing written.
  const productRefs = await resolveDcProductRefs(db, row);
  const origin = { standardSystemId: row.id, version: row.version };
  const sel = studioSelectionSchema.safeParse(project.studioSelection);
  const written = await writeDcEscalation(db, id, scope, {
    snapshot: buildEscalatedSnapshot(body, new Date().toISOString(), productRefs),
    origin,
    studioSelection: sel.success ? { ...sel.data, designMode: "dc" } : null,
  });
  if (!written) return apiError("validation_error", "Project not found", { status: 404, requestId });
  return apiSuccess(
    { projectId: id, origin, choice: body.choice, studioMode: "dc" as const, productRefs },
    { standard: "EBATT-684", requestId },
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateRequest(request, env as never);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const scope = projectScope(auth.context);
    if (!canWriteProjects(scope)) {
      return apiError("authorization_error", "Not allowed to change this project", { status: 403, requestId });
    }
    // R4: body, schema and pick identity, all before any project read.
    const body: unknown = await request.json().catch(() => null);
    if (body === null) return apiError("validation_error", "Invalid JSON body", { requestId });
    const parsed = escalateRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }
    if (!escalationPickMatches(parsed.data)) {
      return apiError("validation_error", "The chosen system does not match the requested standard system", {
        requestId,
      });
    }
    return await escalate(env.DB, id, scope, parsed.data, requestId);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "dc_escalation_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
