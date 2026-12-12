/**
 * HTML template generators for manufacturer registration emails (EBATT-041).
 * Pure functions — no side effects, no Resend API calls.
 * Send functions are in registration-emails.ts.
 */

function escapeHTML(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const HEADER = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">`;
const BODY_OPEN = `<body style="margin:0;padding:0;background-color:#0f172a;font-family:Arial,Helvetica,sans-serif;">`;
const TABLE_OPEN = `<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#0f172a;padding:32px 16px;"><tr><td align="center"><table width="600" cellpadding="0" cellspacing="0" style="background-color:#1e293b;border-radius:8px;overflow:hidden;">`;
const TABLE_CLOSE = `</table></td></tr></table>`;
const FOOTER = `<tr><td style="padding:24px 32px;border-top:1px solid #334155;"><p style="margin:0;color:#64748b;font-size:12px;">`;
const BRAND_FOOTER = `<p style="margin:12px 0 0;color:#475569;font-size:11px;">eBatt.ai — Battery Procurement Platform</p></td></tr>`;

function brandHeader(subtitle: string, bgColor = "#1e40af"): string {
  return `<tr><td style="background-color:${bgColor};padding:24px 32px;"><h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;">eBatt.ai</h1><p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">${escapeHTML(subtitle)}</p></td></tr>`;
}

function infoBox(title: string, text: string, borderColor = "#f59e0b"): string {
  return `<tr><td style="padding:16px 32px;"><table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid ${borderColor};"><tr><td><p style="margin:0;color:${borderColor};font-size:14px;font-weight:600;">${escapeHTML(title)}</p><p style="margin:4px 0 0;color:#e2e8f0;font-size:14px;">${text}</p></td></tr></table></td></tr>`;
}

function ctaButton(href: string, label: string, bgColor = "#2563eb"): string {
  return `<tr><td style="padding:24px 32px;" align="center"><a href="${escapeHTML(href)}" style="display:inline-block;background-color:${bgColor};color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">${escapeHTML(label)}</a></td></tr>`;
}

/** Registration verification email HTML. */
export function generateRegistrationVerificationHTML(
  verifyUrl: string,
  companyName: string,
): string {
  return `<!DOCTYPE html><html><head>${HEADER}</head>${BODY_OPEN}
  ${TABLE_OPEN}
    ${brandHeader("Manufacturer Registration")}
    <tr><td style="padding:32px 32px 16px;"><h2 style="margin:0;color:#4ade80;font-size:20px;">Verify Your Email</h2><p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Thank you for registering <strong style="color:#e2e8f0;">${escapeHTML(companyName)}</strong> on eBatt.ai. Please verify your email to complete your registration.</p></td></tr>
    ${infoBox("Important", "This verification link expires in 1 hour")}
    ${ctaButton(verifyUrl, "Verify Email Address")}
    <tr><td style="padding:16px 32px 24px;"><p style="margin:0;color:#94a3b8;font-size:14px;">After verification, our team will review your registration and you will receive a confirmation email once approved.</p></td></tr>
    ${FOOTER}If you didn't register on eBatt.ai, you can safely ignore this email.</p>${BRAND_FOOTER}
  ${TABLE_CLOSE}
</body></html>`;
}

/** Admin notification email HTML for new registration. */
export function generateAdminRegistrationNotificationHTML(
  companyName: string,
  email: string,
  chemistries: string[],
): string {
  const chemList = chemistries.length > 0 ? chemistries.join(", ") : "None specified";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head>${BODY_OPEN}
  ${TABLE_OPEN}
    ${brandHeader("New Manufacturer Registration", "#7c3aed")}
    <tr><td style="padding:32px;">
      <p style="margin:0 0 16px;color:#e2e8f0;font-size:15px;">A new manufacturer has registered on the platform:</p>
      <table cellpadding="8" cellspacing="0" style="width:100%;border-collapse:collapse;">
        <tr><td style="color:#94a3b8;font-size:14px;border-bottom:1px solid #334155;">Company</td><td style="color:#e2e8f0;font-size:14px;border-bottom:1px solid #334155;font-weight:600;">${escapeHTML(companyName)}</td></tr>
        <tr><td style="color:#94a3b8;font-size:14px;border-bottom:1px solid #334155;">Email</td><td style="color:#e2e8f0;font-size:14px;border-bottom:1px solid #334155;">${escapeHTML(email)}</td></tr>
        <tr><td style="color:#94a3b8;font-size:14px;">Chemistries</td><td style="color:#e2e8f0;font-size:14px;">${escapeHTML(chemList)}</td></tr>
      </table>
      <p style="margin:24px 0 0;color:#94a3b8;font-size:14px;">Review this registration at <a href="https://ebatt.ai/admin-13" style="color:#60a5fa;">ebatt.ai/admin-13</a> (Manufacturer Management tab).</p>
    </td></tr>
  ${TABLE_CLOSE}
</body></html>`;
}

/** Approval email HTML with magic link. */
export function generateRegistrationApprovalHTML(
  companyName: string,
  magicLinkUrl: string,
): string {
  return `<!DOCTYPE html><html><head>${HEADER}</head>${BODY_OPEN}
  ${TABLE_OPEN}
    ${brandHeader("Manufacturer Portal")}
    <tr><td style="padding:32px 32px 16px;"><h2 style="margin:0;color:#4ade80;font-size:20px;">Registration Approved!</h2><p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Great news! <strong style="color:#e2e8f0;">${escapeHTML(companyName)}</strong> has been approved to join the eBatt.ai marketplace. Click the button below to access your Manufacturer Portal.</p></td></tr>
    ${ctaButton(magicLinkUrl, "Access Manufacturer Portal", "#16a34a")}
    <tr><td style="padding:16px 32px 24px;"><p style="margin:0;color:#94a3b8;font-size:14px;">From your portal you can view and respond to RFQs, manage your company profile, and connect with battery buyers.</p></td></tr>
    ${FOOTER}This login link expires in 15 minutes. You can request a new one at any time from the login page.</p>${BRAND_FOOTER}
  ${TABLE_CLOSE}
</body></html>`;
}

/** Rejection email HTML. */
export function generateRegistrationRejectionHTML(
  companyName: string,
  reason?: string,
): string {
  const reasonBlock = reason
    ? infoBox("Reason", escapeHTML(reason), "#ef4444")
    : "";

  return `<!DOCTYPE html><html><head>${HEADER}</head>${BODY_OPEN}
  ${TABLE_OPEN}
    ${brandHeader("Manufacturer Registration")}
    <tr><td style="padding:32px 32px 16px;"><p style="margin:0;color:#94a3b8;font-size:15px;">Thank you for your interest in joining the eBatt.ai marketplace. Unfortunately, the registration for <strong style="color:#e2e8f0;">${escapeHTML(companyName)}</strong> was not approved at this time.</p></td></tr>
    ${reasonBlock}
    ${FOOTER}<span style="color:#94a3b8;">If you have questions, please contact us at <a href="mailto:hello@ebatt.ai" style="color:#60a5fa;">hello@ebatt.ai</a>.</span></p>${BRAND_FOOTER}
  ${TABLE_CLOSE}
</body></html>`;
}
