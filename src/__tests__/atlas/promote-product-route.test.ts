/**
 * EBATT-317 Sprint 5 — tests for POST /api/v1/admin/atlas/promote-product.
 * Mocks auth + the query/mirror/writer/flip/KV boundary but runs the REAL gates,
 * readiness, and builders so the check-order matrix, the 409 codes, and the §3.C
 * battery_id placeholder discipline (R1) are meaningfully asserted. Harness per
 * curation-route.test.ts. Distinct userId per test so the 10/hr rate map never bleeds.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { UNSUPPORTED_CHEMISTRY_MESSAGE } from "@/lib/atlas/promotion-readiness";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
}));
const mockGetProduct = vi.fn();
const mockGetManufacturer = vi.fn();
const mockGetCerts = vi.fn();
const mockGetExisting = vi.fn();
vi.mock("@/lib/atlas/promotion-product-queries", () => ({
  getAtlasProductForPromotion: (...a: unknown[]) => mockGetProduct(...a),
  getManufacturerForPromotion: (...a: unknown[]) => mockGetManufacturer(...a),
  getProductPromotionCerts: (...a: unknown[]) => mockGetCerts(...a),
  getExistingCatalogBattery: (...a: unknown[]) => mockGetExisting(...a),
}));
const mockGetCuration = vi.fn();
const mockGetRates = vi.fn();
vi.mock("@/lib/atlas/curation-queries", () => ({
  getCuration: (...a: unknown[]) => mockGetCuration(...a),
  getProductDischargeRates: (...a: unknown[]) => mockGetRates(...a),
}));
const mockUpsertManufacturer = vi.fn();
vi.mock("@/lib/batteries/queries", () => ({
  upsertManufacturer: (...a: unknown[]) => mockUpsertManufacturer(...a),
}));
const mockMirror = vi.fn();
vi.mock("@/lib/atlas/document-mirror", () => ({
  mirrorDocuments: (...a: unknown[]) => mockMirror(...a),
}));
const mockExecuteBatch = vi.fn();
vi.mock("@/lib/atlas/promotion-writer", () => ({
  executePromotionBatch: (...a: unknown[]) => mockExecuteBatch(...a),
}));
const mockPromoteMfr = vi.fn();
vi.mock("@/lib/atlas/promote-client", () => ({
  promoteManufacturer: (...a: unknown[]) => mockPromoteMfr(...a),
}));
const mockUpdateFlip = vi.fn();
vi.mock("@/lib/atlas/promotion-queries", () => ({
  updatePromotionStageFlipResult: (...a: unknown[]) => mockUpdateFlip(...a),
}));
const mockBump = vi.fn();
vi.mock("@/lib/ai/cache", () => ({
  bumpCatalogVersion: (...a: unknown[]) => mockBump(...a),
}));
const mockDb = {};
const PID = "atlas-p1";

/** The neutral ActorContext shape built in src/__tests__/authorization.test.ts:20-28. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

function authSuccess(role: string, userId: string) {
  return {
    success: true,
    context: { authMethod: "session", userId, email: `${userId}@ebatt.ai`, tenantId: "ebatt", role, rateLimitTier: "free", actor: OPERATOR_ACTOR },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function baseProduct(over: Record<string, unknown> = {}) {
  return {
    manufacturer_id: "atlas-m1", model_number: "SBS-190F", chemistry: "lifepo4",
    application_type: "telecom_dc", voltage_nominal: 48, capacity_ah: 190,
    source_url: "https://cdn.example.com/ds.pdf", ...over,
  };
}
function baseManufacturer(over: Record<string, unknown> = {}) {
  return {
    manufacturer_id: "atlas-m1", name: "Vendor", country: "DE", web_url: "https://v.example",
    atlas_stage: "under_review", source_balance_satisfied: 1, ...over,
  };
}
function fullCuration(over: Record<string, unknown> = {}) {
  return {
    atlas_product_id: PID, cell_count: 15, length_mm: 500, width_mm: 200, height_mm: 300,
    weight_kg: 60, design_life_years: 10, product_range: "SBS",
    corrected_nominal_voltage: 48, corrected_capacity_ah: 190,
    chemistry_mapped: "LiFePO4", chemistry_confirmed: true, updated_by: "u1",
    updated_at: "2026-07-16T00:00:00Z", ...over,
  };
}
const batteryCert = {
  certificate_id: "cert-b", product_id: PID, cert_type: "ul_9540", issuer: "TUV",
  issued_date: null, expires_date: null, document_url: "https://x/b.pdf", citation_id: null, citation_source_url: null,
};
const mfrCert = { ...batteryCert, certificate_id: "cert-m", product_id: null, document_url: "https://x/m.pdf" };
const RATE = { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 };

function happy(userId: string): void {
  mockAuth.mockResolvedValue(authSuccess("super_admin", userId));
  mockGetProduct.mockResolvedValue(baseProduct());
  mockGetManufacturer.mockResolvedValue(baseManufacturer());
  mockGetCuration.mockResolvedValue(fullCuration());
  mockGetRates.mockResolvedValue([RATE, RATE, RATE]);
  mockUpsertManufacturer.mockResolvedValue(9);
  mockGetExisting.mockResolvedValue(null);
  mockGetCerts.mockResolvedValue([batteryCert, mfrCert]);
  mockMirror.mockImplementation(async (_b: unknown, cands: Array<Record<string, unknown>>) => ({
    ok: cands.map((c) => ({ candidate: c, r2Key: null, sha256: null, sizeBytes: null, mimeType: null })),
    failed: [],
  }));
  mockExecuteBatch.mockResolvedValue({ batteryId: 42 });
  mockPromoteMfr.mockResolvedValue({ ok: true, flipped: true, composite: null, errors: [] });
  mockUpdateFlip.mockResolvedValue(undefined);
  mockBump.mockResolvedValue(1);
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb, DATASHEET_STORAGE: {}, AI_CACHE: {} },
  };
});
afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.clearAllMocks();
});

async function callPromote(body: unknown): Promise<Response> {
  const mod = await import("@/app/api/v1/admin/atlas/promote-product/route");
  const req = new NextRequest("https://ebatt.ai/api/v1/admin/atlas/promote-product", {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return mod.POST(req);
}

const req = (over: Record<string, unknown> = {}) => ({ atlasProductId: PID, documents: [], ...over });

describe("POST /api/v1/admin/atlas/promote-product", () => {
  it("503 when the DB or the R2 bucket binding is absent", async () => {
    delete (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")];
    expect((await callPromote(req())).status).toBe(503); // no context/DB
    (globalThis as Record<string | symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
      env: { DB: mockDb, AI_CACHE: {} }, // DB present, bucket missing
    };
    expect((await callPromote(req())).status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });
  it("401 for an unauthenticated caller", async () => {
    mockAuth.mockResolvedValue({ success: false, status: 401, error: "Authentication required" });
    expect((await callPromote(req())).status).toBe(401);
    expect(mockGetProduct).not.toHaveBeenCalled();
  });
  it("403 for an admin (non-super) role and reaches neither load nor write", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", "admin-1"));
    const res = await callPromote(req());
    expect(res.status).toBe(403);
    expect(mockGetProduct).not.toHaveBeenCalled();
    expect(mockExecuteBatch).not.toHaveBeenCalled();
  });
  it("403 for a super_admin outside the operator organisation, before any load or write", async () => {
    const base = authSuccess("super_admin", "nonop-user");
    mockAuth.mockResolvedValue({
      ...base,
      context: { ...base.context, actor: { ...OPERATOR_ACTOR, isOperatorStaff: false } },
    });
    const res = await callPromote(req());
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockGetProduct).not.toHaveBeenCalled();
    expect(mockExecuteBatch).not.toHaveBeenCalled();
  });
  it("429 after 10 promotions in the window for one user", async () => {
    happy("rl-user");
    mockGetProduct.mockResolvedValue(null); // 404 fast path — still consumes a token
    for (let i = 0; i < 10; i++) expect((await callPromote(req())).status).toBe(404);
    expect((await callPromote(req())).status).toBe(429);
  });
  it("400 on a Zod violation (bad document mode) without loading the product", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "zod-user"));
    const res = await callPromote({ atlasProductId: PID, documents: [{ ref: "x", mode: "nope" }] });
    expect(res.status).toBe(400);
    expect(mockGetProduct).not.toHaveBeenCalled();
  });
  it("404 for an unknown product and never writes", async () => {
    happy("p404-user");
    mockGetProduct.mockResolvedValue(null);
    const res = await callPromote(req());
    expect(res.status).toBe(404);
    expect(mockExecuteBatch).not.toHaveBeenCalled();
  });

  async function expectGate(userId: string, code: string, message?: string) {
    const res = await callPromote(req());
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details.code).toBe(code);
    if (message) expect(data.error.message).toBe(message);
    expect(mockExecuteBatch).not.toHaveBeenCalled();
    expect(mockBump).not.toHaveBeenCalled();
  }

  it("409 chemistry_unsupported with the exact reviewer message", async () => {
    happy("g1");
    mockGetProduct.mockResolvedValue(baseProduct({ chemistry: "nmc" }));
    await expectGate("g1", "chemistry_unsupported", UNSUPPORTED_CHEMISTRY_MESSAGE);
  });
  it("409 chemistry_unconfirmed when the mapping is not confirmed", async () => {
    happy("g2");
    mockGetCuration.mockResolvedValue(fullCuration({ chemistry_confirmed: false }));
    await expectGate("g2", "chemistry_unconfirmed");
  });
  it("409 specs_incomplete names the missing fields", async () => {
    happy("g3");
    mockGetCuration.mockResolvedValue(fullCuration({ cell_count: undefined }));
    const res = await callPromote(req());
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details.code).toBe("specs_incomplete");
    expect(data.error.details.missing_fields).toContain("cell_count");
  });
  it("409 exists_no_overwrite when a catalog row exists and overwrite is false", async () => {
    happy("g4");
    mockGetExisting.mockResolvedValue({ id: 42, row: { id: 42 }, discharge_row_count: 2 });
    await expectGate("g4", "exists_no_overwrite");
  });
  it("409 source_balance for an unapproved manufacturer with source_balance 0", async () => {
    happy("g5");
    mockGetManufacturer.mockResolvedValue(baseManufacturer({ source_balance_satisfied: 0 }));
    await expectGate("g5", "source_balance");
  });
  it("409 discharge_series_synthetic for a C/t series (EBATT-764, #833), before upsertManufacturer", async () => {
    happy("syn-user");
    // DERIVED: 100 Ah delivered at every duration, DR-SYN-001's `derived` verdict.
    mockGetRates.mockResolvedValue([
      { end_voltage_vpc: 1.8, duration_minutes: 60, amps: 100 },
      { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 50 },
      { end_voltage_vpc: 1.8, duration_minutes: 240, amps: 25 },
      { end_voltage_vpc: 1.8, duration_minutes: 480, amps: 12.5 },
    ]);
    const res = await callPromote(req());
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details.code).toBe("discharge_series_synthetic");
    expect(data.error.message).toContain("DR-SYN-001");
    expect(mockUpsertManufacturer).not.toHaveBeenCalled();
    expect(mockExecuteBatch).not.toHaveBeenCalled();
    expect(mockMirror).not.toHaveBeenCalled();
  });
  it("400 for an unknown certificate ref before mirroring", async () => {
    happy("cert-user");
    mockGetCerts.mockResolvedValue([]);
    const res = await callPromote(req({ documents: [{ ref: "ghost", mode: "link_only" }] }));
    expect(res.status).toBe(400);
    expect(mockMirror).not.toHaveBeenCalled();
  });
  it("400 when product_datasheet is requested but the product has no source_url", async () => {
    happy("ds-user");
    mockGetProduct.mockResolvedValue(baseProduct({ source_url: null }));
    const res = await callPromote(req({ documents: [{ ref: "product_datasheet", mode: "mirror" }] }));
    expect(res.status).toBe(400);
    expect(mockMirror).not.toHaveBeenCalled();
  });
  it("422 on a mirror failure, naming the ref and writing NOTHING", async () => {
    happy("mirror-user");
    mockMirror.mockResolvedValue({
      ok: [],
      failed: [{ candidate: { ref: "cert-b" }, error: "upstream status 403" }],
    });
    const res = await callPromote(req({ documents: [{ ref: "cert-b", mode: "mirror" }] }));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.error.details.failed[0].ref).toBe("cert-b");
    expect(mockExecuteBatch).not.toHaveBeenCalled();
    expect(mockBump).not.toHaveBeenCalled();
  });
  it("200 success: builds the §3.C rows (battery=0, manufacturer=null), bumps once, flips", async () => {
    happy("ok-user");
    const res = await callPromote(
      req({ documents: [{ ref: "cert-b", mode: "link_only" }, { ref: "cert-m", mode: "link_only" }] }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result).toMatchObject({
      batteryId: 42, dischargeRowsCopied: 3, documentsMirrored: 0, documentsLinked: 2,
      stageFlipResult: "flipped", overwrote: false,
    });
    // R1: the writer received a battery-scoped row (placeholder 0) and a
    // manufacturer-level row (null) — never both null.
    const rows = mockExecuteBatch.mock.calls[0][1].documents as Array<Record<string, unknown>>;
    const byId = new Map<unknown, Record<string, unknown>>(rows.map((d) => [d.atlas_certificate_id, d]));
    expect(byId.get("cert-b")?.battery_id).toBe(0);
    expect(byId.get("cert-m")?.battery_id).toBeNull();
    expect(mockBump).toHaveBeenCalledTimes(1);
    expect(mockPromoteMfr).toHaveBeenCalledTimes(1);
    expect(mockUpdateFlip).toHaveBeenCalledWith(mockDb, expect.any(String), "flipped");
  });
  it("200 with stageFlipResult 'failed: ...' when the flip client fails; still records it", async () => {
    happy("flipfail-user");
    mockPromoteMfr.mockResolvedValue({ ok: false, error: "ATLAS not configured" });
    const res = await callPromote(req({ documents: [{ ref: "cert-b", mode: "link_only" }] }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.stageFlipResult).toBe("failed: ATLAS not configured");
    expect(mockUpdateFlip).toHaveBeenCalledWith(mockDb, expect.any(String), "failed: ATLAS not configured");
    expect(mockBump).toHaveBeenCalledTimes(1);
  });
  it("200 already_approved skips the flip client and the audit UPDATE", async () => {
    happy("appr-user");
    mockGetManufacturer.mockResolvedValue(baseManufacturer({ atlas_stage: "approved" }));
    const res = await callPromote(req({ documents: [{ ref: "cert-b", mode: "link_only" }] }));
    expect(res.status).toBe(200);
    expect((await res.json()).result.stageFlipResult).toBe("already_approved");
    expect(mockPromoteMfr).not.toHaveBeenCalled();
    expect(mockUpdateFlip).not.toHaveBeenCalled();
  });
  it("200 overwrite: overwrote=true and a non-null prior_values_json reaches the writer", async () => {
    happy("ow-user");
    mockGetExisting.mockResolvedValue({ id: 42, row: { id: 42, model_name: "SBS-190F" }, discharge_row_count: 2 });
    const res = await callPromote(req({ overwriteExisting: true, documents: [{ ref: "cert-b", mode: "link_only" }] }));
    expect(res.status).toBe(200);
    expect((await res.json()).result.overwrote).toBe(true);
    const writeInput = mockExecuteBatch.mock.calls[0][1];
    expect(writeInput.promotion.prior_values_json).not.toBeNull();
  });
});

describe("POST /api/v1/admin/atlas/promote-product — EBATT-994 catalogue-rate pre-check", () => {
  const VRLA_CURATION = fullCuration({ chemistry_mapped: "VRLA", corrected_capacity_ah: 100 });

  it("test 11: should refuse a 1.9x VRLA curation with 409 before the manufacturer upsert and the batch", async () => {
    happy("ra994");
    mockGetCuration.mockResolvedValue(VRLA_CURATION);
    mockGetRates.mockResolvedValue([{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 19 }]);

    const res = await callPromote(req());

    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.details.code).toBe("catalogue_rate_exceeds_rated_capacity");
    expect(data.error.message).toContain("190.0 Ah");
    expect(data.error.message).toContain("watts per cell");
    expect(mockUpsertManufacturer).not.toHaveBeenCalled();
    expect(mockExecuteBatch).not.toHaveBeenCalled();
    expect(mockMirror).not.toHaveBeenCalled();
  });

  it("test 11: should let a 1.15x VRLA curation reach the batch", async () => {
    happy("ra994-clean");
    mockGetCuration.mockResolvedValue(VRLA_CURATION);
    mockGetRates.mockResolvedValue([{ end_voltage_vpc: 1.8, duration_minutes: 600, amps: 11.5 }]);

    const res = await callPromote(req());

    expect(res.status).toBe(200);
    expect(mockExecuteBatch).toHaveBeenCalledTimes(1);
  });
});
