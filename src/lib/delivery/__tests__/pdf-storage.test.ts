/**
 * Tests for pdf-storage.ts — HMAC tokens, R2 retrieval
 *
 * REVIEW ISSUES NOTED (not fixed here):
 *   Issue #1: pdf-storage.ts:220 uses string !== for HMAC comparison
 *             instead of crypto.timingSafeEqual (MEDIUM)
 */

import { createHmac } from "crypto";

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  generateDownloadToken,
  verifyDownloadToken,
  getPDFStream,
  type PurchaseMetadata,
} from "../pdf-storage";

// ── Test Fixtures ─────────────────────────────────────────────────────

const TEST_SECRET = "test-secret-key-for-hmac-signing";

const validMetadata: PurchaseMetadata = {
  stripePaymentId: "pi_test_123",
  email: "test@example.com",
  calculatorType: "ieee-485",
  tier: "standard",
  purchaseTimestamp: 1707400000000,
};

function decodeToken(token: string): Record<string, unknown> {
  const padded = token + "===".slice((token.length + 3) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(base64, "base64").toString("utf-8"));
}

function encodeToken(value: unknown): string {
  return Buffer.from(JSON.stringify(value))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

// ── Setup / Teardown ──────────────────────────────────────────────────

beforeEach(() => {
  vi.stubEnv("SECRET_DOWNLOAD_KEY", TEST_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  // Clean up globalThis.PDF_STORAGE
  delete (globalThis as Record<string, unknown>).PDF_STORAGE;
});

// ── generateDownloadToken ─────────────────────────────────────────────

describe("generateDownloadToken", () => {
  it("produces a Base64URL string with no +, /, or = characters", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("encodes exactly fileKey, purchaseId, expiresAt, and signature in the token", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    expect(Object.keys(decoded).sort()).toEqual([
      "expiresAt",
      "fileKey",
      "purchaseId",
      "signature",
    ]);
    expect(decoded).not.toHaveProperty("email");
  });

  it("contains no @ anywhere in the decoded token", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    // validMetadata.email is test@example.com; an issued URL must carry no PII.
    expect(JSON.stringify(decodeToken(token))).not.toContain("@");
  });

  it("sets expiresAt to approximately 30 days from now by default", () => {
    const before = Date.now();
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const after = Date.now();
    const decoded = decodeToken(token);
    const expiresAt = decoded.expiresAt as number;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    expect(expiresAt).toBeGreaterThanOrEqual(before + thirtyDaysMs);
    expect(expiresAt).toBeLessThanOrEqual(after + thirtyDaysMs);
  });

  it("respects custom expiryDays parameter", () => {
    const before = Date.now();
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
      7,
    );
    const after = Date.now();
    const decoded = decodeToken(token);
    const expiresAt = decoded.expiresAt as number;
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    expect(expiresAt).toBeGreaterThanOrEqual(before + sevenDaysMs);
    expect(expiresAt).toBeLessThanOrEqual(after + sevenDaysMs);
  });

  it("throws when SECRET_DOWNLOAD_KEY is not set", () => {
    vi.stubEnv("SECRET_DOWNLOAD_KEY", "");
    // The function calls getDownloadSecret() which checks for falsy value
    // An empty string is falsy, so it should throw
    expect(() =>
      generateDownloadToken("pdfs/ieee-485/standard/abc123.pdf", validMetadata),
    ).toThrow();
  });
});

// ── verifyDownloadToken ───────────────────────────────────────────────

describe("verifyDownloadToken", () => {
  it("returns isValid=true for a freshly generated token", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const result = verifyDownloadToken(token);
    expect(result.isValid).toBe(true);
    expect(result.fileKey).toBe("pdfs/ieee-485/standard/abc123.pdf");
  });

  it("returns isValid=false for a token with tampered fileKey", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    decoded.fileKey = "pdfs/ieee-485/standard/TAMPERED.pdf";
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = verifyDownloadToken(tampered);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false when an email is injected without re-signing", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    decoded.email = "attacker@evil.com";
    const tampered = encodeToken(decoded);
    const result = verifyDownloadToken(tampered);
    expect(result.isValid).toBe(false);
  });

  it("verifies a pre-change legacy token that still carries an email", () => {
    const legacyPayload = {
      fileKey: "pdfs/ieee-485/standard/abc123.pdf",
      purchaseId: "pi_test_123",
      email: "test@example.com",
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    const signature = createHmac("sha256", TEST_SECRET)
      .update(JSON.stringify(legacyPayload))
      .digest("hex");
    const legacyToken = encodeToken({ ...legacyPayload, signature });

    const result = verifyDownloadToken(legacyToken);
    expect(result.isValid).toBe(true);
    expect(result.fileKey).toBe(legacyPayload.fileKey);
  });

  it("returns isValid=false when a legacy token's email is changed without re-signing", () => {
    const legacyPayload = {
      fileKey: "pdfs/ieee-485/standard/abc123.pdf",
      purchaseId: "pi_test_123",
      email: "test@example.com",
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    const signature = createHmac("sha256", TEST_SECRET)
      .update(JSON.stringify(legacyPayload))
      .digest("hex");
    const mutatedToken = encodeToken({
      ...legacyPayload,
      email: "attacker@evil.com",
      signature,
    });

    const result = verifyDownloadToken(mutatedToken);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false for a token with tampered expiresAt", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    decoded.expiresAt = Date.now() + 365 * 24 * 60 * 60 * 1000; // extend to 1 year
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = verifyDownloadToken(tampered);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false for a token with corrupted signature", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    decoded.signature = "a".repeat(64);
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = verifyDownloadToken(tampered);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false for an expired token", () => {
    // Generate token that expired 1 day ago
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
      -1,
    );
    const result = verifyDownloadToken(token);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false for malformed Base64", () => {
    const result = verifyDownloadToken("not-valid-base64!!!");
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false for valid Base64 but invalid JSON", () => {
    const encoded = Buffer.from("not json")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = verifyDownloadToken(encoded);
    expect(result.isValid).toBe(false);
  });

  it("returns isValid=false when SECRET_DOWNLOAD_KEY is not set", () => {
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    vi.stubEnv("SECRET_DOWNLOAD_KEY", "");
    const result = verifyDownloadToken(token);
    expect(result.isValid).toBe(false);
  });

  it("returns empty fileKey on all failure paths", () => {
    // Tampered token
    const r1 = verifyDownloadToken("not-valid-base64!!!");
    expect(r1.fileKey).toBe("");

    // Valid Base64, invalid JSON
    const encoded = Buffer.from("not json")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const r2 = verifyDownloadToken(encoded);
    expect(r2.fileKey).toBe("");

    // Expired token
    const expiredToken = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
      -1,
    );
    const r3 = verifyDownloadToken(expiredToken);
    expect(r3.fileKey).toBe("");

    // Corrupted signature
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    decoded.signature = "b".repeat(64);
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const r4 = verifyDownloadToken(tampered);
    expect(r4.fileKey).toBe("");
  });

  it("REVIEW-ISSUE-1: uses string comparison instead of timingSafeEqual (to be fixed)", () => {
    // This test documents the current behavior: pdf-storage.ts:220 uses
    // `signature !== expectedSignature` (string ===) rather than
    // crypto.timingSafeEqual. The comparison works correctly for
    // validity checking, but is not constant-time.
    //
    // Verify the current non-constant-time approach still detects
    // signature tampering — confirming correctness but not timing safety.
    const token = generateDownloadToken(
      "pdfs/ieee-485/standard/abc123.pdf",
      validMetadata,
    );
    const decoded = decodeToken(token);
    // Change one character in signature
    const sig = decoded.signature as string;
    decoded.signature =
      sig[0] === "a" ? "b" + sig.slice(1) : "a" + sig.slice(1);
    const tampered = Buffer.from(JSON.stringify(decoded))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
    const result = verifyDownloadToken(tampered);
    expect(result.isValid).toBe(false);
    // NOTE: This uses string !== not timingSafeEqual. See Review Issue #1.
  });
});

// ── getPDFStream ──────────────────────────────────────────────────────

describe("getPDFStream", () => {
  it("returns stream and size when file exists", async () => {
    const mockStream = new ReadableStream();
    const mockBucket = {
      put: vi.fn(),
      get: vi.fn().mockResolvedValue({
        body: mockStream,
        size: 12345,
        key: "test.pdf",
        text: vi.fn(),
        arrayBuffer: vi.fn(),
      }),
      delete: vi.fn(),
    };
    (globalThis as Record<string, unknown>).PDF_STORAGE = mockBucket;

    const result = await getPDFStream("pdfs/ieee-485/standard/abc123.pdf");
    expect(result).not.toBeNull();
    expect(result!.stream).toBe(mockStream);
    expect(result!.size).toBe(12345);
  });

  it("returns null when file does not exist", async () => {
    const mockBucket = {
      put: vi.fn(),
      get: vi.fn().mockResolvedValue(null),
      delete: vi.fn(),
    };
    (globalThis as Record<string, unknown>).PDF_STORAGE = mockBucket;

    const result = await getPDFStream("pdfs/ieee-485/standard/nonexistent.pdf");
    expect(result).toBeNull();
  });

  it("throws when PDF_STORAGE binding is not available", async () => {
    // Ensure PDF_STORAGE is not set
    delete (globalThis as Record<string, unknown>).PDF_STORAGE;

    await expect(
      getPDFStream("pdfs/ieee-485/standard/abc123.pdf"),
    ).rejects.toThrow("PDF_STORAGE R2 binding not available");
  });
});
