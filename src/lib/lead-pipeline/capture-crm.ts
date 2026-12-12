/**
 * captureLeadAsync's Frappe CRM write (EBATT-FRAPPE-CRM). Upserts a CRM Lead by email, then adds one
 * timeline comment with the fields CRM Lead has no column for (SPEC D3). A failed comment is
 * logged and does NOT fail the capture: the lead exists (SPEC D4).
 */
import { ERPNextError } from "../erpnext/client";
import { createFrappeCrmLeadClient, crmDatetime, splitFullName } from "../frappe-crm/crm-lead-client";
import { PLATFORM_CONFIG } from "./platformConfig";
import type { LeadCaptureInput } from "./schemas";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** The comment body. Every visitor-supplied value is escaped; Frappe renders comments as HTML. */
export function websiteLeadNote(data: LeadCaptureInput, tool: string, now: string): string {
  const lines = [
    `<p><strong>Website lead</strong> (${PLATFORM_CONFIG.sourceSite})</p>`,
    `<p>Form: ${escapeHtml(data.sourceType ?? "calculator_export")}</p>`,
    `<p>Tool: ${escapeHtml(tool)}</p>`,
    `<p>Lead stage: ${escapeHtml(data.leadStage ?? "New")}</p>`,
    `<p>Marketing consent: ${data.consent ? `yes (${now} ${PLATFORM_CONFIG.frappeCrm.siteTimeZone})` : "no"}</p>`,
  ];
  if (data.company) lines.push(`<p>Company: ${escapeHtml(data.company)}</p>`);
  if (data.projectName) lines.push(`<p>Project: ${escapeHtml(data.projectName)}</p>`);
  return lines.join("");
}

/** Upsert the CRM Lead for `data.email`, then attach the website-lead comment. Throws on upsert failure. */
export async function writeLeadToFrappeCrm(
  data: LeadCaptureInput,
): Promise<{ leadName: string; isNew: boolean }> {
  const client = createFrappeCrmLeadClient();
  const tool =
    PLATFORM_CONFIG.erpnextToolMap[data.calculatorType] ?? data.calculatorType;
  const now = crmDatetime();
  const { lead, isNew } = await client.upsertLead(
    data.email,
    {
      ...splitFullName(data.fullName),
      email: data.email,
      organization: data.company,
      source: "Website",
      status: "New",
      business_unit: PLATFORM_CONFIG.frappeCrm.businessUnit,
      last_engagement_at: now,
    },
    { last_engagement_at: now },
  );
  try {
    await client.addComment(lead.name, websiteLeadNote(data, tool, now), PLATFORM_CONFIG.frappeCrm.commentAuthor);
  } catch (error) {
    // Status and code only: Frappe's message can echo submitted fields.
    console.error(JSON.stringify({
      event: "lead_capture_crm_note_failed",
      status: error instanceof ERPNextError ? error.statusCode ?? null : null,
      code: error instanceof ERPNextError ? error.code : error instanceof Error ? error.name : typeof error,
    }));
  }
  return { leadName: lead.name, isNew };
}
