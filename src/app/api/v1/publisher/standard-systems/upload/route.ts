/**
 * POST /api/v1/publisher/standard-systems/upload?mode=preview|confirm
 *   [&previewHash=<64 lower-case hex>][&data_vintage=YYYY|YYYY-YYYY]
 *
 * Publisher catalogue upload (EBATT-671 Sprint 4, spec §4.8 as amended by
 * drift 3/4): a C1 owner/admin previews a whole range (text/csv, the
 * `data_vintage` query parameter is REQUIRED) or one form row
 * (application/json { dataVintage, row }; a query `data_vintage` is ignored)
 * and confirms it with the preview's hash. A preview writes nothing. Every
 * refusal is the shipped envelope and writes nothing. The A3 custodian check
 * runs before the capability guard; the free checks run before the confirm
 * rate limiter. Request plumbing (content type, vintage, the A5 size bounds,
 * body read, parsing and the limiter) lives in
 * `@/lib/dc-systems/publisher-upload-request`; auth (env, authenticate, the A3
 * custodian refusal, then the capability guard) lives in
 * `@/lib/dc-systems/publisher-route-auth`; this file owns the outcome mapping.
 * A new or changed row without the OD-39 rating basis is 400 on preview and
 * confirm (EBATT-725).
 */
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  basisMissingMessage,
  CATALOGUE_WRITE_ROLES,
  runPublisherUpsert,
  type PublisherUpsertOutcome,
} from "@/lib/dc-systems/publisher-upsert";
import {
  checkConfirmRateLimit,
  parseUploadRequest,
} from "@/lib/dc-systems/publisher-upload-request";
import {
  resolvePublisherCaller,
  resolvePublisherEnv,
  type PublisherRefusal,
} from "@/lib/dc-systems/publisher-route-auth";

export const dynamic = "force-dynamic";

const PREVIEW_HASH_PATTERN = /^[0-9a-f]{64}$/;

interface ModeQuery {
  mode: "preview" | "confirm";
  previewHash?: string;
}

/** Step 5: `mode` and, for a confirm, the preview hash. */
function parseQuery(params: URLSearchParams, requestId: string): ModeQuery | PublisherRefusal {
  const mode = params.get("mode");
  if (mode !== "preview" && mode !== "confirm") {
    return {
      refusal: apiError("validation_error", "mode must be preview or confirm", { requestId }),
    };
  }
  const previewHash = params.get("previewHash") ?? undefined;
  if (mode === "confirm" && (!previewHash || !PREVIEW_HASH_PATTERN.test(previewHash))) {
    return {
      refusal: apiError(
        "validation_error",
        "previewHash (64 lower-case hex characters from the preview) is required to confirm",
        { requestId },
      ),
    };
  }
  return { mode, previewHash };
}

/** Step 12: map every failed upsert outcome to its envelope. */
function outcomeResponse(
  outcome: Exclude<PublisherUpsertOutcome, { ok: true }>,
  requestId: string,
): Response {
  // OD-39 (EBATT-725): the batch never ran, so this must not reach the
  // "only part of the confirmed change applied" claim below.
  if (outcome.kind === "basis_missing") {
    return apiError("validation_error", basisMissingMessage(outcome.errors), {
      requestId,
      details: { errors: outcome.errors },
    });
  }
  if (outcome.kind === "stale_preview") {
    return apiError(
      "validation_error",
      "The catalogue changed since the preview — preview again; nothing written",
      { status: 409, requestId, details: { previewHash: outcome.previewHash } },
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
      "The catalogue changed while confirming — preview again; nothing written",
      { status: 409, requestId, details: { reason: outcome.reason } },
    );
  }
  // The batch committed: this must not claim "nothing written" (claim↔effect parity).
  return apiError(
    "validation_error",
    "The catalogue changed during the write: only part of the confirmed change applied — preview again to see the current state",
    { status: 409, requestId, details: { applied: outcome.applied } },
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

    const params = new URL(request.url).searchParams;
    const query = parseQuery(params, requestId);
    if ("refusal" in query) return query.refusal;

    const parsed = await parseUploadRequest(request, params);
    if ("type" in parsed) {
      return apiError(parsed.type, parsed.message, { requestId, details: parsed.details });
    }
    if (query.mode === "confirm" && !checkConfirmRateLimit(caller.userId)) {
      return apiError("rate_limit_exceeded", "Confirm rate limit: 20 per hour", { requestId });
    }

    const outcome = await runPublisherUpsert(env.DB, {
      orgId: caller.orgId,
      userId: caller.userId,
      rows: parsed.rows,
      scope: parsed.scope,
      dataVintage: parsed.dataVintage,
      mode: query.mode,
      previewHash: query.previewHash,
    });
    if (!outcome.ok) return outcomeResponse(outcome, requestId);

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(outcome.result, { standard: "EBATT-671", requestId, responseTimeMs });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "publisher_upsert_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
