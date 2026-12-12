/**
 * GET|POST /api/v1/admin/dc-systems/review-queue
 *
 * Platform-operator review of a publisher's first catalogue publication
 * (EBATT-671 Sprint 5, spec §4.9 as amended by A1/A2/A9). GET lists every
 * org's pending rows with a content hash; POST approves or rejects exactly the
 * rows the operator listed, keyed by that hash and the exact id set. Both
 * methods are gated by requirePlatformRole(..., "admin"): a platform role is
 * not enough without an active operator-org membership, and the write repeats
 * the same rule in SQL (A1).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR, requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  REVIEW_IDS_MAX,
  listPendingPublications,
  reviewPendingPublication,
  type ReviewOutcome,
} from "@/lib/dc-systems/review-queue";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const QUEUE_HASH_PATTERN = /^[0-9a-f]{64}$/;
const ORG_ID_MAX = 128;

const reviewBodySchema = z.object({
  orgId: z
    .string()
    .min(1)
    .max(ORG_ID_MAX)
    .refine((value) => value !== OPERATOR_ORG_ID, {
      message: "orgId must not be the operator organisation",
    }),
  action: z.enum(["approve", "reject"]),
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(REVIEW_IDS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: "ids must be unique" }),
  queueHash: z.string().regex(QUEUE_HASH_PATTERN),
});

/** CF Workers env; a missing D1 binding is a 503, not a crash. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as
    | Env
    | undefined;
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", {
      status: 503,
      requestId,
    });
  }
  return env;
}

/** authenticateRequest → requirePlatformRole, the same order as the 029D queue. */
async function resolveOperator(
  request: NextRequest,
  env: Env,
  requestId: string,
): Promise<{ userId: string } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, {
      status: auth.status,
      requestId,
    });
  }
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) {
    return apiError("authorization_error", authorization.error, {
      status: authorization.status,
      requestId,
    });
  }
  return { userId: auth.context.userId };
}

/** A failed POST outcome mapped to the shipped envelope. */
function outcomeResponse(
  outcome: ReviewOutcome,
  requestId: string,
  responseTimeMs: number,
): Response {
  if (outcome.kind === "stale") {
    return apiError(
      "validation_error",
      "The pending rows changed since you listed them — list again; nothing changed",
      { status: 409, requestId },
    );
  }
  if (outcome.kind === "forbidden") {
    return apiError("authorization_error", OPERATOR_ONLY_ERROR, {
      status: 403,
      requestId,
    });
  }
  if (outcome.rows < outcome.requested) {
    // claim↔effect parity (drift 3): the batch committed, so never say "nothing changed".
    const verb = outcome.action === "approve" ? "published" : "withdrawn";
    return apiError(
      "validation_error",
      `Only ${outcome.rows} of ${outcome.requested} rows were still pending; those ` +
        `${outcome.rows} are now ${verb}. List the queue again.`,
      {
        status: 409,
        requestId,
        details: { rows: outcome.rows, requested: outcome.requested },
      },
    );
  }
  return apiSuccess(
    { orgId: outcome.orgId, action: outcome.action, rows: outcome.rows },
    { standard: "EBATT-671", requestId, responseTimeMs },
  );
}

function logUnexpected(requestId: string, error: unknown): void {
  console.error(
    JSON.stringify({
      event: "dc_review_queue_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;
    const publications = await listPendingPublications(env.DB);
    return apiSuccess(
      { publications },
      {
        standard: "EBATT-671",
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError(
        "validation_error",
        "Body must be JSON { orgId, action, ids, queueHash }",
        { requestId },
      );
    }
    const parsed = reviewBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid review request", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }
    const outcome = await reviewPendingPublication(env.DB, {
      userId: operator.userId,
      ...parsed.data,
    });
    return outcomeResponse(
      outcome,
      requestId,
      Math.round(performance.now() - startTime),
    );
  } catch (error) {
    logUnexpected(requestId, error);
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
