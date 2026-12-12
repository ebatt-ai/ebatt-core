/**
 * POST /api/v1/testimonials/mine/withdraw — blank the author's live row and mark it withdrawn
 * (PRD C9). Idempotent: a second call changes nothing and answers { withdrawn: false }. Switch and
 * home tenant are checked before authenticateRequest (C15).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { withdrawLiveTestimonial } from "@/lib/testimonials/store";
import {
  isTestimonialsEnabled, isTestimonialsHomeTenant, type TestimonialEnv,
} from "@/lib/testimonials/switch";

export const dynamic = "force-dynamic";
const STANDARD = "EBATT-966";
const NOT_FOUND = "Not found";

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isTestimonialsEnabled()) {
    return apiError("validation_error", NOT_FOUND, { status: 404, requestId });
  }
  const env = getCloudflareEnv<TestimonialEnv>();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  if (!(await isTestimonialsHomeTenant(request, env))) {
    return apiError("validation_error", NOT_FOUND, { status: 404, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const withdrawn = await withdrawLiveTestimonial(
    env.DB, auth.context.userId, auth.context.tenantId,
  );
  return apiSuccess({ withdrawn }, { standard: STANDARD, requestId });
}
