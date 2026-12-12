/**
 * POST /api/v1/admin/manufacturers/[id]/approve
 * Approve a pending manufacturer registration.
 * Generates a magic link and sends welcome email.
 * Requires admin role.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  approveRegistration,
  getManufacturerUser,
} from "@/lib/manufacturer-auth/registration-queries";
import { initiateManufacturerLogin } from "@/lib/manufacturer-auth/magic-link";
import { sendRegistrationApprovalEmail } from "@/lib/manufacturer-auth/registration-emails";
import { CREDIT_COSTS } from "@/lib/credits/types";
import {
  countActivePublishers,
  isSeedingDateOpen,
  starterGrantAmount,
} from "@/lib/credits/seeding-window";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

// EBATT-232 / ADR-011, amended by OD-14 (EBATT-677): idempotent starter grant on
// manufacturer approval — `inWindowStarterGrant` (10) while the seeding window is
// open, else `CREDIT_COSTS.vendor_lead_starter_grant` (3). One promotional grant
// per vendor, whatever its amount; no top-up.
// Best-effort — errors logged, never re-thrown. The approve transaction has already
// committed by the time we get here; a grant failure must not 5xx the approval.
async function grantStarterCreditsIfMissing(
  db: D1Database,
  manufacturerId: number,
  tenantId: string,
  requestId: string,
): Promise<{ granted: boolean }> {
  const userId = String(manufacturerId);
  try {
    const now = new Date();
    const activePublishers = isSeedingDateOpen(now) ? await countActivePublishers(db) : null;
    const amount =
      activePublishers === null
        ? CREDIT_COSTS.vendor_lead_starter_grant
        : starterGrantAmount(now, activePublishers);
    const result = await db
      .prepare(
        `INSERT INTO credits (
           user_id, credit_type, credits_granted, credits_remaining,
           expires, expiry_date, tenant_id
         )
         SELECT ?, 'promotional', ?, ?, FALSE, NULL, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM credits
            WHERE user_id = ?
              AND credit_type = 'promotional'
         )`,
      )
      .bind(userId, amount, amount, tenantId, userId)
      .run();
    const granted = (result.meta?.changes ?? 0) === 1;
    console.log(
      JSON.stringify({
        event: "vendor_starter_grant",
        manufacturerId,
        granted,
        amount: granted ? amount : 0,
        activePublishers,
        requestId,
      }),
    );
    return { granted };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "vendor_starter_grant_error",
        manufacturerId,
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { granted: false };
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const env = {
      DB: cfCtx?.env?.DB as D1Database,
      RESEND_API_KEY: (cfCtx?.env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY ?? "") as string,
    };
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    }

    const { id } = await params;
    const manufacturerId = parseInt(id, 10);
    if (isNaN(manufacturerId) || manufacturerId <= 0) {
      return apiError("validation_error", "Invalid manufacturer ID", { status: 400, requestId });
    }

    const result = await approveRegistration(env.DB, manufacturerId);
    if (result.changes === 0) {
      return apiError("validation_error", "Manufacturer not found or not in pending status", {
        status: 404,
        requestId,
      });
    }

    // Tenant fallback: neither manufacturers nor manufacturer_users carries a
    // tenant_id column, so the spec FR-7 fallback applies (literal 'default').
    await grantStarterCreditsIfMissing(env.DB, manufacturerId, "default", requestId);

    // Get manufacturer user to send approval email with magic link
    const user = await getManufacturerUser(env.DB, manufacturerId);
    if (user) {
      // Generate magic link token for first login
      const loginResult = await initiateManufacturerLogin(user.email, env);
      if (loginResult) {
        // Must await — Cloudflare Workers terminate unawaited promises after response
        const approvalResult = await sendRegistrationApprovalEmail(
          user.email,
          loginResult.token,
          user.companyName,
          env.RESEND_API_KEY,
        );
        if (!approvalResult.success) {
          console.error("Failed to send registration approval email:", approvalResult.error);
        }
      }
    }

    return apiSuccess(
      { manufacturerId, status: "active" },
      { standard: "EBATT-041", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_approve_registration_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
