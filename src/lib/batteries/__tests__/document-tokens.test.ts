/**
 * EBATT-319 Sprint 3a — unit tests for the battery-document download token lib.
 * Deterministic clock via fake timers so `exp` assertions are exact.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "crypto";
import {
  generateDocumentToken,
  verifyDocumentToken,
  DOC_TOKEN_TTL_SECONDS,
} from "../document-tokens";

const TEST_SECRET = "test-secret-key-for-doc-hmac";
const FIXED_NOW_MS = 1_752_624_000_000; // frozen clock (2026-07-16-ish)
const NOW_SECONDS = Math.floor(FIXED_NOW_MS / 1000);

function base64UrlEncode(json: string): string {
  return Buffer.from(json)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function base64UrlDecode(token: string): string {
  const padded = token + "===".slice((token.length + 3) % 4);
  return Buffer.from(
    padded.replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf-8");
}

beforeEach(() => {
  vi.stubEnv("SECRET_DOWNLOAD_KEY", TEST_SECRET);
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("generateDocumentToken / verifyDocumentToken", () => {
  it("round-trips {documentId, exp} and emits a base64url string", () => {
    const token = generateDocumentToken("doc-abc");
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(verifyDocumentToken(token)).toEqual({
      documentId: "doc-abc",
      exp: NOW_SECONDS + DOC_TOKEN_TTL_SECONDS,
    });
  });

  it("rejects a tampered documentId (signature mismatch) with null", () => {
    const token = generateDocumentToken("doc-abc");
    const obj = JSON.parse(base64UrlDecode(token)) as Record<string, unknown>;
    obj.documentId = "doc-evil";
    const tampered = base64UrlEncode(JSON.stringify(obj));
    expect(verifyDocumentToken(tampered)).toBeNull();
  });

  it("rejects a flipped-character token with null", () => {
    const token = generateDocumentToken("doc-abc");
    const other = token[0] === "a" ? "b" : "a";
    expect(verifyDocumentToken(other + token.slice(1))).toBeNull();
  });

  it("rejects an expired token with null", () => {
    const token = generateDocumentToken("doc-abc", -10); // exp in the past
    expect(verifyDocumentToken(token)).toBeNull();
  });

  it("rejects a validly-signed token with the WRONG scope (scope isolation)", () => {
    const wrong = { scope: "pdf-report", documentId: "doc-abc", exp: NOW_SECONDS + 3600 };
    const signature = createHmac("sha256", TEST_SECRET)
      .update(JSON.stringify(wrong))
      .digest("hex");
    const token = base64UrlEncode(JSON.stringify({ ...wrong, signature }));
    expect(verifyDocumentToken(token)).toBeNull();
  });

  it("rejects a PDF-style payload (no scope/documentId) with null", () => {
    const pdf = {
      fileKey: "pdfs/ieee-485/standard/x.pdf",
      purchaseId: "pi_1",
      email: "a@b.com",
      expiresAt: FIXED_NOW_MS + 1000,
    };
    const signature = createHmac("sha256", TEST_SECRET)
      .update(JSON.stringify(pdf))
      .digest("hex");
    const token = base64UrlEncode(JSON.stringify({ ...pdf, signature }));
    expect(verifyDocumentToken(token)).toBeNull();
  });

  it("returns null (never throws) for garbage input", () => {
    expect(verifyDocumentToken("")).toBeNull();
    expect(verifyDocumentToken("not-a-token")).toBeNull();
    expect(verifyDocumentToken("!!!@@@###")).toBeNull();
  });

  it("rejects a token minted under a different secret with null", () => {
    const token = generateDocumentToken("doc-abc");
    vi.stubEnv("SECRET_DOWNLOAD_KEY", "a-completely-different-secret");
    expect(verifyDocumentToken(token)).toBeNull();
  });

  it("throws when SECRET_DOWNLOAD_KEY is unset on generate; verify degrades to null", () => {
    const token = generateDocumentToken("doc-abc");
    vi.stubEnv("SECRET_DOWNLOAD_KEY", "");
    expect(() => generateDocumentToken("doc-abc")).toThrow(/SECRET_DOWNLOAD_KEY/);
    expect(verifyDocumentToken(token)).toBeNull();
  });
});
