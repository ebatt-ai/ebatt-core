/**
 * EBATT-239 Sprint 2 — tests for the KB confidence-inputs GET route.
 *
 * Mirrors src/__tests__/atlas/kb-ingest-route.test.ts: a fake
 * __cloudflare-context__ env + a MOCKED queryKbConfidenceInputs, with the REAL
 * verifyAtlasSharedSecret (Web Crypto, no node:crypto) exercising the auth path.
 * Covers spec §5 Sprint-2 cases #1-#6: 401 (missing header), 401 (wrong secret),
 * 503 (unset secret), 200 (populated), 404 (null), 200 (empty arrays).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { KbConfidenceInputsResult } from "@/lib/atlas/kb-confidence-inputs-types";

vi.mock("@/lib/atlas/kb-confidence-inputs-queries", () => ({
  queryKbConfidenceInputs: vi.fn(),
}));

import { queryKbConfidenceInputs } from "@/lib/atlas/kb-confidence-inputs-queries";

const mockQuery = queryKbConfidenceInputs as ReturnType<typeof vi.fn>;

const TEST_SECRET = "test-secret-32-bytes-hex-or-longer-do-not-use-in-prod";
const MFR_ID = "mfr-1";

function populatedResult(): KbConfidenceInputsResult {
  return {
    manufacturer_id: MFR_ID,
    name: "Acme Cells",
    atlas_stage: "approved",
    chemistry: "lifepo4",
    manufacturer_tier: null,
    manufacturer_years_operating: null,
    reference_projects: [
      {
        ref_project_id: "rp-1",
        project_name: "Grid Site A",
        deployment_year: 2023,
        application_type: "substation_backup",
        country: "US",
        chemistry_at_deployment: "lifepo4",
        citation: {
          citation_id: "cit-rp",
          source_url: "https://example.com/doc.pdf",
          source_class: "certifier",
          content_type: "certificate",
          retrieved_at: "2026-05-01T00:00:00Z",
          issuer_verified: true,
        },
      },
    ],
    certificates: [
      {
        certificate_id: "ct-1",
        cert_type: "ul_9540",
        issuer: "UL",
        issued_date: "2022-01-01",
        expires_date: "2027-01-01",
        third_party_witnessed: true,
        document_url: "https://example.com/cert.pdf",
        citation: null,
      },
    ],
    field_failures: [],
    verified_user_evidence: { count: 0, rating: null },
  };
}

function emptyResult(): KbConfidenceInputsResult {
  return {
    manufacturer_id: MFR_ID,
    name: "Empty Co",
    atlas_stage: "approved",
    chemistry: null,
    manufacturer_tier: null,
    manufacturer_years_operating: null,
    reference_projects: [],
    certificates: [],
    field_failures: [],
    verified_user_evidence: { count: 0, rating: null },
  };
}

function buildRequest(secret: string | null): NextRequest {
  const headers: Record<string, string> = {};
  if (secret !== null) headers["x-atlas-ingest-secret"] = secret;
  return new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas-ingest/manufacturers/${MFR_ID}/kb-confidence-inputs`,
    { method: "GET", headers },
  );
}

function buildParams(
  manufacturerId: string = MFR_ID,
): { params: Promise<{ manufacturerId: string }> } {
  return { params: Promise.resolve({ manufacturerId }) };
}

function setCloudflareEnv(overrides: Record<string, unknown> = {}): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: {
      DB: { prepare: vi.fn() },
      ATLAS_INGEST_SECRET: TEST_SECRET,
      ...overrides,
    },
  };
}

describe("GET /api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setCloudflareEnv();
  });

  it("1. missing X-Atlas-Ingest-Secret header → 401", async () => {
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest(null), buildParams());
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("2. wrong secret → 401", async () => {
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest("the-wrong-secret-entirely"), buildParams());
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("3. ATLAS_INGEST_SECRET unset → 503 (not 401)", async () => {
    setCloudflareEnv({ ATLAS_INGEST_SECRET: undefined });
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest(TEST_SECRET), buildParams());
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error.message).toMatch(/Service not configured/i);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("4. valid secret + approved manufacturer → 200 with full result shape", async () => {
    mockQuery.mockResolvedValueOnce(populatedResult());
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest(TEST_SECRET), buildParams());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.metadata.standard).toBe("EBATT-239");
    expect(data.result.manufacturer_id).toBe(MFR_ID);
    expect(data.result.atlas_stage).toBe("approved");
    expect(data.result.chemistry).toBe("lifepo4");
    expect(data.result.reference_projects).toHaveLength(1);
    expect(data.result.reference_projects[0].citation.issuer_verified).toBe(true);
    expect(data.result.certificates).toHaveLength(1);
    expect(data.result.verified_user_evidence).toEqual({ count: 0, rating: null });
    expect(mockQuery).toHaveBeenCalledWith(expect.anything(), MFR_ID);
  });

  it("5. valid secret + unknown/non-approved manufacturer (query → null) → 404", async () => {
    mockQuery.mockResolvedValueOnce(null);
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest(TEST_SECRET), buildParams("does-not-exist"));
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.message).toMatch(/not found or not approved/i);
    expect(mockQuery).toHaveBeenCalledWith(expect.anything(), "does-not-exist");
  });

  it("6. valid secret + approved manufacturer with no KB rows → 200 with empty arrays", async () => {
    mockQuery.mockResolvedValueOnce(emptyResult());
    const { GET } = await import(
      "@/app/api/v1/admin/atlas-ingest/manufacturers/[manufacturerId]/kb-confidence-inputs/route"
    );
    const res = await GET(buildRequest(TEST_SECRET), buildParams());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.reference_projects).toEqual([]);
    expect(data.result.certificates).toEqual([]);
    expect(data.result.field_failures).toEqual([]);
    expect(data.result.chemistry).toBeNull();
  });
});
