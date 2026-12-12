/**
 * GET /api/v1/admin/interviews/bank (EBATT-710 Sprint 5, PRD §7.4, §8 IC_S4). Home site → cookie
 * session → requirePlatformRole(…, "admin"), then query validation, then the chosen view. The
 * version-that-names-another-guide check is a 400 version_guide_mismatch before bankSet, whose null
 * is the 404 bank_version_not_found (guide NS until IC_S16, A4@3, any unknown version). The query is
 * `.strict()`: an unknown key is 400, so later console code must not add cache-busting parameters
 * (amendment A7(i)). Logs carry the event, request id and error message only — never question text.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { operatorBankView } from "@/lib/interviews/content/question-tags";
import { respondentBankView } from "@/lib/interviews/respondent-view";
import { resolveInterviewSession } from "@/lib/interviews/route-context";
import { INTERVIEW_GUIDE_IDS } from "@/lib/interviews/vocab";

export const dynamic = "force-dynamic";
const STANDARD = "EBATT-710";

const bankQuery = z
  .object({
    guide: z.enum(INTERVIEW_GUIDE_IDS),
    version: z.string().regex(/^[A-Z][A-Z0-9]@[1-9]\d{0,2}$/).optional(),
    view: z.enum(["operator", "respondent"]).default("operator"),
  })
  .strict();

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const session = await resolveInterviewSession(request, requestId);
    if (session instanceof Response) return session;
    const authorization = requirePlatformRole(session.context, "admin");
    if (!authorization.authorized) {
      return apiError("authorization_error", authorization.error, { status: authorization.status, requestId });
    }
    const parsed = bankQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      return apiError("validation_error", "Invalid bank query", { requestId, details: { issues: parsed.error.issues } });
    }
    const { guide, version, view } = parsed.data;
    if (version !== undefined && !version.startsWith(`${guide}@`)) {
      return apiError("validation_error", "version names another guide", {
        requestId, details: { code: "version_guide_mismatch" },
      });
    }
    const set = bankSet(guide, version);
    if (!set) {
      return apiError("validation_error", "No question set for that guide and version", {
        status: 404, requestId, details: { code: "bank_version_not_found" },
      });
    }
    const result = view === "respondent" ? respondentBankView(set) : operatorBankView(set);
    return apiSuccess(result, {
      standard: STANDARD, requestId, responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "interview_bank_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
