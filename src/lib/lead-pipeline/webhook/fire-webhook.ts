/**
 * Generic webhook firing utility.
 * @shared-candidate — pure fetch + Web Crypto, no framework dependencies
 * Fire-and-forget with optional HMAC-SHA256 signing.
 * Uses Web Crypto API (available in Cloudflare Workers).
 *
 * @shared-candidate — generic, no platform-specific references
 */

export interface WebhookResult {
  success: boolean;
  statusCode?: number;
  /** The thrown error's message. It can echo the URL or payload: never log it. */
  error?: string;
  /**
   * Class of the thrown error (`AbortError` on timeout, `TypeError` on a
   * network failure). Set only when the request threw. Safe to log (#1425).
   */
  errorName?: string;
}

export async function fireWebhook(
  url: string,
  payload: Record<string, unknown>,
  secret?: string,
  timeoutMs: number = 5000,
): Promise<WebhookResult> {
  try {
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (secret) {
      const encoder = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const signature = await crypto.subtle.sign(
        "HMAC",
        key,
        encoder.encode(body),
      );
      const hexSignature = Array.from(new Uint8Array(signature))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      headers["X-Webhook-Signature"] = `sha256=${hexSignature}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    return { success: response.ok, statusCode: response.status };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
      errorName: error instanceof Error ? error.name : typeof error,
    };
  }
}
