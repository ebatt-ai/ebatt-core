/**
 * POST /api/v1/projects/[id]/package — assemble the project package (EBATT-547, P15,
 * PRD D6, #1135). Owner-scoped (getProjectContext is user-scoped). Body
 * `{ notApplicable?: string[] }`: E6 checklist slots the owner marked N/A; unknown keys
 * are ignored. The charge is the last step (project-package.ts).
 * 201 ProjectPackageResult · 402 short balance or refused charge (nothing kept) ·
 * 404 not the caller's project · 409 raced charge (package withdrawn) · 413 filed PDFs
 * over the merge limit · 500 "No credits were charged." when reading, composing or
 * filing fails · generic 500 when the charge state is unknown.
 * DO NOT add `export const runtime = 'edge'` — opennextjs-cloudflare incompatible.
 */
import { NextRequest, type NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getProjectContext } from "@/lib/project-context/queries";
import { getDocumentsByProjectForCard } from "@/lib/doc-register/queries";
import { computePackageChecklist } from "@/lib/project-workspace/package-checklist";
import {
  assembleProjectPackage, MAX_PACKAGE_INPUT_BYTES, type AssembleOutcome,
} from "@/lib/packages/project-package";
import { creditsWaivedFor } from "@/lib/credits/tenant-waiver";
import { CREDIT_COSTS } from "@/lib/credits/types";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

const bodySchema = z.object({ notApplicable: z.array(z.string().max(64)).max(32).default([]) });

const mb = (bytes: number): string => (bytes / 1_048_576).toFixed(1);

/** Maps the service outcome to the §4.3 status contract. */
function outcomeResponse(outcome: AssembleOutcome, cost: number, requestId: string): NextResponse {
  switch (outcome.kind) {
    case "too_large":
      return apiError("validation_error",
        `The filed PDFs total ${mb(outcome.totalBytes)} MB; a package can merge up to ${mb(MAX_PACKAGE_INPUT_BYTES)} MB. Nothing was charged.`,
        { status: 413, requestId, details: { totalBytes: outcome.totalBytes, limitBytes: MAX_PACKAGE_INPUT_BYTES } });
    case "insufficient_credits":
      return apiError("validation_error", `Assembling costs ${cost} credits. Nothing was charged.`, {
        status: 402, requestId, details: { creditsNeeded: cost, creditsAvailable: outcome.available },
      });
    case "failed_before_charge":
      console.error(JSON.stringify({ event: "project_package_failed_before_charge", requestId, error: outcome.error }));
      return apiError("internal_error", "Could not assemble the package. No credits were charged.", {
        status: 500, requestId, details: { creditsCharged: 0 },
      });
    case "charge_refused":
      return outcome.raced
        ? apiError("validation_error", "Your balance changed while the package was assembled. Nothing was charged.", {
            status: 409, requestId, details: { creditsNeeded: cost },
          })
        : apiError("validation_error",
            `Assembling costs ${cost} credits, and no single credit pack on your account has ${cost} left. Nothing was charged.`,
            { status: 402, requestId, details: { creditsNeeded: cost } });
    case "assembled":
      console.log(JSON.stringify({
        event: "project_package_assembled", requestId,
        docRegisterId: outcome.result.docRegisterId, purchaseId: outcome.result.purchaseId,
      }));
      return apiSuccess(outcome.result, { status: 201, requestId, standard: "EBATT-547" });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for("__cloudflare-context__")
    ]?.env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid package request", {
        requestId, details: { issues: parsed.error.issues },
      });
    }
    const project = await getProjectContext(env.DB, id, auth.context.userId);
    if (!project) return apiError("authorization_error", "Project not found", { status: 404, requestId });

    const rows = computePackageChecklist(
      await getDocumentsByProjectForCard(env.DB, auth.context.tenantId, id, { limit: 500 }),
      new Set(parsed.data.notApplicable),
    );
    const outcome = await assembleProjectPackage({
      db: env.DB, r2: env.PROJECT_DOCS, tenantId: auth.context.tenantId, userId: auth.context.userId,
      project: { id, name: project.name, projectCode: project.projectCode },
      missing: rows.filter((r) => r.state === "missing" || r.state === "vendor-pending").map((r) => r.slot.label),
      notApplicable: rows.filter((r) => r.state === "na" && r.slot.kind !== "placeholder").map((r) => r.slot.label),
      now: new Date(),
      waived: creditsWaivedFor(auth.tenant),
    });
    return outcomeResponse(outcome, CREDIT_COSTS.project_package, requestId);
  } catch (err) {
    console.error(JSON.stringify({
      event: "project_package_error", requestId, error: err instanceof Error ? err.message : String(err),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
