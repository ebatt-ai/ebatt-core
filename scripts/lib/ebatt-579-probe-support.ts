/**
 * Pure, network-free decisions for the EBATT-579 §8.A probe
 * (`scripts/verify-ebatt-579-commercial-licence-runtime.ts`, EBATT-BUGFIX-3489, #3489).
 *
 * The probe needs three things that a unit test can pin without a preview or a network:
 * whether `cf-connecting-ip` may be sent, which CRM the read-back targets, and the exact
 * Frappe CRM URLs it reads and deletes. Cloudflare's edge answers a client-supplied
 * `cf-connecting-ip` with 403 error code 1000 before the Worker runs, so the header is
 * only for the local preview; production sets `LEAD_CRM_TARGET=frappe-crm`, so RA-579c
 * must read the `CRM Lead`, not the ERPNext `Lead`.
 *
 * No imports beyond the shared target rule; no `fetch`, no `process.exit`, no side effects.
 */
import { resolveLeadCrmTarget, type LeadCrmTarget } from "../../src/lib/lead-pipeline/crm-target";

export type Env = Record<string, string | undefined>;
export type { LeadCrmTarget };

/** The same credentials shape the probe builds for either CRM. */
export interface CrmCredentials {
  url: string;
  auth: string;
}

/** The three hosts the spec treats as a local preview. Node keeps the brackets on `[::1]`. */
const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** True only for a local preview host; false for any other host or an unparseable URL. */
export function isLocalBaseUrl(baseUrl: string): boolean {
  try {
    return LOCAL_HOSTS.includes(new URL(baseUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * POST headers for the enquiry endpoint: content-type always; `cf-connecting-ip` only for a
 * local preview (a per-run rate-limit bucket). Off-preview the header key is absent entirely.
 */
export function enquiryPostHeaders(baseUrl: string, ip: string, contentType: string): Record<string, string> {
  const headers: Record<string, string> = { "content-type": contentType };
  if (isLocalBaseUrl(baseUrl)) headers["cf-connecting-ip"] = ip;
  return headers;
}

/** Same rule as `resolveLeadCrmTarget` (crm-target.ts), read from this environment. */
export function readBackTarget(env: Env = process.env): LeadCrmTarget {
  return resolveLeadCrmTarget(env.LEAD_CRM_TARGET);
}

/** Human label used in the ABSENT notice and the skip reason. */
export function targetLabel(target: LeadCrmTarget): string {
  return target === "frappe-crm" ? "Frappe CRM" : "ERPNext";
}

/** The variables each target needs, mirroring the client factories' `if (!value)` checks. */
export const CREDENTIAL_VARS: Record<LeadCrmTarget, readonly string[]> = {
  erpnext: ["ERPNEXT_URL", "ERPNEXT_API_KEY", "ERPNEXT_API_SECRET"],
  "frappe-crm": ["CRM_URL", "CRM_API_KEY", "CRM_API_SECRET"],
};

/** The target's credential variable names that are empty or unset. */
export function missingCredentialVars(target: LeadCrmTarget, env: Env = process.env): string[] {
  return CREDENTIAL_VARS[target].filter((name) => !env[name]);
}

/** CRM credentials for token auth, or null when any of the three variables is empty. */
export function frappeCrmCredentials(env: Env = process.env): CrmCredentials | null {
  const { CRM_URL: url, CRM_API_KEY: key, CRM_API_SECRET: secret } = env;
  if (!url || !key || !secret) return null;
  return { url: url.replace(/\/+$/, ""), auth: `token ${key}:${secret}` };
}

/** The ABSENT notice printed by RA-579b and the run tail; byte-identical for the ERPNext target. */
export function absentNotice(target: LeadCrmTarget): string {
  const label = targetLabel(target);
  return `RA-579b: ${label} credentials are absent in this preview. The enquiry was validated, rate-limited and refused with a visible 503 at the ${label} client boundary. Delivery to ${label} and survival of the paragraph are NOT proven by this run.`;
}

/** The RA-579c SKIP reason; byte-identical for the ERPNext target. */
export function deliverySkipReason(target: LeadCrmTarget): string {
  return `${targetLabel(target)} credentials absent; delivery not proven`;
}

/** Frappe CRM paths, as `src/lib/frappe-crm/crm-lead-client.ts` uses them. */
export const CRM_LEAD_PATH = "/api/resource/CRM%20Lead";
export const CRM_COMMENT_PATH = "/api/resource/Comment";

const crmQuery = (filters: unknown[], fields: string[]): string =>
  `filters=${encodeURIComponent(JSON.stringify(filters))}&fields=${encodeURIComponent(JSON.stringify(fields))}`;

/** GET the CRM Lead whose `email` is this address, with its organization for the company check. */
export function crmLeadLookupPath(email: string): string {
  return `${CRM_LEAD_PATH}?${crmQuery([["email", "=", email]], ["name", "email", "organization"])}`;
}

/** GET the Comment rows filed on one CRM Lead (the route's timeline comment shape). */
export function crmCommentsPath(leadName: string): string {
  return `${CRM_COMMENT_PATH}?${crmQuery(
    [
      ["reference_doctype", "=", "CRM Lead"],
      ["reference_name", "=", leadName],
      ["comment_type", "=", "Comment"],
    ],
    ["name", "content"],
  )}`;
}

/** DELETE one CRM Lead by name. */
export function crmLeadDeletePath(name: string): string {
  return `${CRM_LEAD_PATH}/${encodeURIComponent(name)}`;
}

/** DELETE one Comment by name. */
export function crmCommentDeletePath(name: string): string {
  return `${CRM_COMMENT_PATH}/${encodeURIComponent(name)}`;
}
