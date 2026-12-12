// src/lib/atlas/kb-confidence-inputs-queries.ts (EBATT-239, Sprint 1)
// Reader of the EBATT-236 atlas_* tables for the Atlas RAG confidence inputs.
// Parameterized D1 reads only — never string-concat into SQL.
// The PRD §7 #1 hard block is enforced twice: the SQL `WHERE atlas_stage = ?`
// bound to APPROVED_STAGE, AND a post-query assertion that drops + logs any row
// whose atlas_stage !== 'approved' (defence-in-depth; mirrors recommendation-queries.ts).
import type { D1Database } from "@/lib/cloudflare-types";
import { APPROVED_STAGE } from "@/lib/atlas/recommendation-types";
import { getManufacturerCuration } from "./manufacturer-curation-queries";
import type {
  KbConfidenceInputsResult,
  KbCitationDto,
  KbReferenceProjectDto,
  KbCertificateDto,
  KbFieldFailureDto,
} from "./kb-confidence-inputs-types";

interface MfrRow {
  manufacturer_id: string;
  name: string;
  atlas_stage: string;
}

interface ChemRow {
  chemistry: string;
}

// The six atlas_citations columns selected by every LEFT JOIN below. All are
// nullable here because a LEFT JOIN miss (NULL citation_id) yields NULL for each.
interface CitationCols {
  citation_id: string | null;
  source_url: string | null;
  source_class: string | null;
  content_type: string | null;
  retrieved_at: string | null;
  issuer_verified: number | null;
}

interface RefProjectRow extends CitationCols {
  ref_project_id: string;
  project_name: string;
  deployment_year: number;
  application_type: string;
  country: string | null;
  chemistry_at_deployment: string;
}

interface CertificateRow extends CitationCols {
  certificate_id: string;
  cert_type: string;
  issuer: string;
  issued_date: string | null;
  expires_date: string | null;
  third_party_witnessed: number;
  document_url: string | null;
}

interface IncidentRow extends CitationCols {
  incident_id: string;
  severity: "catastrophic" | "major" | "minor";
  incident_date: string;
  country: string | null;
  description: string | null;
}

/**
 * Maps the joined atlas_citations columns to a KbCitationDto, or null on a
 * LEFT JOIN miss (NULL citation_id / source_url). INTEGER issuer_verified is
 * coerced to boolean via `=== 1`.
 */
function rowToCitation(r: CitationCols): KbCitationDto | null {
  if (!r.citation_id || !r.source_url) return null;
  return {
    citation_id: r.citation_id,
    source_url: r.source_url,
    source_class: r.source_class ?? "",
    content_type: r.content_type ?? "",
    retrieved_at: r.retrieved_at ?? "",
    issuer_verified: r.issuer_verified === 1,
  };
}

/**
 * Reads one APPROVED manufacturer's KB confidence inputs from the atlas_* tables.
 * HARD BLOCK (PRD §7 #1): SQL `WHERE atlas_stage = ?` bound to APPROVED_STAGE, AND a
 * post-query assertion drops + logs (atlas_kb_confidence_unapproved_leak) any row
 * whose atlas_stage !== 'approved'.
 * Returns null when the manufacturer is unknown or not approved (route → 404).
 */
export async function queryKbConfidenceInputs(
  db: D1Database,
  manufacturerId: string,
): Promise<KbConfidenceInputsResult | null> {
  const mfr = await db
    .prepare(
      `SELECT manufacturer_id, name, atlas_stage FROM atlas_manufacturers
        WHERE manufacturer_id = ? AND atlas_stage = ?`,
    )
    .bind(manufacturerId, APPROVED_STAGE)
    .first<MfrRow>();

  // Hard block (defence-in-depth): the SQL WHERE can never emit a non-approved
  // row, but if one ever leaks, drop + log it and return null.
  if (!mfr || mfr.atlas_stage !== APPROVED_STAGE) {
    if (mfr && mfr.atlas_stage !== APPROVED_STAGE) {
      console.error(
        JSON.stringify({
          event: "atlas_kb_confidence_unapproved_leak",
          manufacturer_id: manufacturerId,
          atlas_stage: mfr.atlas_stage,
        }),
      );
    }
    return null;
  }

  // EBATT-241: operator-curated tier from the ebatt-owned overlay (null if no
  // curation row → un-tiered, scores 0.0 on the atlas tier component). Reuses the
  // Sprint-1 parameterized read; the overlay is never written by the atlas emit.
  const curation = await getManufacturerCuration(db, manufacturerId);

  // Modal chemistry across the manufacturer's products; null if no products.
  const chem = await db
    .prepare(
      `SELECT chemistry FROM atlas_products WHERE manufacturer_id = ?
        GROUP BY chemistry ORDER BY COUNT(*) DESC LIMIT 1`,
    )
    .bind(manufacturerId)
    .first<ChemRow>();

  const refs = await db
    .prepare(
      `SELECT rp.ref_project_id, rp.project_name, rp.deployment_year, rp.application_type,
              rp.country, rp.chemistry_at_deployment,
              c.citation_id, c.source_url, c.source_class, c.content_type,
              c.retrieved_at, c.issuer_verified
         FROM atlas_reference_projects rp
         LEFT JOIN atlas_citations c ON c.citation_id = rp.citation_id
        WHERE rp.manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .all<RefProjectRow>();

  const certs = await db
    .prepare(
      `SELECT ct.certificate_id, ct.cert_type, ct.issuer, ct.issued_date, ct.expires_date,
              ct.third_party_witnessed, ct.document_url,
              c.citation_id, c.source_url, c.source_class, c.content_type,
              c.retrieved_at, c.issuer_verified
         FROM atlas_certificates ct
         LEFT JOIN atlas_citations c ON c.citation_id = ct.citation_id
        WHERE ct.manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .all<CertificateRow>();

  const incidents = await db
    .prepare(
      `SELECT i.incident_id, i.severity, i.incident_date, i.country, i.description,
              c.citation_id, c.source_url, c.source_class, c.content_type,
              c.retrieved_at, c.issuer_verified
         FROM atlas_incidents i
         LEFT JOIN atlas_citations c ON c.citation_id = i.citation_id
        WHERE i.manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .all<IncidentRow>();

  const reference_projects: KbReferenceProjectDto[] = (refs.results ?? []).map(
    (r) => ({
      ref_project_id: r.ref_project_id,
      project_name: r.project_name,
      deployment_year: r.deployment_year,
      application_type: r.application_type,
      country: r.country ?? null,
      chemistry_at_deployment: r.chemistry_at_deployment,
      citation: rowToCitation(r),
    }),
  );

  const certificates: KbCertificateDto[] = (certs.results ?? []).map((r) => ({
    certificate_id: r.certificate_id,
    cert_type: r.cert_type,
    issuer: r.issuer,
    issued_date: r.issued_date ?? null,
    expires_date: r.expires_date ?? null,
    third_party_witnessed: r.third_party_witnessed === 1,
    document_url: r.document_url ?? null,
    citation: rowToCitation(r),
  }));

  const field_failures: KbFieldFailureDto[] = (incidents.results ?? []).map(
    (r) => ({
      incident_id: r.incident_id,
      severity: r.severity,
      incident_date: r.incident_date,
      country: r.country ?? null,
      description: r.description ?? null,
      citation: rowToCitation(r),
    }),
  );

  return {
    manufacturer_id: mfr.manufacturer_id,
    name: mfr.name,
    atlas_stage: mfr.atlas_stage,
    chemistry: chem?.chemistry ?? null,
    // EBATT-241: tier now sourced from the operator-curated overlay (null = no
    // curation row yet). manufacturer_years_operating remains a documented data
    // gap — ebatt D1 still has no source. DO NOT fabricate the remaining gaps.
    manufacturer_tier: curation?.tier ?? null,
    manufacturer_years_operating: null,
    reference_projects,
    certificates,
    field_failures,
    verified_user_evidence: { count: 0, rating: null },
  };
}
