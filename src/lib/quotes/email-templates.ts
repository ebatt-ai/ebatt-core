/**
 * Quote-related email templates (EBATT-040 Sprint 8).
 * Response-received notification sent to the engineer when a manufacturer
 * submits a quote response.
 */

export interface ResponseReceivedEmailData {
  engineerName: string | null;
  quoteTitle: string;
  quoteId: string;
  manufacturerName: string;
}

/** Generate HTML email for response-received notification. */
export function generateResponseReceivedHTML(
  data: ResponseReceivedEmailData,
): string {
  const greeting = data.engineerName
    ? `Hello, ${escapeHTML(data.engineerName)}!`
    : "Hello!";
  const quoteUrl = `https://ebatt.ai/quotes/${escapeHTML(data.quoteId)}`;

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
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Quote Response Received</p>
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">${greeting}</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">A manufacturer has submitted a response to your quote request.</p>
            </td>
          </tr>

          <!-- Quote Details -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid #3b82f6;">
                <tr>
                  <td>
                    <p style="margin:0;color:#93c5fd;font-size:14px;font-weight:600;">Quote Request</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.quoteTitle)}</p>
                    <p style="margin:8px 0 0;color:#94a3b8;font-size:14px;">Response from: <strong style="color:#e2e8f0;">${escapeHTML(data.manufacturerName)}</strong></p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${quoteUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                View Response
              </a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                You are receiving this because a manufacturer responded to your quote request on eBatt.ai.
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

/** Generate plain text email for response-received notification. */
export function generateResponseReceivedText(
  data: ResponseReceivedEmailData,
): string {
  const greeting = data.engineerName
    ? `Hello, ${data.engineerName}!`
    : "Hello!";

  return `eBatt.ai — Quote Response Received

${greeting}

A manufacturer has submitted a response to your quote request.

QUOTE REQUEST: ${data.quoteTitle}
RESPONSE FROM: ${data.manufacturerName}

View the response at:
https://ebatt.ai/quotes/${data.quoteId}

You are receiving this because a manufacturer responded to your quote request on eBatt.ai.

eBatt.ai — Battery Procurement Platform`;
}

/** Send response-received email via Resend. Fire-and-forget friendly. */
export async function sendResponseReceivedEmail(
  email: string,
  data: ResponseReceivedEmailData,
): Promise<{ success: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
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
      to: [email],
      subject: `New quote response from ${data.manufacturerName} — ${data.quoteTitle}`,
      html: generateResponseReceivedHTML(data),
      text: generateResponseReceivedText(data),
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
