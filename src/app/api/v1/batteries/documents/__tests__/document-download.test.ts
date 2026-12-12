/**
 * EBATT-319 Sprint 3b — route tests for the battery-document download flow.
 * Mocks authenticateRequest + getDocumentById + the CF context (DB + R2). The
 * token library is REAL (HMAC round-trip) so mint→redeem is exercised end to end.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/batteries/document-queries", () => ({
  getDocumentById: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { getDocumentById } from "@/lib/batteries/document-queries";
import { generateDocumentToken, verifyDocumentToken } from "@/lib/batteries/document-tokens";
import { POST as mintPOST } from "../[documentId]/download-token/route";
import { GET as downloadGET } from "../download/[token]/route";

const mockAuth = vi.mocked(authenticateRequest);
const mockGetDocumentById = vi.mocked(getDocumentById);

const TEST_SECRET = "test-secret-key-for-doc-hmac";
const mockBucket = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };

const mirroredDoc: BatteryDocumentRow = {
  id: "doc-mirror-1",
  manufacturer_id: 1,
  battery_id: 5,
  document_type: "datasheet",
  cert_standard: null,
  title: "EverExceed SR100-2 Datasheet",
  issuer: null,
  issued_date: null,
  expires_date: null,
  source_url: "https://example.com/sr100.pdf",
  atlas_certificate_id: null,
  atlas_citation_id: null,
  r2_key: "objects/abc123",
  sha256: "a".repeat(64),
  size_bytes: 2048,
  mime_type: "application/pdf",
  tenant_id: "ebatt",
  created_at: 1_700_000_000,
};
const linkOnlyDoc: BatteryDocumentRow = { ...mirroredDoc, id: "doc-link-1", r2_key: null };

function authSuccess(): void {
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-1",
      email: "test@example.com",
      tenantId: "ebatt",
      rateLimitTier: "free",
      role: "user",
    },
    tenant: {
      id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
      cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
      fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
      stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
    },
  });
}

function authFailure(): void {
  mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
}

function mintReq(): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/batteries/documents/x/download-token", { method: "POST" });
}
function downloadReq(): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/batteries/documents/download/x", { method: "GET" });
}
function bodyOf(text: string): ReadableStream {
  return new Response(text).body as ReadableStream;
}

beforeEach(() => {
  vi.stubEnv("SECRET_DOWNLOAD_KEY", TEST_SECRET);
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb, DATASHEET_STORAGE: mockBucket },
  };
  authSuccess();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
});

describe("POST download-token (mint)", () => {
  it("returns 401 for an unauthenticated request", async () => {
    authFailure();
    const res = await mintPOST(mintReq(), { params: Promise.resolve({ documentId: "doc-mirror-1" }) });
    expect(res.status).toBe(401);
  });

  it("returns 404 for an unknown document", async () => {
    mockGetDocumentById.mockResolvedValue(null);
    const res = await mintPOST(mintReq(), { params: Promise.resolve({ documentId: "nope" }) });
    expect(res.status).toBe(404);
  });

  it("returns source_url and NO token for a link-only document", async () => {
    mockGetDocumentById.mockResolvedValue(linkOnlyDoc);
    const res = await mintPOST(mintReq(), { params: Promise.resolve({ documentId: "doc-link-1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toEqual({ source_url: "https://example.com/sr100.pdf" });
    expect(body.result.token).toBeUndefined();
  });

  it("returns a token + expires_at for a mirrored document", async () => {
    mockGetDocumentById.mockResolvedValue(mirroredDoc);
    const res = await mintPOST(mintReq(), { params: Promise.resolve({ documentId: "doc-mirror-1" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.result.token).toBe("string");
    expect(typeof body.result.expires_at).toBe("number");
    expect(verifyDocumentToken(body.result.token)).toMatchObject({ documentId: "doc-mirror-1" });
  });
});

describe("GET download/[token] (redeem)", () => {
  it("streams the bytes with correct Content-Type/Disposition/Length for a valid token", async () => {
    mockGetDocumentById.mockResolvedValue(mirroredDoc);
    mockBucket.get.mockResolvedValue({ key: "objects/abc123", size: 2048, body: bodyOf("PDFBYTES") });
    const token = generateDocumentToken("doc-mirror-1");
    const res = await downloadGET(downloadReq(), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="EverExceed_SR100-2_Datasheet.pdf"');
    expect(res.headers.get("Content-Length")).toBe("2048");
    expect(await res.text()).toBe("PDFBYTES");
  });

  it("returns 410 for a tampered token", async () => {
    const token = generateDocumentToken("doc-mirror-1");
    const other = token[0] === "a" ? "b" : "a";
    const res = await downloadGET(downloadReq(), { params: Promise.resolve({ token: other + token.slice(1) }) });
    expect(res.status).toBe(410);
  });

  it("returns 410 for an expired token", async () => {
    const token = generateDocumentToken("doc-mirror-1", -10);
    const res = await downloadGET(downloadReq(), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(410);
  });

  it("returns 404 for a valid token whose document was deleted", async () => {
    mockGetDocumentById.mockResolvedValue(null);
    const token = generateDocumentToken("doc-mirror-1");
    const res = await downloadGET(downloadReq(), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(404);
  });

  it("sanitizes a hostile title against Content-Disposition header injection", async () => {
    const hostileDoc: BatteryDocumentRow = {
      ...mirroredDoc,
      title: 'evil"\r\nSet-Cookie: x=1; filename="pwn',
    };
    mockGetDocumentById.mockResolvedValue(hostileDoc);
    mockBucket.get.mockResolvedValue({ key: "objects/abc123", size: 1, body: bodyOf("X") });
    const token = generateDocumentToken("doc-mirror-1");
    const res = await downloadGET(downloadReq(), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(200);
    const cd = res.headers.get("Content-Disposition") ?? "";
    expect(cd).not.toMatch(/[\r\n]/); // no header-break injection
    expect((cd.match(/"/g) ?? []).length).toBe(2); // exactly the wrapping quotes
    expect(cd).not.toContain('"pwn'); // the injected trailing quote is stripped
  });
});
