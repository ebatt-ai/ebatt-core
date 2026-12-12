/**
 * Email Receipt Service — Resend integration for eBatt.ai
 *
 * Sends credit-pack purchase receipt emails via the Resend API.
 * Uses raw fetch() — no SDK (CloudFlare Workers compatibility).
 *
 * Requirements:
 *   - wrangler secret: RESEND_API_KEY
 *   - Resend dashboard: verified ebatt.ai domain (SPF, DKIM, DMARC)
 */

const RESEND_API = "https://api.resend.com/emails";

// ── Credit Purchase Receipt ──────────────────────────────────────────

export interface CreditPurchaseReceiptData {
  email: string;
  packName: string;
  creditsAdded: number;
  amountPaid: number; // in cents
  newBalance: number;
  paymentId: string;
}

/**
 * Send a credit pack purchase receipt email.
 *
 * Returns true on success, false on any failure.
 * Never throws — all errors are caught and logged.
 */
export async function sendCreditPurchaseReceipt(
  data: CreditPurchaseReceiptData,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return false;
  }

  const amount = (data.amountPaid / 100).toFixed(2);

  try {
    const response = await fetch(RESEND_API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "eBatt.ai Reports <reports@ebatt.ai>",
        reply_to: "support@ebatt.ai",
        to: [data.email],
        subject: "eBatt.ai — Credit Pack Purchase Confirmation",
        html: generateCreditReceiptHTML({
          packName: data.packName,
          creditsAdded: data.creditsAdded,
          amount,
          email: data.email,
          newBalance: data.newBalance,
          paymentId: data.paymentId,
        }),
        text: generateCreditReceiptText({
          packName: data.packName,
          creditsAdded: data.creditsAdded,
          amount,
          email: data.email,
          newBalance: data.newBalance,
          paymentId: data.paymentId,
        }),
      }),
    });

    return response.ok;
  } catch {
    return false;
  }
}

interface CreditTemplateData {
  packName: string;
  creditsAdded: number;
  amount: string;
  email: string;
  newBalance: number;
  paymentId: string;
}

function generateCreditReceiptHTML(data: CreditTemplateData): string {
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
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Battery Engineering Reports</p>
            </td>
          </tr>

          <!-- Success Banner -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">Credits Added to Your Account</h2>
              <p style="margin:8px 0 0;color:#94a3b8;font-size:15px;">Thank you for your purchase. Your credits are ready to use.</p>
            </td>
          </tr>

          <!-- Purchase Details -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="8" cellspacing="0" style="background-color:#0f172a;border-radius:6px;">
                <tr>
                  <td style="color:#94a3b8;font-size:13px;border-bottom:1px solid #334155;">Credit Pack</td>
                  <td style="color:#e2e8f0;font-size:13px;text-align:right;border-bottom:1px solid #334155;">${escapeHTML(data.packName)}</td>
                </tr>
                <tr>
                  <td style="color:#94a3b8;font-size:13px;border-bottom:1px solid #334155;">Credits Added</td>
                  <td style="color:#e2e8f0;font-size:13px;text-align:right;border-bottom:1px solid #334155;">${data.creditsAdded}</td>
                </tr>
                <tr>
                  <td style="color:#94a3b8;font-size:13px;border-bottom:1px solid #334155;">New Balance</td>
                  <td style="color:#4ade80;font-size:13px;font-weight:600;text-align:right;border-bottom:1px solid #334155;">${data.newBalance} credits</td>
                </tr>
                <tr>
                  <td style="color:#94a3b8;font-size:13px;border-bottom:1px solid #334155;">Amount</td>
                  <td style="color:#e2e8f0;font-size:13px;text-align:right;border-bottom:1px solid #334155;">$${escapeHTML(data.amount)} USD</td>
                </tr>
                <tr>
                  <td style="color:#94a3b8;font-size:13px;">Payment ID</td>
                  <td style="color:#e2e8f0;font-size:13px;text-align:right;font-family:monospace;">${escapeHTML(data.paymentId.substring(0, 20))}...</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="https://ebatt.ai/tools" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:6px;font-size:16px;font-weight:600;">
                Return to Calculator
              </a>
              <p style="margin:12px 0 0;color:#64748b;font-size:12px;">Use your credits to download professional reports</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                This receipt was sent to ${escapeHTML(data.email)}.<br>
                If you have questions, reply to this email or visit
                <a href="https://ebatt.ai/contact" style="color:#60a5fa;text-decoration:none;">ebatt.ai/contact</a>.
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

function generateCreditReceiptText(data: CreditTemplateData): string {
  return `eBatt.ai — Credits Added to Your Account

Thank you for your purchase. Your credits are ready to use.

PURCHASE DETAILS
─────────────────
Credit Pack: ${data.packName}
Credits Added: ${data.creditsAdded}
New Balance: ${data.newBalance} credits
Amount: $${data.amount} USD
Payment ID: ${data.paymentId}

RETURN TO CALCULATOR
─────────────────
https://ebatt.ai/tools

─────────────────
This receipt was sent to ${data.email}.
Questions? Visit https://ebatt.ai/contact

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
