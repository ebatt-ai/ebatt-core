/**
 * Transmittal notification via Resend (fire-and-forget).
 * Raw fetch — no SDK, same pattern as existing Resend usage.
 *
 * EBATT-029B Sprint 3.
 */

interface NotificationInput {
  transmittalId: string;
  subject: string;
  recipientCount: number;
}

/**
 * Send a transmittal notification email via Resend.
 * Fire-and-forget — callers should catch and swallow errors.
 * Returns true if the API accepted the request, false otherwise.
 */
export async function sendTransmittalNotification(
  input: NotificationInput,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return false;
  }

  const notifyEmail = process.env.TRANSMITTAL_NOTIFY_EMAIL ?? 'notifications@ebatt.ai';

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'eBatt.ai <notifications@ebatt.ai>',
        to: [notifyEmail],
        subject: `Transmittal Issued: ${input.subject}`,
        html: `<p>A new transmittal has been issued.</p>
<ul>
  <li><strong>ID:</strong> ${input.transmittalId}</li>
  <li><strong>Subject:</strong> ${input.subject}</li>
  <li><strong>Recipients:</strong> ${input.recipientCount}</li>
</ul>
<p>Log in to the <a href="https://ebatt.ai">eBatt.ai portal</a> to view details.</p>`,
      }),
    });

    return response.ok;
  } catch {
    return false;
  }
}
