/**
 * POST /api/v1/testimonials — submit one testimonial (PRD T2). The switch and the home tenant are
 * checked before authenticateRequest (C15); the route then enforces eligibility, one live row, the
 * 30-day limit, the claims check and the three byline formats, inserts the row and opens the
 * private notice that carries no words, name or email (C7).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { loadRedactionTerms } from "@/lib/public-issues/terms";
import { scheduleBackground } from "@/lib/schedule-background";
import { checkClaims } from "@/lib/testimonials/claims";
import { provenFeatures } from "@/lib/testimonials/features";
import { openTestimonialNotice } from "@/lib/testimonials/github-notice";
import {
  attachNoticeNumber, authorPrefill, contentSha256, insertTestimonial, liveTestimonial,
  readCalculatorUse, sendsInWindow, type AuthorPrefill,
} from "@/lib/testimonials/store";
import {
  isTestimonialsEnabled, isTestimonialsHomeTenant, type TestimonialEnv,
} from "@/lib/testimonials/switch";
import { TESTIMONIAL_FEATURE_IDS, TESTIMONIAL_NAME_STYLES } from "@/lib/testimonials/types";

export const dynamic = "force-dynamic";

const STANDARD = "EBATT-966";
const NOT_FOUND = "Not found";
const NOT_ELIGIBLE =
  "Testimonials come from people who have used the calculators. Run one while signed in, then come back.";
const ONE_AT_A_TIME = "You have one testimonial at a time. Withdraw it to write another.";
const LIMIT = "You've sent three in the last 30 days. Please try again later.";
const CLAIMS_REFUSAL =
  "We can't publish claims about compliance, safety, savings or other companies, because eBatt.ai would have to prove them. Please reword the highlighted part, or send it as a Suggestion instead.";
const NAME_REQUIRED = "A first and last name are required for this byline style";

const SubmitSchema = z.object({
  body: z.string().trim().min(20).max(600),
  nameStyle: z.enum(TESTIMONIAL_NAME_STYLES),
  role: z.string().trim().max(60).optional(),
  country: z.string().trim().max(40).optional(),
  company: z.string().trim().max(80).optional(),
  companyPermission: z.boolean().optional().default(false),
  featuresTicked: z.array(z.enum(TESTIMONIAL_FEATURE_IDS)).max(9).optional().default([]),
  consent: z.literal(true),
}).superRefine((value, ctx) => {
  if (value.nameStyle === "role_country") {
    if (!value.role) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["role"], message: "role is required" });
    if (!value.country) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["country"], message: "country is required" });
  }
  if (value.nameStyle === "company") {
    if (value.companyPermission !== true) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["companyPermission"], message: "company permission is required" });
    }
    if (!value.company) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["company"], message: "company is required" });
  }
});

type SubmitBody = z.infer<typeof SubmitSchema>;

/** The three byline formats (PRD "Source texts" / OD-58.5); null when the account has no name. */
function buildByline(data: SubmitBody, prefill: AuthorPrefill): string | null {
  if (data.nameStyle === "role_country") return `${data.role ?? ""}, ${data.country ?? ""}`;
  const { firstName, lastInitial } = prefill;
  if (firstName === null || lastInitial === null) return null;
  return data.nameStyle === "company"
    ? `${firstName} ${lastInitial}., ${data.company ?? ""}`
    : `${firstName} ${lastInitial}.`;
}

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
  const userId = auth.context.userId;
  const tenantId = auth.context.tenantId;
  const use = await readCalculatorUse(env.DB, userId);
  if (!use.eligible) {
    return apiError("authorization_error", NOT_ELIGIBLE, { status: 403, requestId });
  }
  if (await liveTestimonial(env.DB, userId, tenantId)) {
    return apiError("validation_error", ONE_AT_A_TIME, { status: 409, requestId });
  }
  if ((await sendsInWindow(env.DB, userId, tenantId)) >= 3) {
    return apiError("rate_limit_exceeded", LIMIT, { status: 429, requestId });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return apiError("validation_error", "Invalid JSON payload", { requestId });
  }
  const parsed = SubmitSchema.safeParse(payload);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return apiError("validation_error", issues.join("; "), {
      requestId, details: { issues: parsed.error.issues },
    });
  }
  const data = parsed.data;
  const byline = buildByline(data, await authorPrefill(env.DB, userId));
  if (byline === null) {
    return apiError("validation_error", NAME_REQUIRED, { requestId });
  }
  const proven = provenFeatures(data.featuresTicked, use.kinds);
  const terms = await loadRedactionTerms(env.DB).catch(() => null);
  if (terms === null) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  const exemptNames = [auth.context.actor?.org?.name ?? ""];
  if (data.nameStyle === "company") exemptNames.push(data.company ?? "");
  const matches = checkClaims({
    words: data.body,
    names: terms.redact,
    exemptNames,
    homeTenantName: auth.tenant.displayName,
  });
  if (matches.length > 0) {
    return apiError("validation_error", CLAIMS_REFUSAL, {
      status: 422, requestId, details: { matches },
    });
  }

  const id = crypto.randomUUID();
  await insertTestimonial(env.DB, {
    id, tenantId, userId, body: data.body, byline, nameStyle: data.nameStyle,
    companyPermission: data.nameStyle === "company" && data.companyPermission,
    featuresTicked: data.featuresTicked, featuresProven: proven,
    contentSha256: await contentSha256(data.body, byline, proven),
  });
  scheduleBackground((async () => {
    const notice = await openTestimonialNotice(id);
    if (!notice.success) {
      console.warn(JSON.stringify({ event: "testimonial_notice_failed", reason: notice.reason }));
      return;
    }
    try {
      await attachNoticeNumber(env.DB, id, userId, notice.issueNumber);
    } catch {
      console.warn(JSON.stringify({ event: "testimonial_notice_number_failed" }));
    }
  })(), "testimonial_notice_schedule_failed");
  return apiSuccess({ id, status: "submitted" }, { standard: STANDARD, requestId, status: 201 });
}
