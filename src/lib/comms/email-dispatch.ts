/**
 * Transmittal email dispatch (EBATT-217 Sprint 4).
 *
 * For each EMAIL recipient on a transmittal: POST Resend API with a deep link
 * that carries a session-less HMAC token. Per-recipient outcomes are returned
 * in a discriminated-union shape; the outer Promise.all never rejects.
 *
 * Assumptions (see sub-plan §4, Unknown U-1):
 * - `transmittal_recipients.party_id` IS the email address when
 *   `delivery_method='EMAIL'`. No separate `parties` table exists.
 * - PORTAL recipients are silently skipped (no fetch, no DB write).
 *
 * See `src/app/api/v1/feedback/route.ts:42-83` for the raw-fetch Resend
 * pattern this module mirrors (no SDK).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { PurposeCode } from './types';
import { generateTransmittalToken } from './transmittal-tokens';

export interface EmailDispatchInput {
  transmittalId: string;
  transmittalNo: string;
  subject: string;
  purposeCode: PurposeCode;
  recipients: Array<{
    recipientId: string;
    partyId: string;
    deliveryMethod: 'EMAIL' | 'PORTAL';
  }>;
  tokenSecret: string;
  resendApiKey: string;
  baseUrl: string;
  fromAddress?: string;
}

export type PerRecipientResult =
  | { recipientId: string; status: 'sent'; emailProviderMessageId: string }
  | { recipientId: string; status: 'skipped_portal' }
  | {
      recipientId: string;
      status: 'failed';
      error: 'token_gen_failed' | 'resend_network' | 'resend_non_2xx';
      httpStatus?: number;
    };

export interface DispatchResult {
  results: PerRecipientResult[];
}

const DEFAULT_FROM = 'eBatt.ai <noreply@ebatt.ai>';
/** PRD L3 fallback: the dispatch input carries no sender name; `issuedBy` is a user id. */
const PRIVACY_SENDER = 'An eBatt.ai user';
/** The PRD L3 canonical policy URL. */
const PRIVACY_URL = 'https://ebatt.ai/privacy';

function buildEmailBody(
  transmittalNo: string,
  subject: string,
  purposeCode: PurposeCode,
  deepLink: string,
): { subject: string; text: string } {
  const emailSubject = `[${transmittalNo}] ${subject} — action required (${purposeCode})`;
  const text = [
    `A new transmittal has been issued to you.`,
    ``,
    `Transmittal: ${transmittalNo}`,
    `Purpose: ${purposeCode}`,
    `Subject: ${subject}`,
    ``,
    `Open the secure link below to review the documents and acknowledge receipt.`,
    `This link is unique to this transmittal and expires in 60 days.`,
    ``,
    deepLink,
    ``,
    `${PRIVACY_SENDER} gave us your email address to send you this. How we handle it: ${PRIVACY_URL}`,
    ``,
    `— eBatt.ai`,
  ].join('\n');
  return { subject: emailSubject, text };
}

/**
 * Update delivered_at and email_provider_message_id for a recipient after a
 * successful Resend send. Failure here logs but does not flip the caller's
 * status to 'failed' — the email was dispatched; only audit metadata is lost.
 */
async function writeDeliveryMetadata(
  db: D1Database,
  recipientId: string,
  messageId: string,
): Promise<void> {
  try {
    await db
      .prepare(
        `UPDATE transmittal_recipients
         SET delivered_at = unixepoch(), email_provider_message_id = ?
         WHERE id = ?`,
      )
      .bind(messageId, recipientId)
      .run();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_delivered_update_failed',
        recipientId,
        messageId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function dispatchOne(
  db: D1Database,
  recipient: EmailDispatchInput['recipients'][number],
  deepLink: string,
  emailMeta: { subject: string; text: string },
  resendApiKey: string,
  fromAddress: string,
): Promise<PerRecipientResult> {
  if (recipient.deliveryMethod === 'PORTAL') {
    return { recipientId: recipient.recipientId, status: 'skipped_portal' };
  }

  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: recipient.partyId,
        subject: emailMeta.subject,
        text: emailMeta.text,
      }),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_dispatch_network_error',
        recipientId: recipient.recipientId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return {
      recipientId: recipient.recipientId,
      status: 'failed',
      error: 'resend_network',
    };
  }

  if (!response.ok) {
    return {
      recipientId: recipient.recipientId,
      status: 'failed',
      error: 'resend_non_2xx',
      httpStatus: response.status,
    };
  }

  let bodyJson: unknown;
  try {
    bodyJson = await response.json();
  } catch {
    // Treat as non-2xx audit-wise: we cannot extract the provider message id.
    return {
      recipientId: recipient.recipientId,
      status: 'failed',
      error: 'resend_non_2xx',
      httpStatus: response.status,
    };
  }

  const messageId =
    typeof bodyJson === 'object' &&
    bodyJson !== null &&
    typeof (bodyJson as { id?: unknown }).id === 'string'
      ? ((bodyJson as { id: string }).id)
      : '';

  if (!messageId) {
    return {
      recipientId: recipient.recipientId,
      status: 'failed',
      error: 'resend_non_2xx',
      httpStatus: response.status,
    };
  }

  await writeDeliveryMetadata(db, recipient.recipientId, messageId);

  return {
    recipientId: recipient.recipientId,
    status: 'sent',
    emailProviderMessageId: messageId,
  };
}

/**
 * Dispatch one email per EMAIL recipient via Resend. All requests run in
 * parallel; each promise individually catches so the outer Promise.all never
 * rejects. PORTAL recipients are skipped silently.
 */
export async function dispatchTransmittalEmail(
  db: D1Database,
  input: EmailDispatchInput,
): Promise<DispatchResult> {
  let token: string;
  try {
    token = await generateTransmittalToken(input.transmittalId, input.tokenSecret);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_token_generation_failed',
        transmittalId: input.transmittalId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return {
      results: input.recipients.map((r) => ({
        recipientId: r.recipientId,
        status: 'failed',
        error: 'token_gen_failed',
      })),
    };
  }

  const deepLink = `${input.baseUrl}/transmittals/${token}`;
  const emailMeta = buildEmailBody(
    input.transmittalNo,
    input.subject,
    input.purposeCode,
    deepLink,
  );
  const fromAddress = input.fromAddress ?? DEFAULT_FROM;

  const results = await Promise.all(
    input.recipients.map((r) =>
      dispatchOne(db, r, deepLink, emailMeta, input.resendApiKey, fromAddress),
    ),
  );

  return { results };
}
