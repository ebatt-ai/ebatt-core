/**
 * The invitation email (EBATT-669 Sprint 4; spec §4.3 and amendment A8).
 *
 * One Resend send per invitation. The route's `emailSent` is exactly this function's boolean, so
 * it never claims a delivery that did not happen: no key answers `false` with no fetch, and a
 * non-2xx response or a network error is `false` too (`sendResendEmail` never throws).
 */
import { sendResendEmail } from "@/lib/comms/resend";
import type { TenantConfig } from "@/lib/api/tenant";

/** The platform name used when the site is named after the organisation itself (A8). */
const PLATFORM_NAME = "eBatt";

/** The PRD L3 canonical policy URL. Fixed, not derived from the tenant host. */
const PRIVACY_URL = "https://ebatt.ai/privacy";

export interface InvitationEmailParams {
  apiKey: string | undefined;
  tenant: TenantConfig;
  orgName: string;
  email: string;
  expiresAt: string;
}

/** The five entities that may reach the HTML part. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A8: name the site by its display name, except when that repeats the org name — the branded
 * tenant on its own site — which reads "join the brand on eBatt".
 */
function siteName(tenant: TenantConfig, orgName: string): string {
  return tenant.displayName.trim().toLowerCase() === orgName.trim().toLowerCase()
    ? PLATFORM_NAME
    : tenant.displayName;
}

export async function sendInvitationEmail(params: InvitationEmailParams): Promise<boolean> {
  if (!params.apiKey) return false;

  const site = siteName(params.tenant, params.orgName);
  const loginUrl = `https://${params.tenant.domain}/auth/login`;
  const expiryDate = params.expiresAt.slice(0, 10);
  const subject = `You're invited to join ${params.orgName} on ${site}`;
  const privacyLine =
    `${params.orgName} gave us your email address to send you this. ` +
    `How we handle it: ${PRIVACY_URL}`;
  const text = `You have been invited to join ${params.orgName} on ${site}. ` +
    `Sign in, or create an account, with this email address at ${loginUrl}. ` +
    `You join ${params.orgName} when you sign in. The invitation expires on ${expiryDate}. ` +
    privacyLine;
  const html = `<p>You have been invited to join ${escapeHtml(params.orgName)} on ${escapeHtml(site)}.</p>` +
    `<p>Sign in, or create an account, with this email address at ` +
    `<a href="${escapeHtml(loginUrl)}">${escapeHtml(loginUrl)}</a>.</p>` +
    `<p>You join ${escapeHtml(params.orgName)} when you sign in. ` +
    `The invitation expires on ${expiryDate}.</p>` +
    `<p>${escapeHtml(privacyLine)}</p>`;

  return sendResendEmail({
    apiKey: params.apiKey,
    from: params.tenant.fromEmail,
    to: params.email,
    subject,
    text,
    html,
  });
}
