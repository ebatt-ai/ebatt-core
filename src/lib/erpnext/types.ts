/**
 * ERPNext API Types
 *
 * TypeScript definitions for ERPNext/Frappe doctypes used in the
 * eBatt.ai Lead Capture integration.
 */

// ============================================================================
// API Configuration
// ============================================================================

export interface ERPNextConfig {
  /** Base URL of ERPNext instance (e.g., https://erp.ethospower.org) */
  baseUrl: string;
  /** API key from User Settings -> API Access */
  apiKey: string;
  /** API secret from User Settings -> API Access */
  apiSecret: string;
  /** Request timeout in milliseconds (default: 30000) */
  timeout?: number;
}

// ============================================================================
// API Response Types
// ============================================================================

export interface ERPNextResponse<T> {
  data: T;
}

export interface ERPNextListResponse<T> {
  data: T[];
}

export interface ERPNextError {
  exc_type: string;
  exc: string;
  _server_messages?: string;
}

// ============================================================================
// Lead Custom Fields (CRM pipeline integration)
// ============================================================================

/** Custom fields added for lead capture pipeline (shared with ethospower) */
export interface LeadCustomFields {
  source_site?: "ethospower.ai" | "ebatt.ai";
  source_type?:
    | "contact_form"
    | "calculator_export"
    | "proposal_export"
    | "chat_export"
    | "solution_designer";
  tool_used?: "IEEE485" | "H2Vent" | "HybridCalc" | "ProposalBuilder" | "ChatExport" | "Other";
  problem_summary?: string;
  problem_details?: string;
  tool_payload_json?: string;
  proposal_generated?: 0 | 1;
  proposal_summary?: string;
  consent_marketing?: 0 | 1;
  consent_timestamp?: string;
  lead_score?: number;
  lead_stage?: "New" | "Nurture" | "MQL" | "SQL" | "Cold";
  last_engagement_at?: string;
  nurture_step?: number;
  /** Listmonk integration fields */
  listmonk_subscriber_id?: string;
  listmonk_last_synced?: string;
  email_status?: "ok" | "bounced" | "unsubscribed" | "complaint";
  email_hard_bounced?: 0 | 1;
  email_unsubscribed?: 0 | 1;
}

// ============================================================================
// Lead Doctype (CRM)
// ============================================================================

export interface Lead extends LeadCustomFields {
  name: string;
  lead_name: string;
  email_id?: string;
  phone?: string;
  mobile_no?: string;
  company_name?: string;
  source?: LeadSource;
  status?: LeadStatus;
  notes?: string;
  creation?: string;
  modified?: string;
  owner?: string;
}

/** Child table entry for Lead notes */
export interface LeadNote {
  note: string;
  added_by?: string;
  added_on?: string;
}

export interface LeadCreateData extends LeadCustomFields {
  lead_name: string;
  email_id?: string;
  phone?: string;
  mobile_no?: string;
  company_name?: string;
  /** Lead source (e.g., Website, Referral) */
  source?: LeadSource;
  /** UTM Source - links to UTM Source doctype (ERPNext v16+) */
  utm_source?: string;
  /** Lead Type: Client, Channel Partner, Consultant */
  type?: "Client" | "Channel Partner" | "Consultant";
  /** Request Type: Product Enquiry, Request for Information, Suggestions, Other */
  request_type?:
    | "Product Enquiry"
    | "Request for Information"
    | "Suggestions"
    | "Other";
  /** Notes as child table entries (ERPNext v16+) */
  notes?: LeadNote[];
}

export type LeadUpdateData = Partial<LeadCreateData>;

export type LeadSource =
  | "Website"
  | "Advertisement"
  | "Cold Calling"
  | "Existing Customer"
  | "Referral"
  | "Campaign"
  | "Mass Mailing";

export type LeadStatus =
  | "Lead"
  | "Open"
  | "Replied"
  | "Opportunity"
  | "Quotation"
  | "Lost Quotation"
  | "Interested"
  | "Converted"
  | "Do Not Contact";

// ============================================================================
// Error Codes
// ============================================================================

export enum ERPNextErrorCode {
  UNAUTHORIZED = "ERPNEXT_UNAUTHORIZED",
  FORBIDDEN = "ERPNEXT_FORBIDDEN",
  NOT_FOUND = "ERPNEXT_NOT_FOUND",
  VALIDATION_ERROR = "ERPNEXT_VALIDATION_ERROR",
  RATE_LIMITED = "ERPNEXT_RATE_LIMITED",
  UNAVAILABLE = "ERPNEXT_UNAVAILABLE",
  UNKNOWN = "ERPNEXT_UNKNOWN",
}
