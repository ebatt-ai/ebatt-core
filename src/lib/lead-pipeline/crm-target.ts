/**
 * Which CRM receives website lead writes (EBATT-FRAPPE-CRM). "frappe-crm" = crm.ethospower.ai
 * (CRM Lead); anything else, including unset, = ERPNext (Lead). Production sets
 * LEAD_CRM_TARGET in wrangler.jsonc; rollback is that one var.
 */
export type LeadCrmTarget = "erpnext" | "frappe-crm";

export function resolveLeadCrmTarget(value: string | undefined = process.env.LEAD_CRM_TARGET): LeadCrmTarget {
  return value === "frappe-crm" ? "frappe-crm" : "erpnext";
}

/** Human label used in the admin alert copy (no PII). */
export function leadCrmLabel(target: LeadCrmTarget): string {
  return target === "frappe-crm" ? "the CRM (crm.ethospower.ai)" : "ERPNext";
}
