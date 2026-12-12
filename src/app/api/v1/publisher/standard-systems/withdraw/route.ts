/**
 * POST /api/v1/publisher/standard-systems/withdraw
 *
 * A C1 publisher owner/admin withdraws one system code (EBATT-677 Sprint 3,
 * spec §4.4). Every **live** row of the code is withdrawn in one guarded UPDATE
 * (A4: a partial upload can leave a published v1 and a pending v2); superseded
 * history is untouched. `withdrawn` covers both publisher withdrawal and
 * operator rejection (`review-queue.ts:134`); the as-built note is the docs
 * stage's job. The write roles are `CATALOGUE_WRITE_ROLES`; the organisation
 * always comes from the capability guard, never from the body.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  withdrawPublisherSystem,
  type PublisherWithdrawOutcome,
} from "@/lib/dc-systems/publisher-console-queries";
import { publisherDcSystemRowSchema } from "@/lib/dc-systems/publisher-rows";
import {
  resolvePublisherCaller,
  resolvePublisherEnv,
} from "@/lib/dc-systems/publisher-route-auth";
import { CATALOGUE_WRITE_ROLES } from "@/lib/dc-systems/publisher-upsert";

export const dynamic = "force-dynamic";

/** Exactly one key: a body `orgId` is refused rather than ignored. */
const withdrawBodySchema = z
  .object({ systemCode: publisherDcSystemRowSchema.shape.system_code })
  .strict();

/** Step: map every failed outcome to its envelope; messages match the effect. */
function outcomeResponse(
  outcome: Exclude<PublisherWithdrawOutcome, { kind: "withdrawn" }>,
  systemCode: string,
  requestId: string,
): Response {
  if (outcome.kind === "not_found") {
    return apiError(
      "validation_error",
      `No live row with system code ${systemCode} in this organisation's catalogue — nothing withdrawn`,
      { status: 404, requestId },
    );
  }
  if (outcome.kind === "forbidden") {
    return apiError(
      "authorization_error",
      "You can no longer maintain this organisation's catalogue — nothing written",
      { status: 403, requestId },
    );
  }
  if (outcome.kind === "conflict") {
    return apiError(
      "validation_error",
      "The catalogue changed while withdrawing — nothing withdrawn; reload and retry",
      { status: 409, requestId, details: { reason: outcome.reason } },
    );
  }
  if (outcome.kind === "not_applied") {
    return apiError(
      "validation_error",
      "The catalogue changed during the write — nothing withdrawn; reload and retry",
      { status: 409, requestId },
    );
  }
  // The batch committed part of the withdrawal: this must not claim "nothing".
  return apiError(
    "validation_error",
    `The catalogue changed during the write: ${outcome.withdrawn} of ${outcome.planned} live rows of ` +
      `${systemCode} were withdrawn — reload to see the current state`,
    { status: 409, requestId, details: { withdrawn: outcome.withdrawn, planned: outcome.planned } },
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolvePublisherEnv(requestId);
    if ("refusal" in env) return env.refusal;
    const caller = await resolvePublisherCaller(request, env, requestId, CATALOGUE_WRITE_ROLES);
    if ("refusal" in caller) return caller.refusal;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const parsed = withdrawBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid withdraw request", {
        requestId,
        details: {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      });
    }

    const { systemCode } = parsed.data;
    const outcome = await withdrawPublisherSystem(
      env.DB,
      { orgId: caller.orgId, userId: caller.userId },
      systemCode,
    );
    if (outcome.kind !== "withdrawn") return outcomeResponse(outcome, systemCode, requestId);

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      {
        withdrawn: outcome.withdrawn,
        systemCode: outcome.systemCode,
        id: outcome.rows[0].id,
        version: outcome.rows[0].version,
        rows: outcome.rows,
      },
      { standard: "EBATT-677", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "publisher_withdraw_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
