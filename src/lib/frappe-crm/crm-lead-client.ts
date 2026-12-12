/**
 * Frappe CRM lead client (EBATT-FRAPPE-CRM) — writes website leads to crm.ethospower.ai (doctype
 * "CRM Lead"). Reuses ERPNextClient's token auth, timeout and Frappe error mapping: Frappe CRM is
 * a Frappe site, so failures surface as ERPNextError exactly as ERPNext ones do.
 */
import { ERPNextClient } from "../erpnext/client";
import type { ERPNextListResponse, ERPNextResponse } from "../erpnext/types";
import { PLATFORM_CONFIG } from "../lead-pipeline/platformConfig";

export const CRM_LEAD_DOCTYPE = "CRM Lead";
const CRM_LEAD_PATH = "/api/resource/CRM%20Lead";
const ADD_COMMENT_PATH = "/api/method/frappe.desk.form.utils.add_comment";

export interface CrmLead {
  name: string;
  email?: string;
}

export interface CrmLeadCreateData {
  first_name: string;
  last_name?: string;
  email: string;
  organization?: string;
  source: "Website";
  status: "New";
  business_unit: "ebatt" | "ethospower";
  last_engagement_at: string;
}

/** An update never overwrites fields a human may have edited (SPEC D5). */
export type CrmLeadUpdateData = Pick<CrmLeadCreateData, "last_engagement_at">;

export interface CommentAuthor {
  email: string;
  name: string;
}

const CRM_DATETIME_PARTS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
};

/**
 * Frappe datetime (YYYY-MM-DD HH:MM:SS) as wall-clock time in `timeZone`. Frappe stores naive
 * datetimes and reads them in its site zone, so the default is the CRM's (EBATT-BUGFIX-1493).
 * hourCycle h23 keeps midnight at 00 (never 24); Intl resolves DST per instant. The default zone
 * is read at call time, not module load: several suites mock PLATFORM_CONFIG without frappeCrm.
 */
export function crmDatetime(
  now: Date = new Date(),
  timeZone: string = PLATFORM_CONFIG.frappeCrm.siteTimeZone,
): string {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  const formatter = new Intl.DateTimeFormat("en-GB", { ...CRM_DATETIME_PARTS, timeZone });
  for (const { type, value } of formatter.formatToParts(now)) {
    parts[type] = value;
  }
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/** CRM Lead requires first_name. The first word is the first name; the rest, if any, the last. */
export function splitFullName(fullName: string): Pick<CrmLeadCreateData, "first_name" | "last_name"> {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { first_name: words[0] ?? fullName.trim() };
  return { first_name: words[0], last_name: words.slice(1).join(" ") };
}

export class FrappeCrmLeadClient extends ERPNextClient {
  /** The CRM Lead with this exact email, or null. */
  async findLeadByEmail(email: string): Promise<CrmLead | null> {
    const filters = encodeURIComponent(JSON.stringify([["email", "=", email]]));
    const fields = encodeURIComponent(JSON.stringify(["name", "email"]));
    const response = await this.request<ERPNextListResponse<CrmLead>>(
      "GET",
      `${CRM_LEAD_PATH}?filters=${filters}&fields=${fields}&limit_page_length=1`,
    );
    return response.data[0] ?? null;
  }

  /**
   * Creates a CRM Lead. Named createCrmLead, not createLead:
   * ERPNextClient.createLead(LeadCreateData): Promise<Lead> is incompatible (TS2416).
   */
  async createCrmLead(data: CrmLeadCreateData): Promise<CrmLead> {
    const response = await this.request<ERPNextResponse<CrmLead>>("POST", CRM_LEAD_PATH, data);
    return response.data;
  }

  async updateLead(name: string, data: CrmLeadUpdateData): Promise<CrmLead> {
    const response = await this.request<ERPNextResponse<CrmLead>>(
      "PUT",
      `${CRM_LEAD_PATH}/${encodeURIComponent(name)}`,
      data,
    );
    return response.data;
  }

  /** Update the Lead with this email if one exists, else create it. */
  async upsertLead(
    email: string,
    createData: CrmLeadCreateData,
    updateData: CrmLeadUpdateData,
  ): Promise<{ lead: CrmLead; isNew: boolean }> {
    const existing = await this.findLeadByEmail(email);
    if (existing) return { lead: await this.updateLead(existing.name, updateData), isNew: false };
    return { lead: await this.createCrmLead(createData), isNew: true };
  }

  /** Adds a timeline comment to a CRM Lead. `content` is HTML: callers escape visitor text. */
  async addComment(leadName: string, content: string, author: CommentAuthor): Promise<void> {
    await this.request<{ message: unknown }>("POST", ADD_COMMENT_PATH, {
      reference_doctype: CRM_LEAD_DOCTYPE,
      reference_name: leadName,
      content,
      comment_email: author.email,
      comment_by: author.name,
    });
  }
}

/** Throws (before any network call) when CRM_URL, CRM_API_KEY or CRM_API_SECRET is missing. */
export function createFrappeCrmLeadClient(env?: {
  CRM_URL?: string;
  CRM_API_KEY?: string;
  CRM_API_SECRET?: string;
}): FrappeCrmLeadClient {
  const baseUrl = env?.CRM_URL || process.env.CRM_URL;
  const apiKey = env?.CRM_API_KEY || process.env.CRM_API_KEY;
  const apiSecret = env?.CRM_API_SECRET || process.env.CRM_API_SECRET;
  if (!baseUrl) throw new Error("CRM_URL environment variable is required");
  if (!apiKey) throw new Error("CRM_API_KEY environment variable is required");
  if (!apiSecret) throw new Error("CRM_API_SECRET environment variable is required");
  return new FrappeCrmLeadClient({ baseUrl, apiKey, apiSecret });
}
