/**
 * EBATT-317 Sprint 5 — pure builders for the promote-product route.
 *
 * Three side-effect-free helpers the route composes:
 *   1. `buildMirrorCandidates` — map the request's `{ref, mode}[]` + the loaded
 *      product/certs into `MirrorCandidate[]`, per the NORMATIVE §2 document-type
 *      table; returns `{ badRequest }` for request/data errors (unknown ref, no
 *      resolvable URL) so the route can 400 (distinct from the mirror-fetch 422).
 *   2. `toBatteryDocumentRows` — map `MirrorSuccess[]` into pre-built
 *      `BatteryDocumentRow[]`, applying the CRITICAL §3.C battery_id placeholder
 *      discipline: manufacturer-level rows get `null`, battery-scoped rows get the
 *      non-null placeholder `0` (the writer's natural-key subselect overrides it —
 *      only `=== null` discriminates the two paths).
 *   3. `buildPromotionInput` — assemble the `PromotionWriteInput` for the atomic
 *      writer, resolving spec values `corrected_* (curation) ?? atlas`.
 *
 * Zero runtime imports (every import is type-only) — a pure leaf, unit-tested
 * without the route or a DB.
 */
import type { MirrorCandidate, MirrorSuccess } from "./document-mirror";
import type { BatteryDocumentRow } from "@/lib/batteries/document-schemas";
import type { PromotionWriteInput } from "./promotion-writer";
import type { PromotionRow } from "./promotion-queries";
import type {
  AtlasPromotionProduct,
  ExistingCatalogBattery,
  PromotionCertRow,
} from "./promotion-product-queries";
import type { CurationRow } from "./curation-schemas";
import type { ProductReadiness } from "./promotion-readiness";

/** The literal ref that selects the product's own datasheet (§2 mapping table). */
export const PRODUCT_DATASHEET_REF = "product_datasheet";

/** The 10 atlas cert_types that map to `compliance_cert` (cert_standard = the value). */
const COMPLIANCE_CERT_TYPES: ReadonlySet<string> = new Set([
  "ul_9540", "ul_9540a", "ul_1973", "iec_62619", "iec_62620",
  "iec_62133", "un_38_3", "nfpa_855_compliance", "ce", "rcm",
]);

type RequestedDocument = { ref: string; mode: "mirror" | "link_only" };
export type CandidateResult =
  | { candidates: MirrorCandidate[] }
  | { badRequest: string };

/** Map one non-datasheet ref (an atlas certificate_id) to a MirrorCandidate. */
function certCandidate(
  cert: PromotionCertRow,
  ref: string,
  mode: RequestedDocument["mode"],
): MirrorCandidate | { badRequest: string } {
  const url = cert.document_url ?? cert.citation_source_url;
  if (url === null || url === undefined) {
    return { badRequest: `certificate has no resolvable URL: ${ref}` };
  }
  const isCompliance = COMPLIANCE_CERT_TYPES.has(cert.cert_type);
  return {
    ref,
    mode,
    url,
    documentType: isCompliance ? "compliance_cert" : cert.cert_type,
    certStandard: isCompliance ? cert.cert_type : null,
    title: null,
    issuer: cert.issuer,
    issuedDate: cert.issued_date,
    expiresDate: cert.expires_date,
    atlasCertificateId: cert.certificate_id,
    atlasCitationId: cert.citation_id,
    scope: cert.product_id === null ? "manufacturer" : "battery",
  };
}

/**
 * Build the `MirrorCandidate[]` for the requested documents. A `product_datasheet`
 * ref resolves to `product.source_url` (400 if null); any other ref is an atlas
 * certificate_id looked up in `certs` (400 if unknown or no resolvable URL).
 */
export function buildMirrorCandidates(
  product: AtlasPromotionProduct,
  certs: PromotionCertRow[],
  requested: RequestedDocument[],
): CandidateResult {
  const byId = new Map(certs.map((c) => [c.certificate_id, c]));
  const candidates: MirrorCandidate[] = [];
  for (const { ref, mode } of requested) {
    if (ref === PRODUCT_DATASHEET_REF) {
      if (product.source_url === null) {
        return { badRequest: "product has no datasheet URL to mirror/link" };
      }
      candidates.push({
        ref, mode, url: product.source_url, documentType: "datasheet",
        certStandard: null, title: null, issuer: null, issuedDate: null,
        expiresDate: null, atlasCertificateId: null, atlasCitationId: null,
        scope: "battery",
      });
      continue;
    }
    const cert = byId.get(ref);
    if (!cert) return { badRequest: `unknown certificate ref for this product: ${ref}` };
    const built = certCandidate(cert, ref, mode);
    if ("badRequest" in built) return built;
    candidates.push(built);
  }
  return { candidates };
}

/**
 * Map mirror outcomes to pre-built `battery_documents` rows. §3.C: battery-scoped
 * rows carry the non-null placeholder `battery_id = 0` (the writer resolves the
 * real id via subselect); manufacturer-level rows carry `null` (routed through the
 * INSERT-OR-IGNORE factory + partial-unique dedup). `source_url` is always kept.
 */
export function toBatteryDocumentRows(
  ok: MirrorSuccess[],
  ctx: { manufacturerId: number; tenantId: string },
): BatteryDocumentRow[] {
  const createdAt = Math.floor(Date.now() / 1000);
  return ok.map((m) => {
    const c = m.candidate;
    return {
      id: crypto.randomUUID(),
      manufacturer_id: ctx.manufacturerId,
      battery_id: c.scope === "manufacturer" ? null : 0,
      // Always a valid DOCUMENT_TYPES member: `datasheet` | `compliance_cert` |
      // one of the 7 doc cert_types (verified to cover the atlas taxonomy, no
      // CHECK-constraint 500). `documentType` is typed `string` on MirrorCandidate.
      document_type: c.documentType as BatteryDocumentRow["document_type"],
      cert_standard: c.certStandard,
      title: c.title,
      issuer: c.issuer,
      issued_date: c.issuedDate,
      expires_date: c.expiresDate,
      source_url: c.url,
      atlas_certificate_id: c.atlasCertificateId,
      atlas_citation_id: c.atlasCitationId,
      r2_key: m.r2Key,
      sha256: m.sha256,
      size_bytes: m.sizeBytes,
      mime_type: m.mimeType,
      tenant_id: ctx.tenantId,
      created_at: createdAt,
    };
  });
}

/** Resolve a required numeric spec field (curation override ?? atlas); throw if
 *  unexpectedly null AFTER the gates confirmed specs_complete (→ route 500, not a
 *  silent bad write). */
function requireNum(value: number | null | undefined, field: string): number {
  if (value === null || value === undefined) {
    throw new Error(`promote: unexpected null ${field} after gate passed`);
  }
  return value;
}

/** Inputs for `buildPromotionInput` — the loaded/derived context after gates pass. */
export interface PromotionInputArgs {
  product: AtlasPromotionProduct;
  curation: CurationRow | null;
  readiness: ProductReadiness;
  dischargeRates: PromotionWriteInput["dischargeRates"];
  documentRows: BatteryDocumentRow[];
  mirrored: MirrorSuccess[];
  existing: ExistingCatalogBattery | null;
  manufacturerId: number; // core numeric
  atlasManufacturerId: string; // atlas TEXT
  atlasProductId: string;
  tenantId: string; // ALWAYS DEFAULT_TENANT_ID — pinned by the route
  notes: string | null;
  promotedBy: string;
  promotedByEmail: string;
  promotedAt: string;
  promotionId: string;
  stageFlipResult: string; // provisional at batch-build time (§3.D)
}

/**
 * Assemble the `PromotionWriteInput` for the atomic writer. Spec columns resolve
 * `corrected_* (curation) ?? atlas`; chemistry is the gate-confirmed mapped value.
 * `documents_mirrored`/`_linked` split on whether an R2 key was written.
 */
export function buildPromotionInput(args: PromotionInputArgs): PromotionWriteInput {
  const { product, curation, readiness, existing } = args;
  const chemistry = readiness.chemistry_mapped;
  if (chemistry === null) {
    throw new Error("promote: unexpected null chemistry_mapped after gate passed");
  }
  const documentsMirrored = args.mirrored.filter((m) => m.r2Key !== null).length;
  const documentsLinked = args.mirrored.length - documentsMirrored;
  const promotion: Omit<PromotionRow, "battery_id"> = {
    id: args.promotionId,
    atlas_product_id: args.atlasProductId,
    atlas_manufacturer_id: args.atlasManufacturerId,
    promoted_by: args.promotedBy,
    promoted_by_email: args.promotedByEmail,
    promoted_at: args.promotedAt,
    chemistry_mapped: chemistry,
    discharge_rows_copied: args.dischargeRates.length,
    documents_mirrored: documentsMirrored,
    documents_linked: documentsLinked,
    stage_flip_result: args.stageFlipResult,
    prior_values_json: existing
      ? JSON.stringify({
          battery: existing.row,
          discharge_row_count: existing.discharge_row_count,
        })
      : null,
    notes: args.notes,
  };
  return {
    tenantId: args.tenantId,
    manufacturerId: args.manufacturerId,
    modelName: product.model_number,
    chemistry,
    nominalVoltage: requireNum(
      curation?.corrected_nominal_voltage ?? product.voltage_nominal,
      "nominal_voltage",
    ),
    cellCount: requireNum(curation?.cell_count, "cell_count"),
    nominalCapacityAh: requireNum(
      curation?.corrected_capacity_ah ?? product.capacity_ah,
      "nominal_capacity_ah",
    ),
    weightKg: curation?.weight_kg ?? null,
    lengthMm: requireNum(curation?.length_mm, "length_mm"),
    widthMm: requireNum(curation?.width_mm, "width_mm"),
    heightMm: requireNum(curation?.height_mm, "height_mm"),
    designLifeYears: curation?.design_life_years ?? null,
    productRange: curation?.product_range ?? null,
    sourceAtlasProductId: args.atlasProductId,
    dischargeRates: args.dischargeRates,
    documents: args.documentRows,
    promotion,
  };
}
