/**
 * POST /api/v1/interviews/me/withdraw (EBATT-720 Sprint 2, PRD §7.7). The respondent chain of
 * `withRespondent` (503 → tenant host 404 → 401 → API key 401 session_required → no `sent`
 * invitation 404 invitation_not_found) → body `{ confirm: true }` (400 invalid_body) →
 * `withdrawInvitation` → 200 with what D1 removed. Any stage, including after completion and
 * before consent. A second call finds no `sent` invitation, so it is the chain's 404.
 * No logging here (A3: `withRespondent` owns the one error line).
 */
import type { NextRequest } from "next/server";
import { apiSuccess } from "@/lib/api/response";
import { respondentRefusal, withRespondent } from "@/lib/interviews/respondent-route";
import { withdrawInvitation } from "@/lib/interviews/withdrawal";
import { respondentWithdrawSchema } from "@/lib/interviews/withdrawal-bodies";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-720";

export async function POST(request: NextRequest): Promise<Response> {
  return withRespondent(request, "interview_me_withdraw_post_error", async (caller) => {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch (error) {
      void error;
      return respondentRefusal(caller.requestId, 400, "invalid_body", "A JSON body is required");
    }
    if (!respondentWithdrawSchema.safeParse(raw).success) {
      return respondentRefusal(
        caller.requestId, 400, "invalid_body", "Confirm the withdrawal with { confirm: true }",
      );
    }
    const outcome = await withdrawInvitation(caller.env.DB, caller.invitation.id);
    if (outcome.kind !== "withdrawn") {
      // The invitation stopped being `sent` between the chain's lookup and the batch.
      return respondentRefusal(
        caller.requestId, 404, "invitation_not_found", "No interview invitation for this address",
      );
    }
    return apiSuccess(outcome.result, {
      standard: STANDARD,
      requestId: caller.requestId,
      responseTimeMs: Math.round(performance.now() - caller.startTime),
    });
  });
}
