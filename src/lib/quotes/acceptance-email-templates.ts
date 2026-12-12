/**
 * Email templates for quote acceptance notifications (EBATT-047 Phase 2C).
 * Two emails: manufacturer acceptance notification + buyer confirmation.
 * Follows email-templates.ts pattern: raw Resend fetch, escapeHTML, fire-and-forget.
 */

export interface AcceptanceEmailToManufacturerData {
  manufacturerName: string;
  quoteTitle: string;
  quoteId: string;
  poNumber: string;
  chemistry: string;
  quantity: number;
  unitPrice: number;
  currency: string;
  totalPrice: number;
  leadTimeWeeks: number;
  buyerName: string | null;
}

export interface AcceptanceEmailToBuyerData {
  buyerName: string | null;
  quoteTitle: string;
  quoteId: string;
  poNumber: string;
  manufacturerName: string;
  chemistry: string;
  quantity: number;
  unitPrice: number;
  currency: string;
  totalPrice: number;
  leadTimeWeeks: number;
}

function escapeHTML(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatPrice(amount: number, currency: string): string {
  const symbols: Record<string, string> = {
    USD: "$",
    EUR: "\u20AC",
    GBP: "\u00A3",
    CNY: "\u00A5",
    AUD: "A$",
    NZD: "NZ$",
  };
  const symbol = symbols[currency] ?? currency + " ";
  return `${symbol}${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Generate HTML email for manufacturer: "Your bid has been accepted". */
export function generateAcceptanceHTMLToManufacturer(
  data: AcceptanceEmailToManufacturerData,
): string {
  const greeting = `Dear ${escapeHTML(data.manufacturerName)},`;
  const portalUrl = `https://ebatt.ai/manufacturer/portal/rfq/${escapeHTML(data.quoteId)}`;
  const buyerLabel = data.buyerName
    ? escapeHTML(data.buyerName)
    : "an eBatt.ai customer";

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
            <td style="background-color:#166534;padding:24px 32px;">
              <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;">eBatt.ai</h1>
              <p style="margin:4px 0 0;color:#86efac;font-size:14px;">Bid Accepted</p>
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">${greeting}</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Your bid has been accepted by ${buyerLabel}.</p>
            </td>
          </tr>

          <!-- PO Number -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="16" cellspacing="0" style="background-color:#052e16;border-radius:6px;border-left:4px solid #22c55e;">
                <tr>
                  <td>
                    <p style="margin:0;color:#86efac;font-size:14px;font-weight:600;">Purchase Order Number</p>
                    <p style="margin:4px 0 0;color:#ffffff;font-size:22px;font-weight:700;">${escapeHTML(data.poNumber)}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Order Details -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;">
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">QUOTE REQUEST</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.quoteTitle)}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">CHEMISTRY</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.chemistry)}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">QUANTITY</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${data.quantity} units</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">UNIT PRICE</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(formatPrice(data.unitPrice, data.currency))}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">TOTAL</p>
                    <p style="margin:4px 0 0;color:#4ade80;font-size:17px;font-weight:600;">${escapeHTML(formatPrice(data.totalPrice, data.currency))}</p>
                  </td>
                </tr>
                <tr>
                  <td>
                    <p style="margin:0;color:#94a3b8;font-size:13px;">LEAD TIME</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${data.leadTimeWeeks} weeks</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${portalUrl}" style="display:inline-block;background-color:#16a34a;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                View in Portal
              </a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                You are receiving this because your bid was accepted on eBatt.ai.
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

/** Generate plain text email for manufacturer. */
export function generateAcceptanceTextToManufacturer(
  data: AcceptanceEmailToManufacturerData,
): string {
  const buyerLabel = data.buyerName ?? "an eBatt.ai customer";

  return `eBatt.ai — Bid Accepted

Dear ${data.manufacturerName},

Your bid has been accepted by ${buyerLabel}.

PURCHASE ORDER: ${data.poNumber}

ORDER DETAILS:
- Quote: ${data.quoteTitle}
- Chemistry: ${data.chemistry}
- Quantity: ${data.quantity} units
- Unit Price: ${formatPrice(data.unitPrice, data.currency)}
- Total: ${formatPrice(data.totalPrice, data.currency)}
- Lead Time: ${data.leadTimeWeeks} weeks

View in portal:
https://ebatt.ai/manufacturer/portal/rfq/${data.quoteId}

eBatt.ai — Battery Procurement Platform`;
}

/** Generate HTML email for buyer: "Order confirmed". */
export function generateAcceptanceHTMLToBuyer(
  data: AcceptanceEmailToBuyerData,
): string {
  const greeting = data.buyerName
    ? `Hello, ${escapeHTML(data.buyerName)}!`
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
              <p style="margin:4px 0 0;color:#93c5fd;font-size:14px;">Order Confirmed</p>
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:32px 32px 16px;">
              <h2 style="margin:0;color:#4ade80;font-size:20px;">${greeting}</h2>
              <p style="margin:12px 0 0;color:#94a3b8;font-size:15px;">Your order has been confirmed. The manufacturer has been notified.</p>
            </td>
          </tr>

          <!-- PO Number -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="16" cellspacing="0" style="background-color:#0f172a;border-radius:6px;border-left:4px solid #3b82f6;">
                <tr>
                  <td>
                    <p style="margin:0;color:#93c5fd;font-size:14px;font-weight:600;">Purchase Order Number</p>
                    <p style="margin:4px 0 0;color:#ffffff;font-size:22px;font-weight:700;">${escapeHTML(data.poNumber)}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Order Details -->
          <tr>
            <td style="padding:16px 32px;">
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#0f172a;border-radius:6px;">
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">MANUFACTURER</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.manufacturerName)}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">QUOTE REQUEST</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.quoteTitle)}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">CHEMISTRY</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${escapeHTML(data.chemistry)}</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">QUANTITY</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${data.quantity} units</p>
                  </td>
                </tr>
                <tr>
                  <td style="border-bottom:1px solid #1e293b;">
                    <p style="margin:0;color:#94a3b8;font-size:13px;">TOTAL PRICE</p>
                    <p style="margin:4px 0 0;color:#4ade80;font-size:17px;font-weight:600;">${escapeHTML(formatPrice(data.totalPrice, data.currency))}</p>
                  </td>
                </tr>
                <tr>
                  <td>
                    <p style="margin:0;color:#94a3b8;font-size:13px;">ESTIMATED DELIVERY</p>
                    <p style="margin:4px 0 0;color:#e2e8f0;font-size:15px;">${data.leadTimeWeeks} weeks</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA Button -->
          <tr>
            <td style="padding:24px 32px;" align="center">
              <a href="${quoteUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:16px 40px;border-radius:6px;font-size:16px;font-weight:600;">
                View Order
              </a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 32px;border-top:1px solid #334155;">
              <p style="margin:0;color:#64748b;font-size:12px;">
                You are receiving this because you accepted a manufacturer bid on eBatt.ai.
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

/** Generate plain text email for buyer. */
export function generateAcceptanceTextToBuyer(
  data: AcceptanceEmailToBuyerData,
): string {
  const greeting = data.buyerName
    ? `Hello, ${data.buyerName}!`
    : "Hello!";

  return `eBatt.ai — Order Confirmed

${greeting}

Your order has been confirmed. The manufacturer has been notified.

PURCHASE ORDER: ${data.poNumber}

ORDER DETAILS:
- Manufacturer: ${data.manufacturerName}
- Quote: ${data.quoteTitle}
- Chemistry: ${data.chemistry}
- Quantity: ${data.quantity} units
- Total Price: ${formatPrice(data.totalPrice, data.currency)}
- Estimated Delivery: ${data.leadTimeWeeks} weeks

View your order at:
https://ebatt.ai/quotes/${data.quoteId}

eBatt.ai — Battery Procurement Platform`;
}

/** Send acceptance email to manufacturer via Resend. Fire-and-forget friendly. */
export async function sendAcceptanceEmailToManufacturer(
  email: string,
  data: AcceptanceEmailToManufacturerData,
): Promise<{ success: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { success: false, error: "RESEND_API_KEY not configured" };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "eBatt.ai <noreply@ebatt.ai>",
        to: [email],
        subject: `Bid accepted — PO ${data.poNumber} — ${data.quoteTitle}`,
        html: generateAcceptanceHTMLToManufacturer(data),
        text: generateAcceptanceTextToManufacturer(data),
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "unknown");
      return { success: false, error: `Resend ${response.status}: ${text}` };
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Send confirmation email to buyer via Resend. Fire-and-forget friendly. */
export async function sendAcceptanceEmailToBuyer(
  email: string,
  data: AcceptanceEmailToBuyerData,
): Promise<{ success: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { success: false, error: "RESEND_API_KEY not configured" };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "eBatt.ai <noreply@ebatt.ai>",
        to: [email],
        subject: `Order confirmed — PO ${data.poNumber}`,
        html: generateAcceptanceHTMLToBuyer(data),
        text: generateAcceptanceTextToBuyer(data),
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "unknown");
      return { success: false, error: `Resend ${response.status}: ${text}` };
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
