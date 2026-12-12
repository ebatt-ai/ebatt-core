/**
 * GET|POST|DELETE /api/v1/admin/interviews/cohorts/[id]/gate (EBATT-705 Sprint 3, PRD §4, §7.6).
 * Home site → cookie session → requirePlatformRole: GET needs admin; POST (confirm) and DELETE
 * (revoke) need super_admin. State is derived (gate-rules.ts), never stored. Refusal codes in
 * error.details.code. Logs carry the event, request id and error message only — never a body.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import type { AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCohort } from "@/lib/interviews/cohort-queries";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_ITEM_IDS } from "@/lib/interviews/content/gate-checklists";
import { confirmGate, listGateConfirmations, revokeGate } from "@/lib/interviews/gate-queries";
import {
  checkTickedItems, currentGateChecklist, currentGateVersions, deriveGateState, gateChecklistItems,
  type GateTickCheck, type InterviewGateVersions,
} from "@/lib/interviews/gate-rules";
import { resolveInterviewSession, type InterviewRouteEnv } from "@/lib/interviews/route-context";
import type { InterviewCohort, InterviewGateConfirmation } from "@/lib/interviews/types";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-705";
const VERSION_MAX = 40;
const REASON_MAX = 500;

interface RouteParams { params: Promise<{ id: string }> }
interface Operator { env: InterviewRouteEnv; context: AuthContext; cohort: InterviewCohort }

const confirmBody = z.object({
  tickedItemIds: z.array(z.enum(INTERVIEW_GATE_ITEM_IDS)).max(INTERVIEW_GATE_ITEM_IDS.length),
  checklistVersion: z.string().min(1).max(VERSION_MAX), consentTextVersion: z.string().min(1).max(VERSION_MAX),
}).strict();

const revokeBody = z.object({ reason: z.string().trim().min(1).max(REASON_MAX) }).strict();

/** Session → literal platform guard (census: both roles written out) → the cohort or 404. */
async function resolveOperator(
  request: NextRequest, { params }: RouteParams, requestId: string, write: boolean,
): Promise<Operator | Response> {
  const session = await resolveInterviewSession(request, requestId);
  if (session instanceof Response) return session;
  const authorization = write
    ? requirePlatformRole(session.context, "super_admin")
    : requirePlatformRole(session.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
  }
  const cohort = await getCohort(session.env.DB, (await params).id);
  if (!cohort) return apiError("validation_error", "Cohort not found", {
    status: 404, requestId, details: { code: "cohort_not_found" },
  });
  return { ...session, cohort };
}

function logUnexpected(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "interview_gate_error", requestId, error: message }));
}

/** The parsed body, or a 400 that names what the endpoint accepts. Never a bare catch. */
async function readJson(request: NextRequest, requestId: string, hint: string): Promise<unknown | Response> {
  try { return await request.json(); } catch {
    return apiError("validation_error", `Body must be JSON ${hint}`, { requestId });
  }
}

function success(payload: Record<string, unknown>, requestId: string, startTime: number): Response {
  return apiSuccess(payload, { standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime) });
}

/** The gate payload: cohort, current checklist (A3 contentStatus), consent notice, derived gate. */
async function gatePayload(operator: Operator): Promise<Record<string, unknown>> {
  const { cohort, env } = operator;
  const rows: InterviewGateConfirmation[] = await listGateConfirmations(env.DB, cohort.id);
  const checklist = currentGateChecklist(cohort.guideId);
  const consentText = activeConsentText();
  const { id, kind, guideId, name, status } = cohort;
  return {
    cohort: { id, kind, guideId, name, status },
    checklist: {
      guideId, version: checklist.version, contentStatus: checklist.contentStatus, items: gateChecklistItems(guideId),
    },
    consentText: { version: consentText.version, legalStatus: consentText.legalStatus },
    gate: deriveGateState(guideId, rows),
    confirmations: rows,
  };
}

/** POST step 2: the caller confirmed a checklist/consent pair it was not shown (409). */
function versionRefusal(current: InterviewGateVersions, requestId: string): Response {
  const { checklistVersion, consentTextVersion } = current;
  return apiError("validation_error", "The checklist or consent text changed since it was shown; reload", {
    status: 409, requestId, details: { code: "gate_version_changed", checklistVersion, consentTextVersion },
  });
}

/** POST steps 3–4: ticked items the guide does not hold (400), then unticked required items (400). */
function tickRefusal(check: GateTickCheck, requestId: string): Response | null {
  if (check.unexpectedItemIds.length > 0) {
    return apiError("validation_error", "Ticked checklist item(s) this cohort does not hold", {
      requestId, details: { code: "gate_items_unexpected", unexpectedItemIds: check.unexpectedItemIds } });
  }
  if (check.missingItemIds.length > 0) {
    return apiError("validation_error", `Unticked checklist item(s): ${check.missingItemIds.join(", ")}`, {
      requestId, details: { code: "gate_items_missing", missingItemIds: check.missingItemIds } });
  }
  return null;
}

/** POST: body → versions → ticks → the guarded insert. 200, not 201 (spec §4.6 step 6). */
async function confirmRequest(
  operator: Operator, request: NextRequest, requestId: string, startTime: number,
): Promise<Response> {
  const { cohort, context, env } = operator;
  const body = await readJson(request, requestId, `{ tickedItemIds, checklistVersion, consentTextVersion }`);
  if (body instanceof Response) return body;
  const parsed = confirmBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid gate confirmation", { requestId, details: { issues: parsed.error.issues } });
  }
  const current = currentGateVersions(cohort.guideId);
  const stale = parsed.data.checklistVersion !== current.checklistVersion
    || parsed.data.consentTextVersion !== current.consentTextVersion;
  if (stale) return versionRefusal(current, requestId);
  const refusedTicks = tickRefusal(checkTickedItems(cohort.guideId, parsed.data.tickedItemIds), requestId);
  if (refusedTicks) return refusedTicks;
  const outcome = await confirmGate(env.DB, {
    cohortId: cohort.id, ...current,
    itemIds: currentGateChecklist(cohort.guideId).itemIds, confirmedBy: context.userId,
  });
  if (outcome.kind === "already_confirmed") {
    return apiError("validation_error", "This cohort's gate is already confirmed", {
      status: 409, requestId, details: { code: "gate_already_confirmed" },
    });
  }
  return success(await gatePayload(operator), requestId, startTime);
}

/** DELETE: a reason is required; nothing unrevoked is 409; the row is kept and gains revoked_*. */
async function revokeRequest(
  operator: Operator, request: NextRequest, requestId: string, startTime: number,
): Promise<Response> {
  const body = await readJson(request, requestId, `{ reason }`);
  if (body instanceof Response) return body;
  const parsed = revokeBody.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "A revocation reason is required", { requestId, details: { issues: parsed.error.issues } });
  }
  const revokedCount = await revokeGate(operator.env.DB, { cohortId: operator.cohort.id,
    revokedBy: operator.context.userId, reason: parsed.data.reason });
  if (revokedCount === 0) {
    return apiError("validation_error", "This cohort's gate is not confirmed", {
      status: 409, requestId, details: { code: "gate_not_confirmed" },
    });
  }
  return success({ revokedCount, ...(await gatePayload(operator)) }, requestId, startTime);
}

export async function GET(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, route, requestId, false);
    if (operator instanceof Response) return operator;
    return success(await gatePayload(operator), requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function POST(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, route, requestId, true);
    if (operator instanceof Response) return operator;
    return await confirmRequest(operator, request, requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function DELETE(request: NextRequest, route: RouteParams): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const operator = await resolveOperator(request, route, requestId, true);
    if (operator instanceof Response) return operator;
    return await revokeRequest(operator, request, requestId, startTime);
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
