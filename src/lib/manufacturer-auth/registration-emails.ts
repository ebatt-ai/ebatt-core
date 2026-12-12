/**
 * Send functions for manufacturer registration emails (EBATT-041 Sprint 1).
 * HTML templates in registration-email-html.ts.
 * Each function wraps a Resend API call — fire-and-forget friendly.
 */
import {
  generateRegistrationVerificationHTML,
  generateAdminRegistrationNotificationHTML,
  generateRegistrationApprovalHTML,
  generateRegistrationRejectionHTML,
} from "./registration-email-html";

// Re-export HTML generators for test access
export {
  generateRegistrationVerificationHTML,
  generateAdminRegistrationNotificationHTML,
  generateRegistrationApprovalHTML,
  generateRegistrationRejectionHTML,
};

interface EmailResult {
  success: boolean;
  error?: string;
}

async function sendEmail(
  to: string[],
  subject: string,
  html: string,
  apiKey: string,
): Promise<EmailResult> {
  if (!apiKey) {
    return { success: false, error: "RESEND_API_KEY not configured" };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "eBatt.ai <noreply@ebatt.ai>",
      to,
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "unknown");
    return { success: false, error: `Resend ${response.status}: ${text}` };
  }

  return { success: true };
}

/** Send registration verification email. */
export async function sendRegistrationVerificationEmail(
  email: string,
  token: string,
  companyName: string,
  apiKey: string,
): Promise<EmailResult> {
  const verifyUrl = `https://ebatt.ai/api/v1/manufacturer/auth/verify-registration?token=${token}`;
  return sendEmail(
    [email],
    "Verify your eBatt.ai manufacturer registration",
    generateRegistrationVerificationHTML(verifyUrl, companyName),
    apiKey,
  );
}

/** Send admin notification of new registration. Fire-and-forget. */
export async function sendAdminRegistrationNotification(
  companyName: string,
  email: string,
  chemistries: string[],
  apiKey: string,
): Promise<EmailResult> {
  return sendEmail(
    ["hello@ebatt.ai"],
    `New manufacturer registration: ${companyName}`,
    generateAdminRegistrationNotificationHTML(companyName, email, chemistries),
    apiKey,
  );
}

/** Send approval email with magic link. */
export async function sendRegistrationApprovalEmail(
  email: string,
  token: string,
  companyName: string,
  apiKey: string,
): Promise<EmailResult> {
  const magicLinkUrl = `https://ebatt.ai/api/v1/manufacturer/auth/verify?token=${token}`;
  return sendEmail(
    [email],
    "Your eBatt.ai manufacturer registration has been approved!",
    generateRegistrationApprovalHTML(companyName, magicLinkUrl),
    apiKey,
  );
}

/** Send rejection email. */
export async function sendRegistrationRejectionEmail(
  email: string,
  companyName: string,
  apiKey: string,
  reason?: string,
): Promise<EmailResult> {
  return sendEmail(
    [email],
    "eBatt.ai manufacturer registration update",
    generateRegistrationRejectionHTML(companyName, reason),
    apiKey,
  );
}
