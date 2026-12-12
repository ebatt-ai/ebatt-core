/**
 * PATCH/DELETE /api/v1/orgs/current/members/{userId} — change a member's role or project access,
 * or remove the member (EBATT-669 Sprint 5).
 *
 * Owner/admin only, answered before any D1 read (`orgAdminDenial`). The org id and the actor's
 * user id come only from the server-side ActorContext; the path names only the target user.
 * The write itself re-checks the actor (amendment A2) and the last-owner rule (A1), so a demotion
 * between authentication and the write still fails; `memberChangeDenial` is only the fast
 * pre-check. `last_owner` is a 409, and a `vendor_join` removal is the 409 the pre-check also
 * uses; both paths answer their 409 as `validation_error`, so the code never depends on which
 * one caught the refusal.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { VENDOR_JOIN_DENIAL, memberChangeDenial, orgAdminDenial, type Denial } from "@/lib/orgs/admin-guard";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { changeMember, getMember, removeMember, type MemberWriteResult } from "@/lib/orgs/members";
import { MEMBERSHIP_ROLES, PROJECT_ACCESS_LEVELS } from "@/lib/orgs/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

type ActingOrg = NonNullable<ActorContext["org"]>;

interface Authorised {
  ok: true;
  env: Env;
  org: ActingOrg;
  actorRole: NonNullable<ActorContext["membershipRole"]>;
  actorUserId: string;
}

interface Refused {
  ok: false;
  response: Response;
}

const PatchBody = z.object({
  role: z.enum(MEMBERSHIP_ROLES).optional(),
  projectAccess: z.enum(PROJECT_ACCESS_LEVELS).optional(),
}).strict().refine((body) => body.role !== undefined || body.projectAccess !== undefined);

const BODY_MESSAGE = "Body must be { role?, projectAccess? } with at least one key.";

/** 503 no DB → 401 → `orgAdminDenial` 403 → the TypeScript narrowing 403. */
async function authorise(request: NextRequest, requestId: string): Promise<Authorised | Refused> {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
  if (!env?.DB) {
    return { ok: false, response: apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId }) };
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return { ok: false, response: apiError("authentication_error", auth.error, { status: auth.status, requestId }) };
  }

  const actor = auth.context.actor;
  const denial = orgAdminDenial(actor);
  if (denial) {
    return { ok: false, response: apiError("authorization_error", denial.message, { status: denial.status, requestId }) };
  }
  // orgAdminDenial returns null only for a business org with a role; TypeScript cannot see it.
  const org = actor?.org;
  const actorRole = actor?.membershipRole;
  if (!org || !actorRole) {
    return { ok: false, response: apiError("authorization_error", "You have no acting organisation.", { status: 403, requestId }) };
  }
  return { ok: true, env, org, actorRole, actorUserId: auth.context.userId };
}

/** Maps a guarded write's outcome to the response the API contract names, or null for `ok`. */
function writeFailure(result: MemberWriteResult, org: ActingOrg, requestId: string): Response | null {
  switch (result) {
    case "ok":
      return null;
    case "not_found":
      return apiError("validation_error", `No such member in ${org.name}.`, { status: 404, requestId });
    case "forbidden":
      return apiError("authorization_error", `Your role in ${org.name} no longer allows this change.`, {
        status: 403, requestId,
      });
    case "vendor_join":
      return apiError("validation_error", VENDOR_JOIN_DENIAL.message, {
        status: VENDOR_JOIN_DENIAL.status, requestId,
      });
    case "last_owner":
      return apiError("validation_error", `${org.name} must keep at least one owner.`, {
        status: 409, requestId,
      });
  }
}

/**
 * Maps a pre-check denial to its response with the same codes `writeFailure` uses: a 403 is
 * `authorization_error`, a 409 (the vendor-join refusal) is `validation_error`, so the pre-check
 * and the write result never disagree on the same refusal.
 */
function denialFailure(denial: Denial, org: ActingOrg, requestId: string): Response {
  const vendorJoin = denial === VENDOR_JOIN_DENIAL ? writeFailure("vendor_join", org, requestId) : null;
  return vendorJoin ?? apiError("authorization_error", denial.message, { status: denial.status, requestId });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const auth = await authorise(request, requestId);
    if (!auth.ok) return auth.response;

    const parsed = PatchBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return apiError("validation_error", BODY_MESSAGE, { status: 400, requestId });
    }

    const { userId } = await params;
    const target = await getMember(auth.env.DB, auth.org.id, userId);
    if (!target) {
      return apiError("validation_error", `No such member in ${auth.org.name}.`, { status: 404, requestId });
    }

    const denial = memberChangeDenial(auth.actorRole, target, { role: parsed.data.role });
    if (denial) {
      return denialFailure(denial, auth.org, requestId);
    }

    const result = await changeMember(
      auth.env.DB, auth.org.id, userId, auth.actorUserId, parsed.data,
    );
    const failure = writeFailure(result, auth.org, requestId);
    if (failure) return failure;

    // Never return a member that no longer exists: a concurrent removal is a 404, not a stale body.
    const member = await getMember(auth.env.DB, auth.org.id, userId);
    if (!member) {
      return apiError("validation_error", `No such member in ${auth.org.name}.`, { status: 404, requestId });
    }
    return apiSuccess({ member }, {
      standard: "EBATT-669",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_member_change_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to change the member", { status: 500, requestId });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const auth = await authorise(request, requestId);
    if (!auth.ok) return auth.response;

    const { userId } = await params;
    const target = await getMember(auth.env.DB, auth.org.id, userId);
    if (!target) {
      return apiError("validation_error", `No such member in ${auth.org.name}.`, { status: 404, requestId });
    }

    const denial = memberChangeDenial(auth.actorRole, target, "remove");
    if (denial) {
      return denialFailure(denial, auth.org, requestId);
    }

    const result = await removeMember(auth.env.DB, auth.org.id, userId, auth.actorUserId);
    const failure = writeFailure(result, auth.org, requestId);
    if (failure) return failure;

    return apiSuccess({ removed: true }, {
      standard: "EBATT-669",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_member_remove_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to remove the member", { status: 500, requestId });
  }
}
