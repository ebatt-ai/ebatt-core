/**
 * EBATT-236 — Zod validator for Atlas KB-ingest dumps.
 *
 * Mirrors atlas-agent atlas/schemas/*.py (AI-SPEC §4b) field-for-field, snake_case.
 * Enum members mirror docs/atlas/SCHEMA-d1.md §2 / migrations 0044-0048 CHECK
 * constraints exactly. confidence component_name uses the PRD §6.3 / AI-SPEC §4b
 * vocabulary (NOT SCHEMA-d1.md's stale set — see spec §2).
 */
import { z } from "zod";
import { productDischargeRateSchema } from "./curation-schemas";

const sha256Hex = z.string().length(64).regex(/^[a-f0-9]{64}$/);
const iso = z.string().min(1); // ISO 8601 — Atlas is source of truth, not strictly parsed

export const citationSchema = z.object({
  citation_id: sha256Hex,
  source_url: z.string().url(),
  source_class: z.enum(["manufacturer_self","marketing","certifier","news","incident_report","field_engineer","peer_reviewed","standards_body","regulator"]),
  content_type: z.enum(["datasheet","certificate","press_release","forum","whitepaper","incident","test_report","standards_doc","audit_report"]),
  retrieved_at: iso,
  issuer_verified: z.boolean().default(false),
  offset_start: z.number().int().nonnegative().optional(),
  offset_end: z.number().int().nonnegative().optional(),
  parent_url: z.string().url().optional(),
});

export const evidenceChunkSchema = z.object({
  chunk_id: sha256Hex,
  citation_id: sha256Hex,
  chunk_text: z.string().min(1),
  embedding_model: z.string().min(1),
  embedding_dim: z.number().int(),
  indexed_at: iso,
});

export const manufacturerSchema = z.object({
  manufacturer_id: z.string().min(1),
  name: z.string().min(1),
  country: z.string().optional(),
  region: z.string().optional(),
  web_url: z.string().url().optional(),
  crm_doctype_name: z.string().optional(),
  crm_stage: z.string().min(1),
  atlas_stage: z.string().min(1),
  source_balance_satisfied: z.boolean().default(false),
  created_at: iso,
  updated_at: iso,
});

export const productSchema = z.object({
  product_id: z.string().min(1),
  manufacturer_id: z.string().min(1),
  chemistry: z.enum(["lead_acid","vrla","lifepo4","nmc","lto","sodium_ion","nickel_cadmium","flow_vanadium","flow_iron","other"]),
  application_type: z.enum(["telecom_dc","data_centre_ups","substation_backup","off_grid","solar_storage_hybrid","building_backup"]),
  model_number: z.string().min(1),
  voltage_nominal: z.number().optional(),
  capacity_ah: z.number().optional(),
  form_factor: z.enum(["cell","block","module","cabinet","rack"]).optional(),
  // EBATT-315: provenance of the datasheet this product row was extracted from.
  // OPTIONAL + explicit — z.object strips unknown keys, so these MUST be declared
  // or the wire values silently vanish despite migration 0066's columns existing.
  source_url: z.string().url().optional(),
  source_pdf_sha256: sha256Hex.optional(),
  created_at: iso,
  updated_at: iso,
});

export const certificateSchema = z.object({
  certificate_id: z.string().min(1),
  manufacturer_id: z.string().min(1),
  product_id: z.string().optional(),
  cert_type: z.enum(["ul_9540","ul_9540a","ul_1973","iec_62619","iec_62620","iec_62133","un_38_3","nfpa_855_compliance","ce","rcm","type_test_report","installation_manual","om_manual","msds","warranty","brochure","other"]),
  issuer: z.string().min(1),
  issued_date: iso.optional(), // EBATT-243: absent when the cert date is unknown (DB NULL)
  expires_date: iso.optional(),
  third_party_witnessed: z.boolean().default(false),
  document_url: z.string().url().optional(),
  citation_id: sha256Hex.optional(),
  created_at: iso,
});

export const referenceProjectSchema = z.object({
  ref_project_id: z.string().min(1),
  manufacturer_id: z.string().min(1),
  product_id: z.string().optional(),
  project_name: z.string().min(1),
  deployment_year: z.number().int(),
  application_type: z.string().min(1), // bare TEXT in 0046 (no CHECK) — plain string, NOT the products enum
  country: z.string().optional(),
  chemistry_at_deployment: z.string().min(1),
  citation_id: sha256Hex.optional(),
  created_at: iso,
});

export const incidentSchema = z.object({
  incident_id: z.string().min(1),
  manufacturer_id: z.string().optional(),
  product_id: z.string().optional(),
  chemistry: z.string().min(1),
  severity: z.enum(["catastrophic","major","minor"]),
  incident_date: iso,
  country: z.string().optional(),
  description: z.string().optional(),
  citation_id: sha256Hex.optional(),
  created_at: iso,
});

export const auditLogSchema = z.object({
  log_id: z.string().min(1),
  entity_type: z.enum(["manufacturer","product","certificate","reference_project","incident","confidence_score","prompt_version","eval_run"]),
  entity_id: z.string().min(1),
  action: z.enum(["create","update","delete","approve","reject","decay_recompute"]),
  actor: z.string().min(1),
  before_json: z.string().optional(),
  after_json: z.string().optional(),
  citation_id: sha256Hex.optional(),
  created_at: iso,
});

export const confidenceComponentSchema = z.object({
  component_name: z.enum(["reference_projects","compliance_certificates","manufacturer_tier","field_failure_record","data_freshness","verified_user_evidence"]),
  weight: z.number().min(0).max(1),
  contribution: z.number(),
  evidence_count: z.number().int().nonnegative(),
});

export const confidenceScoreSchema = z.object({
  score_id: z.string().min(1),
  manufacturer_id: z.string().optional(),
  product_id: z.string().optional(),
  score_value: z.number().min(0).max(100),
  chemistry: z.string().min(1),
  computed_at: iso,
  next_decay_check: iso,
  components: z.array(confidenceComponentSchema).length(6),
})
  .refine((d) => (d.manufacturer_id == null) !== (d.product_id == null), {
    message: "exactly one of manufacturer_id / product_id must be set",
  })
  .refine((d) => Math.abs(d.components.reduce((s, c) => s + c.weight, 0) - 1.0) <= 0.001, {
    message: "confidence component weights must sum to 1.0",
  });

/**
 * EBATT-492 — one product's machine-extracted discharge curve (ATLAS-026 A3).
 *
 * TOP-LEVEL key, deliberately NOT nested inside productSchema. The resequence
 * runbook (:121-122) proposed nesting; that was rejected because a nested block can
 * only ride with a product the dump is also re-writing, forcing an atlas_products
 * INSERT OR REPLACE alongside every rate write — the F-1 clobber class on a second
 * table (docs/ops/2026-09-07-atlas-verification.md:137).
 *
 * .strict() is applied HERE ONLY, not to kbIngestDumpSchema: a misspelled key inside
 * this new payload must fail loudly, but there is no installed base to break. A
 * top-level .strict() is the genuine root fix for the misspelled-key class (#949) and
 * is a live-contract behaviour change — see spec §Non-goals.
 *
 * end_voltage_vpc stays .min(0) via the reused row schema. 0 is the documented
 * LITHIUM_EODV_SENTINEL; curation-schemas.ts:36-50 warns at length against
 * "restoring" .positive(). Do not tighten it here.
 */
export const productDischargeRatesEntrySchema = z
  .object({
    atlas_product_id: z.string().min(1),
    rates: z.array(productDischargeRateSchema).max(200),
  })
  .strict()
  .superRefine((entry, ctx) => {
    // Mirrors the curated route's load-bearing dup-tuple 400: the composite PK is
    // (atlas_product_id, end_voltage_vpc, duration_minutes), so a duplicate pair
    // would otherwise surface as a generic 500 from the batch INSERT rather than a
    // 400 naming the problem (discharge-rates/route.ts header, :15-19).
    const seen = new Set<string>();
    for (const r of entry.rates) {
      const key = `${r.end_voltage_vpc}:${r.duration_minutes}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate (end_voltage_vpc, duration_minutes) pair ${key} for product ${entry.atlas_product_id}`,
        });
        return;
      }
      seen.add(key);
    }
  });

export type ProductDischargeRatesEntry = z.infer<
  typeof productDischargeRatesEntrySchema
>;

/**
 * EBATT-493 — one product's MACHINE-owned curation pre-fill: the seven columns of
 * atlas_product_curation that Atlas extracts (migration 0066:51-67). Without it
 * evaluatePromotionGates rejects real products with specs_incomplete because nothing
 * carries the extracted dimensions across.
 *
 * TOP-LEVEL key, not nested under products[]: the same reason product_discharge_rates
 * is top-level (:145-151). Nesting would force an atlas_products INSERT OR REPLACE
 * alongside every curation write — the F-1 clobber class on a second table
 * (docs/ops/2026-09-07-atlas-verification.md).
 *
 * .strict() is applied HERE ONLY; kbIngestDumpSchema stays non-strict and the dump key
 * carries .default([]), so every existing emitter stays valid. A misspelled key INSIDE
 * this new payload fails loudly because this payload has no installed base.
 *
 * ROUNDING RULE: the wire accepts a float for the three dimension fields because Atlas
 * measures in fractional mm (173.99), but length_mm/width_mm/height_mm are INTEGER
 * columns. The writer rounds half-up ONCE, at the bind (curation-queries.ts mm()).
 * weight_kg is REAL and is NEVER rounded.
 *
 * The reviewer-owned columns — chemistry_mapped, chemistry_confirmed, notes,
 * corrected_nominal_voltage, corrected_capacity_ah — are absent from this schema BY
 * DESIGN, not by oversight. A machine write to corrected_* would erase the only signal
 * that a human disagreed with the extractor. .strict() turns an attempt to send one
 * into a 400 at the wire rather than a silently-ignored key.
 */
export const productCurationPrefillEntrySchema = z
  .object({
    atlas_product_id: z.string().min(1),
    cell_count: z.number().int().positive().optional(),
    // .min(1), NOT .positive() — EBATT-493 plan D1. These three are INTEGER columns
    // carrying CHECK (x IS NULL OR x > 0) (migration 0066:54-56). The writer rounds
    // half-up at the bind, so .positive() would admit 0.4, round it to 0, and breach
    // the CHECK as a generic 500 from insertKbDump instead of a 400 naming the field.
    length_mm: z.number().min(1).optional(),
    width_mm: z.number().min(1).optional(),
    height_mm: z.number().min(1).optional(),
    weight_kg: z.number().positive().optional(), // REAL column; never rounded
    design_life_years: z.number().int().positive().optional(),
    product_range: z.string().min(1).optional(),
  })
  .strict()
  .refine(
    // Counts DEFINED VALUES, not Object.keys (EBATT-493 plan D2). In Zod 3 a key
    // present in the input with an explicit undefined value is PRESERVED in the parsed
    // output for an .optional() field, so an Object.keys(e).length > 1 predicate passes
    // for { atlas_product_id, cell_count: undefined } — the writer would then write a
    // row of all-NULLs while the receipt counted 1, the #949 count-is-not-the-database
    // class this refine exists to prevent. Do not "simplify" this back to Object.keys.
    (e) =>
      Object.entries(e).some(
        ([k, v]) => k !== "atlas_product_id" && v !== undefined,
      ),
    {
      message: "entry must carry at least one field besides atlas_product_id",
    },
  );

export type ProductCurationPrefillEntry = z.infer<
  typeof productCurationPrefillEntrySchema
>;

export const kbIngestDumpSchema = z.object({
  run_id: z.string().min(1).max(200),
  citations: z.array(citationSchema).default([]),
  evidence_chunks: z.array(evidenceChunkSchema).default([]),
  manufacturers: z.array(manufacturerSchema).default([]),
  products: z.array(productSchema).default([]),
  certificates: z.array(certificateSchema).default([]),
  reference_projects: z.array(referenceProjectSchema).default([]),
  incidents: z.array(incidentSchema).default([]),
  confidence_scores: z.array(confidenceScoreSchema).default([]),
  audit_log: z.array(auditLogSchema).default([]),
  // Cross-ENTRY uniqueness, distinct from the per-entry dup-tuple refine at :167-185.
  // The writer replaces one product at a time (scoped DELETE then INSERTs, kb-writer.ts
  // :182-201), so a second entry for the same atlas_product_id would delete the rows the
  // first entry just wrote while the returned count summed both — a 200 reporting more
  // rows than the table holds, which is the #949 count-is-not-the-database class this
  // spec exists to close. Rejecting is correct rather than merging: two entries for one
  // product carry no ordering, so which set of rates the sender meant is unknowable.
  // Scoped to this new key only — kbIngestDumpSchema stays non-strict (spec §Non-goals).
  product_discharge_rates: z
    .array(productDischargeRatesEntrySchema)
    .superRefine((entries, ctx) => {
      const seen = new Set<string>();
      for (const entry of entries) {
        if (seen.has(entry.atlas_product_id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate atlas_product_id ${entry.atlas_product_id} in product_discharge_rates: each product must appear at most once per dump`,
          });
          return;
        }
        seen.add(entry.atlas_product_id);
      }
    })
    .default([]),
  // EBATT-493 — cross-ENTRY uniqueness, the same shape as product_discharge_rates
  // above. The writer upserts one product per entry, so a second entry for the same
  // atlas_product_id would overwrite what the first just wrote while the returned
  // count summed both — a 200 reporting more rows than the table holds (#949).
  // Rejecting rather than merging: two entries for one product carry no ordering, so
  // which set of dimensions the sender meant is unknowable.
  product_curation_prefill: z
    .array(productCurationPrefillEntrySchema)
    .superRefine((entries, ctx) => {
      const seen = new Set<string>();
      for (const entry of entries) {
        if (seen.has(entry.atlas_product_id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate atlas_product_id ${entry.atlas_product_id} in product_curation_prefill: each product must appear at most once per dump`,
          });
          return;
        }
        seen.add(entry.atlas_product_id);
      }
    })
    .default([]),
});

export type KbIngestDump = z.infer<typeof kbIngestDumpSchema>;
export type CitationInput = z.infer<typeof citationSchema>;
export type ConfidenceScoreInput = z.infer<typeof confidenceScoreSchema>;
export type ConfidenceComponentInput = z.infer<typeof confidenceComponentSchema>;
export type EvidenceChunkInput = z.infer<typeof evidenceChunkSchema>;
export type ManufacturerInput = z.infer<typeof manufacturerSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type CertificateInput = z.infer<typeof certificateSchema>;
export type ReferenceProjectInput = z.infer<typeof referenceProjectSchema>;
export type IncidentInput = z.infer<typeof incidentSchema>;
export type AuditLogInput = z.infer<typeof auditLogSchema>;
