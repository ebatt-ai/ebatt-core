/**
 * POST /api/v1/commercial-licence/enquiries — the /commercial-licence enquiry form (EBATT-579).
 *
 * Anonymous. Upserts a Lead in the CRM selected by `LEAD_CRM_TARGET` (EBATT-FRAPPE-CRM: ERPNext
 * `Lead` by default, Frappe CRM `CRM Lead` on `frappe-crm`) by email, so a repeat enquiry does not
 * duplicate the Lead, then files the visitor's paragraph as a Comment on it. The paragraph is
 * the enquiry, so it does not ride on Lead.notes: that child table exists only on ERPNext v16+
 * (types.ts) and an update would replace it. Either write failing fails the request (502): a
 * visible failure beats a Lead that silently lost its paragraph. No credentials for the selected
 * CRM → 503 before any network call.
 *
 * Rate limit: 3 admitted requests per IP per rolling hour, checked before parsing, recorded only
 * after validation (the vendor-leads shape). In-memory per isolate — rolling-window.ts caveat R1.
 * JSON content type only, so a cross-site text/plain form cannot post a body that parses.
 * Errors never echo submitted data: fixed messages, no zod issue details, no values in logs.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
import { ERPNextError } from "@/lib/erpnext/client";
import { createERPNextLeadClient, type ERPNextLeadClient } from "@/lib/erpnext/lead-client";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import {
  createFrappeCrmLeadClient,
  crmDatetime,
  splitFullName,
  type FrappeCrmLeadClient,
} from "@/lib/frappe-crm/crm-lead-client";
import { resolveLeadCrmTarget } from "@/lib/lead-pipeline/crm-target";

export const dynamic = "force-dynamic";

const RATE_SCOPE = "licence_enquiry_ip";
const RATE_MAX = 3;
const RATE_WINDOW_MS = 60 * 60_000;

const enquirySchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    company: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(254),
    message: z.string().trim().min(1).max(5000),
  })
  .strict();

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** Frappe renders timeline comments as HTML, so visitor text is escaped before it is sent. */
function enquiryComment(company: string, message: string): string {
  return [
    "<p><strong>Commercial licence enquiry</strong> (ebatt.ai/commercial-licence)</p>",
    `<p>Company: ${escapeHtml(company)}</p>`,
    `<p>${escapeHtml(message).replace(/\r?\n/g, "<br>")}</p>`,
  ].join("");
}

/** ERPNext/MySQL datetime, as capture.ts writes last_engagement_at. */
const erpnextNow = (): string => new Date().toISOString().replace("T", " ").slice(0, 19);

/** ERPNext path (EBATT-579): Lead upsert by email, then the paragraph as an Info Comment. */
async function fileWithErpnext(
  client: ERPNextLeadClient,
  name: string,
  company: string,
  email: string,
  message: string,
): Promise<void> {
  const { lead } = await client.upsertLead(
    email,
    {
      lead_name: name,
      email_id: email,
      company_name: company,
      source: "Website",
      source_site: PLATFORM_CONFIG.sourceSite,
      source_type: "contact_form",
      tool_used: "Other",
      lead_stage: "New",
    },
    { source_site: PLATFORM_CONFIG.sourceSite, last_engagement_at: erpnextNow() },
  );
  await client.addComment("Lead", lead.name, enquiryComment(company, message));
}

/**
 * CRM path (EBATT-FRAPPE-CRM): same contract as ERPNext. The client is built by the caller inside
 * the 503 selection, so a missing credential is a 503 and only a failing write is a 502.
 */
async function fileWithFrappeCrm(
  client: FrappeCrmLeadClient,
  name: string,
  company: string,
  email: string,
  message: string,
): Promise<void> {
  const now = crmDatetime();
  const { lead } = await client.upsertLead(
    email,
    {
      ...splitFullName(name), email, organization: company, source: "Website", status: "New",
      business_unit: PLATFORM_CONFIG.frappeCrm.businessUnit, last_engagement_at: now,
    },
    { last_engagement_at: now },
  );
  await client.addComment(lead.name, enquiryComment(company, message), PLATFORM_CONFIG.frappeCrm.commentAuthor);
}

/**
 * Builds the client for the CRM `LEAD_CRM_TARGET` selects and returns the write to run, or null
 * when that client cannot be constructed (credentials absent) — the caller's 503, before any call.
 */
function selectFiler(name: string, company: string, email: string, message: string): (() => Promise<void>) | null {
  try {
    if (resolveLeadCrmTarget() === "frappe-crm") {
      const crm = createFrappeCrmLeadClient();
      return () => fileWithFrappeCrm(crm, name, company, email, message);
    }
    const erp = createERPNextLeadClient();
    return () => fileWithErpnext(erp, name, company, email, message);
  } catch {
    // Either factory throws before any network call when a credential is missing.
    return null;
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const { allowed, retryAfterSec } = checkRollingWindow(RATE_SCOPE, ip, RATE_MAX, RATE_WINDOW_MS);
  if (!allowed) {
    const res = apiError("rate_limit_exceeded", "Too many requests", { status: 429, requestId });
    res.headers.set("Retry-After", String(retryAfterSec));
    return res;
  }

  // Compare the media-type essence: "text/plain; x=application/json" is CORS-safelisted and
  // must not pass, or a cross-origin no-cors POST would skip the preflight (spec §7).
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return apiError("validation_error", "Unsupported content type", { status: 415, requestId });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return apiError("validation_error", "Invalid JSON body", { status: 400, requestId });
  }
  const parsed = enquirySchema.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "validation_failed", { status: 400, requestId });
  }
  recordHit(RATE_SCOPE, ip);

  const { name, company, email, message } = parsed.data;
  const fileEnquiry = selectFiler(name, company, email, message);
  if (!fileEnquiry) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }

  try {
    await fileEnquiry();
  } catch (error) {
    // Code and HTTP status only: submitted values never reach a log line.
    const detail = error instanceof ERPNextError ? `${error.code} HTTP ${error.statusCode ?? "?"}` : "unexpected";
    console.error(`[EBATT-579] licence enquiry not filed (${requestId}): ${detail}`);
    return apiError("internal_error", "Upstream service error", { status: 502, requestId });
  }

  return apiSuccess({ received: true }, { standard: "EBATT-579", requestId });
}
