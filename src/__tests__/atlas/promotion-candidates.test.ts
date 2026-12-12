/**
 * EBATT-317 Sprint 5 — pure builders (promotion-candidates.ts).
 *
 * Unit-tests the three side-effect-free builders without the route or a DB. The
 * CRITICAL coverage is §3.C (R1): a battery-scoped document row must carry the
 * NON-NULL placeholder battery_id 0 and a manufacturer-level row must carry null —
 * the writer discriminates purely on `battery_id === null`, so getting this wrong
 * silently misroutes every battery-scoped doc.
 */
import { describe, it, expect } from "vitest";
import {
  buildMirrorCandidates,
  buildPromotionInput,
  toBatteryDocumentRows,
  type PromotionInputArgs,
} from "@/lib/atlas/promotion-candidates";
import type { MirrorCandidate, MirrorSuccess } from "@/lib/atlas/document-mirror";
import type { PromotionCertRow, AtlasPromotionProduct } from "@/lib/atlas/promotion-product-queries";
import type { CurationRow } from "@/lib/atlas/curation-schemas";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";

function product(overrides: Partial<AtlasPromotionProduct> = {}): AtlasPromotionProduct {
  return {
    manufacturer_id: "atlas-m1",
    model_number: "SBS-190F",
    chemistry: "lifepo4",
    application_type: "telecom_dc",
    voltage_nominal: 48,
    capacity_ah: 190,
    source_url: "https://cdn.example.com/datasheet.pdf",
    ...overrides,
  };
}

function cert(overrides: Partial<PromotionCertRow> = {}): PromotionCertRow {
  return {
    certificate_id: "cert-1",
    product_id: "atlas-p1",
    cert_type: "ul_9540",
    issuer: "TUV",
    issued_date: "2025-01-01",
    expires_date: null,
    document_url: "https://cdn.example.com/cert.pdf",
    citation_id: "cit-1",
    citation_source_url: null,
    ...overrides,
  };
}

function success(candidate: MirrorCandidate, over: Partial<MirrorSuccess> = {}): MirrorSuccess {
  return { candidate, r2Key: null, sha256: null, sizeBytes: null, mimeType: null, ...over };
}

function mcand(overrides: Partial<MirrorCandidate> = {}): MirrorCandidate {
  return {
    ref: "cert-1", mode: "link_only", url: "https://x/c.pdf", documentType: "compliance_cert",
    certStandard: "ul_9540", title: null, issuer: "TUV", issuedDate: null, expiresDate: null,
    atlasCertificateId: "cert-1", atlasCitationId: "cit-1", scope: "battery", ...overrides,
  };
}

describe("buildMirrorCandidates", () => {
  it("maps product_datasheet to a battery-scoped datasheet candidate", () => {
    const res = buildMirrorCandidates(product(), [], [{ ref: "product_datasheet", mode: "mirror" }]);
    expect("candidates" in res).toBe(true);
    if (!("candidates" in res)) return;
    expect(res.candidates[0]).toMatchObject({
      documentType: "datasheet", certStandard: null, scope: "battery",
      url: "https://cdn.example.com/datasheet.pdf",
    });
  });

  it("400s product_datasheet when the product has no source_url", () => {
    const res = buildMirrorCandidates(product({ source_url: null }), [], [
      { ref: "product_datasheet", mode: "mirror" },
    ]);
    expect(res).toEqual({ badRequest: "product has no datasheet URL to mirror/link" });
  });

  it("maps a compliance cert_type to compliance_cert with cert_standard = the value", () => {
    const res = buildMirrorCandidates(product(), [cert({ cert_type: "iec_62619" })], [
      { ref: "cert-1", mode: "mirror" },
    ]);
    if (!("candidates" in res)) throw new Error("expected candidates");
    expect(res.candidates[0]).toMatchObject({ documentType: "compliance_cert", certStandard: "iec_62619" });
  });

  it("maps a non-compliance cert_type to its own document_type with null cert_standard", () => {
    const res = buildMirrorCandidates(product(), [cert({ cert_type: "brochure" })], [
      { ref: "cert-1", mode: "link_only" },
    ]);
    if (!("candidates" in res)) throw new Error("expected candidates");
    expect(res.candidates[0]).toMatchObject({ documentType: "brochure", certStandard: null });
  });

  it("resolves url = document_url ?? citation_source_url", () => {
    const res = buildMirrorCandidates(
      product(),
      [cert({ document_url: null, citation_source_url: "https://x/from-citation.pdf" })],
      [{ ref: "cert-1", mode: "link_only" }],
    );
    if (!("candidates" in res)) throw new Error("expected candidates");
    expect(res.candidates[0].url).toBe("https://x/from-citation.pdf");
  });

  it("400s an unknown cert ref and a cert with no resolvable URL", () => {
    expect(buildMirrorCandidates(product(), [], [{ ref: "ghost", mode: "mirror" }])).toEqual({
      badRequest: "unknown certificate ref for this product: ghost",
    });
    const noUrl = buildMirrorCandidates(
      product(),
      [cert({ document_url: null, citation_source_url: null })],
      [{ ref: "cert-1", mode: "mirror" }],
    );
    expect(noUrl).toEqual({ badRequest: "certificate has no resolvable URL: cert-1" });
  });

  it("scopes a manufacturer-level cert (product_id NULL) to scope=manufacturer", () => {
    const res = buildMirrorCandidates(product(), [cert({ product_id: null })], [
      { ref: "cert-1", mode: "link_only" },
    ]);
    if (!("candidates" in res)) throw new Error("expected candidates");
    expect(res.candidates[0].scope).toBe("manufacturer");
  });
});

describe("toBatteryDocumentRows (§3.C battery_id placeholder discipline, R1)", () => {
  it("battery-scoped row gets non-null placeholder 0, manufacturer-level gets null", () => {
    const rows = toBatteryDocumentRows(
      [
        success(mcand({ scope: "battery" })),
        success(mcand({ ref: "cert-2", scope: "manufacturer" })),
      ],
      { manufacturerId: 9, tenantId: "ebatt" },
    );
    expect(rows[0].battery_id).toBe(0);
    expect(rows[1].battery_id).toBeNull();
  });

  it("carries r2/mirror fields, keeps source_url, stamps manufacturer + tenant", () => {
    const rows = toBatteryDocumentRows(
      [success(mcand({ url: "https://x/c.pdf" }), { r2Key: "objects/ab", sha256: "a".repeat(64), sizeBytes: 10, mimeType: "application/pdf" })],
      { manufacturerId: 9, tenantId: "ebatt" },
    );
    expect(rows[0]).toMatchObject({
      manufacturer_id: 9, tenant_id: "ebatt", source_url: "https://x/c.pdf",
      r2_key: "objects/ab", sha256: "a".repeat(64), size_bytes: 10, mime_type: "application/pdf",
    });
    expect(typeof rows[0].id).toBe("string");
    expect(Number.isInteger(rows[0].created_at)).toBe(true);
  });
});

function curation(overrides: Partial<CurationRow> = {}): CurationRow {
  return {
    atlas_product_id: "atlas-p1",
    cell_count: 15,
    length_mm: 500,
    width_mm: 200,
    height_mm: 300,
    weight_kg: 60,
    design_life_years: 10,
    product_range: "SBS",
    corrected_nominal_voltage: 48,
    corrected_capacity_ah: 190,
    chemistry_mapped: "LiFePO4",
    chemistry_confirmed: true,
    updated_by: "u1",
    updated_at: "2026-07-16T00:00:00Z",
    ...overrides,
  } as CurationRow;
}

function readiness(overrides: Partial<ProductReadiness> = {}): ProductReadiness {
  return {
    specs_complete: true,
    missing_fields: [],
    chemistry_status: "confirmed",
    chemistry_mapped: "LiFePO4",
    discharge_row_count: 3,
    discharge_anchor_480_missing: false,
    ...overrides,
  };
}

function inputArgs(overrides: Partial<PromotionInputArgs> = {}): PromotionInputArgs {
  return {
    product: product(),
    curation: curation(),
    readiness: readiness(),
    dischargeRates: [
      { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
      { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 80 },
      { end_voltage_vpc: 1.85, duration_minutes: 240, amps: 50 },
    ],
    documentRows: [],
    mirrored: [],
    existing: null,
    manufacturerId: 9,
    atlasManufacturerId: "atlas-m1",
    atlasProductId: "atlas-p1",
    tenantId: "ebatt",
    notes: null,
    promotedBy: "u1",
    promotedByEmail: "u1@ebatt.ai",
    promotedAt: "2026-07-16T00:00:00Z",
    promotionId: "promo-1",
    stageFlipResult: "pending",
    ...overrides,
  };
}

describe("buildPromotionInput", () => {
  it("resolves spec values corrected_* (curation) ?? atlas and pins tenant + chemistry", () => {
    const input = buildPromotionInput(inputArgs());
    expect(input).toMatchObject({
      tenantId: "ebatt", manufacturerId: 9, modelName: "SBS-190F", chemistry: "LiFePO4",
      nominalVoltage: 48, cellCount: 15, nominalCapacityAh: 190,
      lengthMm: 500, widthMm: 200, heightMm: 300, weightKg: 60,
      sourceAtlasProductId: "atlas-p1",
    });
    expect(input.promotion.discharge_rows_copied).toBe(3);
  });

  it("falls back to the atlas voltage/capacity when curation has no correction", () => {
    const input = buildPromotionInput(
      inputArgs({
        curation: curation({ corrected_nominal_voltage: undefined, corrected_capacity_ah: undefined }),
        product: product({ voltage_nominal: 12, capacity_ah: 100 }),
      }),
    );
    expect(input.nominalVoltage).toBe(12);
    expect(input.nominalCapacityAh).toBe(100);
  });

  it("counts documents_mirrored vs documents_linked on r2Key presence", () => {
    const input = buildPromotionInput(
      inputArgs({
        mirrored: [
          success(mcand(), { r2Key: "objects/x" }), // mirrored
          success(mcand({ ref: "c2" })), // link-only (r2Key null)
        ],
      }),
    );
    expect(input.promotion.documents_mirrored).toBe(1);
    expect(input.promotion.documents_linked).toBe(1);
  });

  it("snapshots prior_values_json only when overwriting an existing battery", () => {
    expect(buildPromotionInput(inputArgs()).promotion.prior_values_json).toBeNull();
    const over = buildPromotionInput(
      inputArgs({ existing: { id: 42, row: { id: 42, model_name: "SBS-190F" }, discharge_row_count: 2 } }),
    );
    expect(over.promotion.prior_values_json).not.toBeNull();
    expect(JSON.parse(over.promotion.prior_values_json as string)).toMatchObject({
      discharge_row_count: 2,
    });
  });

  it("throws when a required spec field is unexpectedly null after the gate", () => {
    expect(() =>
      buildPromotionInput(inputArgs({ curation: curation({ cell_count: undefined }) })),
    ).toThrow(/cell_count/);
    expect(() =>
      buildPromotionInput(inputArgs({ readiness: readiness({ chemistry_mapped: null }) })),
    ).toThrow(/chemistry_mapped/);
  });
});
