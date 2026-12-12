/**
 * PDF Storage Service — R2 integration for eBatt.ai
 *
 * Handles PDF retrieval from R2 and HMAC-signed download tokens.
 * Uses CloudFlare R2 Worker bindings accessed via globalThis.
 *
 * Requirements:
 *   - wrangler.toml: [[r2_buckets]] binding = "PDF_STORAGE"
 *   - wrangler secret: SECRET_DOWNLOAD_KEY (for HMAC token signing)
 *   - compatibility_flags = ["nodejs_compat"] (for crypto module)
 */

import { createHmac, timingSafeEqual } from "crypto";

import { getPDFBucket } from "./r2-types";

// ── Types ────────────────────────────────────────────────────────────

export interface PurchaseMetadata {
  stripePaymentId: string;
  email: string;
  calculatorType: "ieee-485" | "h2-venting";
  tier: "standard" | "professional";
  customization?: ProfessionalCustomization;
  purchaseTimestamp: number;
}

export interface ProfessionalCustomization {
  logoKey?: string;
  projectName?: string;
  siteName?: string;
  revision?: string;
  engineerName?: string;
}

interface DownloadToken {
  fileKey: string;
  purchaseId: string;
  expiresAt: number;
  signature: string;
}

// ── Helpers ──────────────────────────────────────────────────────────

function getDownloadSecret(): string {
  const key = process.env.SECRET_DOWNLOAD_KEY;
  if (!key) {
    throw new Error("SECRET_DOWNLOAD_KEY environment variable is not set");
  }
  return key;
}

// ── PDF Retrieval ────────────────────────────────────────────────────

/**
 * Get a PDF stream from R2 for the download endpoint.
 * Returns null if the file doesn't exist.
 */
export async function getPDFStream(
  fileKey: string,
): Promise<{ stream: ReadableStream; size: number } | null> {
  const bucket = getPDFBucket();
  const object = await bucket.get(fileKey);
  if (!object) return null;
  return { stream: object.body, size: object.size };
}

// ── Download Tokens ──────────────────────────────────────────────────

/**
 * Generate an HMAC-signed download token.
 *
 * Token payload: { fileKey, purchaseId, expiresAt }
 * Encoding: JSON → HMAC-SHA256 signature appended → Base64URL
 *
 * The buyer email is intentionally not serialised (OD-3: no personal data
 * in an issued URL). Legacy tokens that still carry `email` verify because
 * the signature covers whatever keys the decoded payload holds.
 *
 * Default expiry: 30 days.
 */
export function generateDownloadToken(
  fileKey: string,
  metadata: PurchaseMetadata,
  expiryDays: number = 30,
): string {
  const secretKey = getDownloadSecret();
  const expiresAt = Date.now() + expiryDays * 24 * 60 * 60 * 1000;

  const tokenPayload: Omit<DownloadToken, "signature"> = {
    fileKey,
    purchaseId: metadata.stripePaymentId,
    expiresAt,
  };

  const payloadJson = JSON.stringify(tokenPayload);
  const signature = createHmac("sha256", secretKey)
    .update(payloadJson)
    .digest("hex");

  const fullToken: DownloadToken = { ...tokenPayload, signature };

  // Base64URL encode (URL-safe, no padding)
  return Buffer.from(JSON.stringify(fullToken))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

/**
 * Verify a download token's signature and expiry.
 *
 * Returns { fileKey, isValid }. On any failure (bad format, expired,
 * wrong signature), returns { fileKey: "", isValid: false } without
 * leaking details.
 */
export function verifyDownloadToken(token: string): {
  fileKey: string;
  isValid: boolean;
} {
  try {
    const secretKey = process.env.SECRET_DOWNLOAD_KEY;
    if (!secretKey) {
      return { fileKey: "", isValid: false };
    }

    // Base64URL → Base64 → JSON
    const padded = token + "===".slice((token.length + 3) % 4);
    const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
    const tokenData: DownloadToken = JSON.parse(
      Buffer.from(base64, "base64").toString("utf-8"),
    );

    // Check expiry
    if (Date.now() > tokenData.expiresAt) {
      return { fileKey: "", isValid: false };
    }

    // Verify HMAC signature
    const { signature, ...payload } = tokenData;
    const expectedSignature = createHmac("sha256", secretKey)
      .update(JSON.stringify(payload))
      .digest("hex");

    // Constant-time comparison to prevent timing side-channel attacks
    const sigBuf = Buffer.from(signature, "hex");
    const expectedBuf = Buffer.from(expectedSignature, "hex");
    if (
      sigBuf.length !== expectedBuf.length ||
      !timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return { fileKey: "", isValid: false };
    }

    return { fileKey: tokenData.fileKey, isValid: true };
  } catch {
    return { fileKey: "", isValid: false };
  }
}
