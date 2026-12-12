/**
 * Manufacturer portal email templates.
 * Only magic link login — no signup flow (admin creates accounts in Sprint 11).
 */

export interface ManufacturerLoginEmailData {
  firstName: string | null;
  loginUrl: string;
}

/** Generate HTML magic link email for manufacturer portal login. */
export function generateManufacturerMagicLinkHTML(
  data: ManufacturerLoginEmailData,
): string {
  const greeting = data.firstName
    ? `Hello, ${escapeHTML(data.firstName)}!`
    : "Hello!";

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
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Manufacturer Portal</p>
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">${greeting}</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Click the button below to log in to the eBatt.ai Manufacturer Portal.</p>
            </td>
          </tr>

          <!-- Security Notice -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid #f59e0b;">
                <tr>
                  <td>
                    <p style="margin:0;color:#f59e0b;font-size:14px;font-weight:600;">Secure Login</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:14px;">This login link expires in 15 minutes for your security</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Login Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${escapeHTML(data.loginUrl)}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                Log In to Manufacturer Portal
              </a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                If you didn't request this login, you can safely ignore this email.
              </p>
              <p style="margin:12px 0 0;color:#475569;font-size:11px;">
                eBatt.ai — Battery Procurement Platform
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

/** Generate plain text magic link email for manufacturer portal login. */
export function generateManufacturerMagicLinkText(
  data: ManufacturerLoginEmailData,
): string {
  const greeting = data.firstName
    ? `Hello, ${data.firstName}!`
    : "Hello!";

  return `eBatt.ai — Manufacturer Portal Login

${greeting}

Click the link below to log in to the eBatt.ai Manufacturer Portal:

LOGIN TO MANUFACTURER PORTAL
${data.loginUrl}

SECURITY NOTICE
This login link expires in 15 minutes for your security.

If you didn't request this login, you can safely ignore this email.

eBatt.ai — Battery Procurement Platform`;
}

/** Send magic link email via Resend. Fire-and-forget friendly. */
export async function sendManufacturerMagicLink(
  email: string,
  token: string,
  firstName: string | null,
  apiKey: string,
): Promise<{ success: boolean; error?: string }> {
  if (!apiKey) {
    return { success: false, error: "RESEND_API_KEY not configured" };
  }

  const loginUrl = `https://ebatt.ai/api/v1/manufacturer/auth/verify?token=${token}`;
  const data: ManufacturerLoginEmailData = { firstName, loginUrl };

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "eBatt.ai <noreply@ebatt.ai>",
      to: [email],
      subject: "Log in to your eBatt.ai Manufacturer Portal",
      html: generateManufacturerMagicLinkHTML(data),
      text: generateManufacturerMagicLinkText(data),
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "unknown");
    return { success: false, error: `Resend ${response.status}: ${text}` };
  }

  return { success: true };
}

function escapeHTML(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
