/**
 * GET /api/v1/admin/feedback/screenshots/[feedbackId] (EBATT-861, PRD P2 / #2793).
 * Feedback screenshots were served from a public r2.dev URL embedded in the GitHub
 * issue. This route serves the stored object to platform admins only.
 * Anonymous → 401, non-admin/non-operator → 403, malformed id → 400, missing → 404.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import { getFeedbackBucket } from "@/lib/delivery/r2-types";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}
interface RouteParams {
  params: Promise<{ feedbackId: string }>;
}

/** generateFeedbackId() in src/app/api/v1/feedback/route.ts emits 12 bytes as lowercase hex. */
const FEEDBACK_ID = /^[a-f0-9]{24}$/;

export async function GET(
  request: NextRequest,
  { params }: RouteParams,
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const cfContext = (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] as { env?: Env } | undefined;
    if (!cfContext?.env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, cfContext.env);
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

    const { feedbackId } = await params;
    if (!FEEDBACK_ID.test(feedbackId)) {
      return apiError("validation_error", "Invalid feedback id", {
        status: 400,
        requestId,
      });
    }

    const object = await getFeedbackBucket().get(`screenshots/${feedbackId}.png`);
    if (object === null) {
      return apiError("validation_error", "Screenshot not found", {
        status: 404,
        requestId,
      });
    }

    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": `inline; filename="${feedbackId}.png"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "feedback_screenshot_route_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
