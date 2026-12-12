/**
 * POST /api/v1/orgs/current/invitations — invite an email address into the acting business
 * organisation (EBATT-669 Sprint 4).
 *
 * Error order (spec §5 Sprint 4, "403 before 400"): 503 no DB → 401 → 403 manager check, then the
 * owner-grant check when the body parsed → 400 body → 429 limiter → 409 already a member → 403
 * when the guarded write inserts nothing (the actor lost the role mid-request, A2) → 201.
 * The body never names the org: the org id and the inviter come from the server-side ActorContext.
 * `emailSent` is `sendInvitationEmail`'s own boolean — the route never claims a delivery itself —
 * and the invitation row exists whether or not the send succeeded.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { orgAdminDenial, roleGrantDenial } from "@/lib/orgs/admin-guard";
import { sendInvitationEmail } from "@/lib/orgs/invitation-email";
import { createInvitation } from "@/lib/orgs/invitations";
import { MEMBERSHIP_ROLES, PROJECT_ACCESS_LEVELS } from "@/lib/orgs/types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
}

const InviteBody = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(MEMBERSHIP_ROLES).default("member"),
  projectAccess: z.enum(PROJECT_ACCESS_LEVELS).default("own"),
}).strict();

const BODY_MESSAGE = "Body must be { email, role?, projectAccess? }.";

const INVITES_PER_MINUTE = 10;
const MINUTE_MS = 60_000;
/**
 * Per-isolate burst bound. This bounds one isolate's burst per user, not a determined sender
 * across isolates; that limitation is the spec's and is stated plainly (§4.3).
 */
const inviteCounts = new Map<string, { count: number; resetAt: number }>();

/** Counts one attempt for the user; false once the window's allowance is spent. */
function underLimit(userId: string, now: number = Date.now()): boolean {
  const entry = inviteCounts.get(userId);
  if (!entry || entry.resetAt <= now) {
    inviteCounts.set(userId, { count: 1, resetAt: now + MINUTE_MS });
    return true;
  }
  if (entry.count >= INVITES_PER_MINUTE) return false;
  entry.count += 1;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const actor = auth.context.actor;
    const org = actor?.org;
    const actorRole = actor?.membershipRole;
    const parsed = InviteBody.safeParse(await request.json().catch(() => null));
    const denial = orgAdminDenial(actor) ??
      (org && actorRole && parsed.success ? roleGrantDenial(actorRole, parsed.data.role) : null);
    if (denial) {
      return apiError("authorization_error", denial.message, { status: denial.status, requestId });
    }
    if (!parsed.success) {
      return apiError("validation_error", BODY_MESSAGE, { status: 400, requestId });
    }
    // Unreachable after a null denial, but TypeScript cannot see the guarantee.
    if (!org || !actorRole) {
      return apiError("authorization_error", "You have no acting organisation.", { status: 403, requestId });
    }

    const userId = auth.context.userId;
    if (!underLimit(userId)) {
      return apiError("rate_limit_exceeded", "Too many invitations; try again in a minute.", { status: 429, requestId });
    }

    const created = await createInvitation(env.DB, {
      orgId: org.id,
      invitedBy: userId,
      email: parsed.data.email,
      role: parsed.data.role,
      projectAccess: parsed.data.projectAccess,
    });
    if (created.kind === "already_member") {
      return apiError("validation_error", `${parsed.data.email} is already a member of ${org.name}.`, {
        status: 409, requestId,
      });
    }
    if (created.kind === "forbidden") {
      return apiError("authorization_error", `Your role in ${org.name} no longer allows this invitation.`, {
        status: 403, requestId,
      });
    }

    const emailSent = await sendInvitationEmail({
      apiKey: env.RESEND_API_KEY,
      tenant: requestTenant(auth),
      orgName: org.name,
      email: created.invitation.email,
      expiresAt: created.invitation.expiresAt,
    });

    return apiSuccess({ invitation: created.invitation, emailSent }, {
      standard: "EBATT-669",
      requestId,
      status: 201,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "orgs_invite_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to create the invitation", { status: 500, requestId });
  }
}
