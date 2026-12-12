/**
 * R2 screenshot upload for feedback submissions.
 * Decodes base64 → uploads to R2 → returns the R2 key.
 */
import "server-only";
import { getFeedbackBucket } from "@/lib/delivery/r2-types";

interface UploadResult {
  success: boolean;
  /** R2 key of the stored object (`screenshots/<feedbackId>.png`) on success. */
  key?: string;
  error?: string;
}

/** Upload a base64-encoded PNG screenshot to R2. */
export async function uploadScreenshot(
  base64Data: string,
  feedbackId: string,
): Promise<UploadResult> {
  try {
    const bucket = getFeedbackBucket();

    // Strip data URI prefix if present
    const raw = base64Data.replace(/^data:image\/\w+;base64,/, "");
    const binaryStr = atob(raw);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    const key = `screenshots/${feedbackId}.png`;
    await bucket.put(key, bytes.buffer, {
      httpMetadata: { contentType: "image/png" },
      customMetadata: { feedbackId },
    });

    return { success: true, key };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `Screenshot upload failed: ${msg}` };
  }
}
