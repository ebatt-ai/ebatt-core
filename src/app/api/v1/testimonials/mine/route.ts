/**
 * GET /api/v1/testimonials/mine — the author's own record (PRD T2). Off or on another tenant:
 * { enabled: false } with no auth, as a branded host would otherwise answer 401 (C10, C15). On:
 * eligibility, used features, form defaults and the latest record; `showing` is true only when the
 * row is among the six the home section would render (C16).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import {
  authorPrefill, homeSectionIds, latestTestimonial, parseFeatureIds, readCalculatorUse,
  usedFeatureIds,
} from "@/lib/testimonials/store";
import {
  isTestimonialsEnabled, isTestimonialsHomeTenant, type TestimonialEnv,
} from "@/lib/testimonials/switch";

export const dynamic = "force-dynamic";
const STANDARD = "EBATT-966";

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isTestimonialsEnabled()) {
    return apiSuccess({ enabled: false }, { standard: STANDARD, requestId });
  }
  const env = getCloudflareEnv<TestimonialEnv>();
  if (!env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  if (!(await isTestimonialsHomeTenant(request, env))) {
    return apiSuccess({ enabled: false }, { standard: STANDARD, requestId });
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  }
  const userId = auth.context.userId;
  const tenantId = auth.context.tenantId;
  const [use, prefill, latest] = await Promise.all([
    readCalculatorUse(env.DB, userId),
    authorPrefill(env.DB, userId),
    latestTestimonial(env.DB, userId, tenantId),
  ]);
  const live = latest !== null && latest.status !== "withdrawn"
    ? {
        status: latest.status,
        body: latest.body,
        byline: latest.byline,
        features: parseFeatureIds(latest.features_ticked),
        showing: latest.status === "approved"
          ? (await homeSectionIds(env.DB, tenantId)).includes(latest.id)
          : false,
      }
    : null;
  return apiSuccess(
    { enabled: true, eligible: use.eligible, usedFeatures: usedFeatureIds(use.kinds), prefill, live },
    { standard: STANDARD, requestId },
  );
}
