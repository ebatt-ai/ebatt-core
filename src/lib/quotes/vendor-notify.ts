/**
 * The vendor RFQ notification and the operator alert (EBATT-798, PRD V1 / OD-3).
 *
 * One send per address through the shared Resend sender. sendResendEmail never throws and returns
 * false on a missing key, a non-2xx response or a network error, so this module's outcome is the
 * only signal the route needs. The vendor message carries the buyer's stored name and company
 * (EBATT-866), never an email, phone or address.
 *
 * The recipient arm decides the portal link (EBATT-798 A3): a matched manufacturer's user reaches
 * the manufacturer portal; an invited organisation's owner/admin is a `users` row and reaches the
 * seller RFQ page. Both bodies use the neutral "linked to this RFQ" sentence, which is true for a
 * junction row and an invitation alike.
 */
import { sendResendEmail } from "@/lib/comms/resend";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import type { RfqNotificationTargets, RfqRecipientAddress } from "./rfq-recipients";

export const DEFAULT_ADMIN_RECIPIENT = "hello@ebatt.ai";
const VENDOR_PORTAL = "https://ebatt.ai/manufacturer/portal/rfq";
const SELLER_RFQ_PORTAL = "https://ebatt.ai/seller/rfqs";

/** Which recipient arm an address belongs to; it decides the portal link. */
export type RfqRecipientArm = "manufacturer" | "invited_org";

/** A3: the arm decides which portal link the message carries. */
export function armOf(recipient: RfqRecipientAddress): RfqRecipientArm {
  return recipient.manufacturerId === null ? "invited_org" : "manufacturer";
}

export interface VendorNotifyOptions {
  apiKey: string;
  /** Loopback test seam (src/lib/comms/resend.ts:33-41); unset in production. */
  apiBase?: string;
  adminRecipient?: string;
}

export interface VendorNotifyOutcome {
  /** Addresses that accepted the message (a 2xx from Resend, or the loopback sink). */
  sentCount: number;
  /** Distinct matched manufacturers with at least one successful send. */
  manufacturersNotified: number;
  /** True when the operator alert was accepted by the sender (false when the alert send also failed). */
  operatorAlerted: boolean;
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/** A stored name is user text: CR/LF must never become a second subject header (EBATT-866 A4). */
function subjectSafeName(name: string): string {
  return name.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

function escapeHTML(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The vendor message for one arm: title, delivery country and that arm's portal link. */
export function buildVendorRfqEmail(
  targets: RfqNotificationTargets,
  arm: RfqRecipientArm,
): { subject: string; html: string; text: string } {
  const country = targets.deliveryCountry ?? "not stated";
  const url =
    arm === "manufacturer"
      ? `${VENDOR_PORTAL}/${targets.rfqId}`
      : `${SELLER_RFQ_PORTAL}/${targets.rfqId}/quote`;
  const portal = arm === "manufacturer" ? "vendor portal" : "seller portal";
  const buyerName = targets.buyerName ?? null;
  const buyerCompany = targets.buyerCompany ?? null;
  const fromName = buyerName === null ? "" : ` from ${subjectSafeName(buyerName)}`;
  const buyerText =
    buyerName === null
      ? "Buyer: Name not given"
      : `Buyer: ${buyerName}${buyerCompany ? ` (${buyerCompany})` : ""}`;
  const buyerHtml =
    buyerName === null
      ? "Name not given"
      : `${escapeHTML(buyerName)}${buyerCompany ? ` (${escapeHTML(buyerCompany)})` : ""}`;
  return {
    subject: `New battery RFQ${fromName}: ${targets.title}`,
    text: [
      "A buyer has submitted a battery RFQ on eBatt.ai.",
      "",
      `RFQ: ${targets.title}`,
      buyerText,
      `Delivery country: ${country}`,
      "",
      `Open it in the ${portal}: ${url}`,
      "",
      "You are receiving this because your organisation is linked to this RFQ on eBatt.ai.",
    ].join("\n"),
    html: [
      `<p>A buyer has submitted a battery RFQ on eBatt.ai.</p>`,
      `<p><strong>RFQ:</strong> ${escapeHTML(targets.title)}<br>`,
      `<strong>Buyer:</strong> ${buyerHtml}<br>`,
      `<strong>Delivery country:</strong> ${escapeHTML(country)}</p>`,
      `<p><a href="${url}">Open it in the ${portal}</a></p>`,
      `<p style="color:#64748b;font-size:12px">You are receiving this because your organisation is linked to this RFQ on eBatt.ai.</p>`,
    ].join("\n"),
  };
}

/** The operator alert for an RFQ that reached no vendor; it carries no address. */
export function buildOperatorAlert(
  targets: RfqNotificationTargets,
  attempted: number,
): { subject: string; text: string } {
  return {
    subject: `RFQ not emailed to any vendor — ${targets.title}`,
    text: [
      "No vendor was emailed for this submitted RFQ.",
      "",
      `RFQ: ${targets.title}`,
      `RFQ id: ${targets.rfqId}`,
      `Delivery country: ${targets.deliveryCountry ?? "not stated"}`,
      `Addresses attempted: ${attempted}`,
      "",
      "Check the Resend key and the vendor accounts, then contact the vendor directly.",
    ].join("\n"),
  };
}

/** Sends one message per address, then one operator alert when nothing was sent. Never throws. */
export async function notifyRfqRecipients(
  targets: RfqNotificationTargets,
  options: VendorNotifyOptions,
): Promise<VendorNotifyOutcome> {
  const notified = new Set<number>();
  let sentCount = 0;

  // Sequential and awaited (A6): a concurrent burst risks Resend 429s that under-count sends.
  for (const recipient of targets.recipients) {
    const message = buildVendorRfqEmail(targets, armOf(recipient));
    const sent = await sendResendEmail({
      apiKey: options.apiKey,
      from: PLATFORM_CONFIG.fromEmail,
      to: recipient.email,
      subject: message.subject,
      text: message.text,
      html: message.html,
      apiBase: options.apiBase,
      idempotencyKey: `rfq-submit/${targets.rfqId}/${recipient.email}`,
    });
    if (!sent) continue;
    sentCount += 1;
    if (recipient.manufacturerId !== null) notified.add(recipient.manufacturerId);
  }

  let operatorAlerted = false;
  if (sentCount === 0) {
    const alert = buildOperatorAlert(targets, targets.recipients.length);
    operatorAlerted = await sendResendEmail({
      apiKey: options.apiKey,
      from: PLATFORM_CONFIG.fromEmail,
      to: options.adminRecipient || DEFAULT_ADMIN_RECIPIENT,
      subject: alert.subject,
      text: alert.text,
      apiBase: options.apiBase,
      idempotencyKey: `rfq-submit-no-recipient/${targets.rfqId}`,
    });
  }

  return { sentCount, manufacturersNotified: notified.size, operatorAlerted };
}
