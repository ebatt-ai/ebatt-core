/**
 * Authentication Email Templates — Professional HTML emails for eBatt.ai
 *
 * Extends the existing receipt template design system to authentication emails.
 * Provides professional verification and login emails with no copy/paste fallbacks.
 *
 * Templates:
 *   - generateVerificationHTML() — Account verification email
 *   - generateLoginHTML() — Magic link login email
 */

// ── Types ────────────────────────────────────────────────────────────

export interface VerificationEmailData {
  firstName: string;
  verifyUrl: string;
  creditsAvailable: number; // business emails get 3, personal get 0
}

export interface LoginEmailData {
  firstName: string;
  loginUrl: string;
}

// ── Verification Email Template ──────────────────────────────────────

export function generateVerificationHTML(
  data: VerificationEmailData,
  contactUrl: string = "https://ebatt.ai/contact",
): string {
  const creditMessage =
    data.creditsAvailable > 0
      ? `Your account includes ${data.creditsAvailable} free Submission PDF credits`
      : "Sign up complete! Submission PDFs are available for purchase";

  const buttonText =
    data.creditsAvailable > 0
      ? "Activate Account & Access Credits"
      : "Activate Your Account";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#0f172a;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color:#1e293b;border-radius:8px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td style="background-color:#1e40af;padding:24px 32px;">
              <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;">eBatt.ai</h1>
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Battery Engineering Platform</p>
            </td>
          </tr>

          <!-- Welcome Section -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">Welcome to eBatt.ai, ${escapeHTML(data.firstName)}!</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Please verify your email address to activate your account and access your battery engineering tools.</p>
            </td>
          </tr>

          <!-- Credit Information -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid #2563eb;">
                <tr>
                  <td>
                    <p style="margin:0;color:#60a5fa;font-size:14px;font-weight:600;">Account Benefits</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:14px;">${creditMessage}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Activation Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${escapeHTML(data.verifyUrl)}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                ${buttonText}
              </a>
              <p style="margin:12px 0 0;color:#64748b;font-size:13px;">You'll be taken directly to your download page</p>
            </td>
          </tr>

          <!-- Next Steps -->
          <tr>
            <td style="padding:16px 32px;">
              <h3 style="margin:0;color:#e2e8f0;font-size:16px;">What's Next?</h3>
              <ul style="margin:8px 0 0;padding-left:20px;color:#94a3b8;font-size:14px;">
                <li style="margin:0 0 4px;">Access IEEE 485 Battery Sizing Calculator</li>
                <li style="margin:0 0 4px;">Use Hydrogen Venting Analysis Tool</li>
                <li style="margin:0 0 4px;">Generate professional PDF reports</li>
                ${data.creditsAvailable > 0 ? '<li style="margin:0;">Download submission-ready PDFs with your credits</li>' : '<li style="margin:0;">Purchase professional PDF reports when needed</li>'}
              </ul>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                If you have questions, visit <a href="${escapeHTML(contactUrl)}" style="color:#60a5fa;text-decoration:none;">${escapeHTML(contactUrl.replace('https://', ''))}</a> or reply to this email.
              </p>
              <p style="margin:12px 0 0;color:#475569;font-size:11px;">
                eBatt.ai — Professional Battery Engineering Tools
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── Login Email Template ─────────────────────────────────────────────

export function generateLoginHTML(
  data: LoginEmailData,
  contactUrl: string = "https://ebatt.ai/contact",
): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#0f172a;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color:#1e293b;border-radius:8px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td style="background-color:#1e40af;padding:24px 32px;">
              <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;">eBatt.ai</h1>
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Battery Engineering Platform</p>
            </td>
          </tr>

          <!-- Welcome Back Section -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">Welcome back, ${escapeHTML(data.firstName)}!</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Click the button below to securely log in to your eBatt.ai account.</p>
            </td>
          </tr>

          <!-- Security Notice -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid #f59e0b;">
                <tr>
                  <td>
                    <p style="margin:0;color:#f59e0b;font-size:14px;font-weight:600;">Secure Login</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:14px;">This login link expires in 1 hour for your security</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Login Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${escapeHTML(data.loginUrl)}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                Continue to Your Downloads
              </a>
              <p style="margin:12px 0 0;color:#64748b;font-size:13px;">Access your saved calculations and credits</p>
            </td>
          </tr>

          <!-- Account Access -->
          <tr>
            <td style="padding:16px 32px;">
              <h3 style="margin:0;color:#e2e8f0;font-size:16px;">Your Account Includes:</h3>
              <ul style="margin:8px 0 0;padding-left:20px;color:#94a3b8;font-size:14px;">
                <li style="margin:0 0 4px;">Access to all battery sizing calculators</li>
                <li style="margin:0 0 4px;">Saved calculation history</li>
                <li style="margin:0 0 4px;">PDF credit balance and usage tracking</li>
                <li style="margin:0;">Professional report generation</li>
              </ul>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                If you didn't request this login, you can safely ignore this email.<br>
                Need help? Visit <a href="${escapeHTML(contactUrl)}" style="color:#60a5fa;text-decoration:none;">${escapeHTML(contactUrl.replace('https://', ''))}</a>.
              </p>
              <p style="margin:12px 0 0;color:#475569;font-size:11px;">
                eBatt.ai — Professional Battery Engineering Tools
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── Text Templates ───────────────────────────────────────────────────

export function generateVerificationText(
  data: VerificationEmailData,
  contactUrl: string = "https://ebatt.ai/contact",
): string {
  const creditMessage =
    data.creditsAvailable > 0
      ? `Your account includes ${data.creditsAvailable} free Submission PDF credits.`
      : "Submission PDFs are available for purchase.";

  return `eBatt.ai — Account Verification

Welcome to eBatt.ai, ${data.firstName}!

Please verify your email address to activate your account and access your battery engineering tools.

ACCOUNT BENEFITS
─────────────────
${creditMessage}

ACTIVATE YOUR ACCOUNT
─────────────────
${data.verifyUrl}

WHAT'S NEXT?
─────────────────
• Access IEEE 485 Battery Sizing Calculator
• Use Hydrogen Venting Analysis Tool
• Generate professional PDF reports
${data.creditsAvailable > 0 ? "• Download submission-ready PDFs with your credits" : "• Purchase professional PDF reports when needed"}

─────────────────
Need help? Visit ${contactUrl}

eBatt.ai — Professional Battery Engineering Tools`;
}

export function generateLoginText(
  data: LoginEmailData,
  contactUrl: string = "https://ebatt.ai/contact",
): string {
  return `eBatt.ai — Secure Login

Welcome back, ${data.firstName}!

Click the link below to securely log in to your eBatt.ai account:

LOGIN TO YOUR ACCOUNT
─────────────────
${data.loginUrl}

SECURITY NOTICE
─────────────────
This login link expires in 1 hour for your security.

YOUR ACCOUNT INCLUDES
─────────────────
• Access to all battery sizing calculators
• Saved calculation history
• PDF credit balance and usage tracking
• Professional report generation

─────────────────
If you didn't request this login, you can safely ignore this email.
Need help? Visit ${contactUrl}

eBatt.ai — Professional Battery Engineering Tools`;
}

// ── Helpers ──────────────────────────────────────────────────────────

function escapeHTML(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
