/**
 * EBATT-236 Sprint 4 — Atlas KB-ingest writer.
 *
 * Persists a Zod-validated KB dump into the 10 atlas_* D1 tables in
 * foreign-key-declaration order (migrations 0044-0048). Uses INSERT OR REPLACE
 * keyed on each table's PK so a replayed dump is an idempotent no-op update
 * rather than a duplicate (spec §2 "Idempotency"). Parameterized .bind().run()
 * only — never string-concatenated SQL.
 *
 * confidence_components.component_id has no wire-schema source (the §4b contract
 * carries only name/weight/contribution/evidence_count), but migration 0047
 * declares it TEXT PRIMARY KEY. The writer mints it deterministically as
 * `${score_id}:${component_name}` so replay idempotency holds (spec §4.3, R1).
 *
 * EBATT-492 — an eleventh table, atlas_product_discharge_rates, is written by a
 * GUARDED branch that does NOT follow the INSERT OR REPLACE idiom above. It is a
 * scoped DELETE + plain INSERT inside one db.batch() per product, because
 * INSERT OR REPLACE alone accumulates: a re-extraction yielding 8 points where 10
 * were stored would leave 2 stale rows, silently merging two extractions into a
 * curve that appeared on no datasheet. The branch also refuses any product that
 * already holds a reviewer-entered row (spec §5, Constraint 8).
 *
 * EBATT-493 — a twelfth table, atlas_product_curation, is written by a second GUARDED
 * branch. It does NOT reuse upsertCuration: that function is a whole-row ON CONFLICT
 * DO UPDATE which overwrites every column including chemistry_confirmed, notes and
 * both corrected_* (curation-queries.ts:80-82), and reusing it from a machine path is
 * the F-1 regression that already happened once. The branch calls
 * prefillCurationFromMachine instead — a COLUMN-SCOPED COALESCE upsert that can only
 * reach the seven machine-owned columns — and refuses outright any product whose
 * curation row a reviewer has written.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { KbIngestDump } from "./kb-ingest-schema";
import {
  hasReviewerEnteredDischargeRates,
  prefillCurationFromMachine,
} from "./curation-queries";
import { ATLAS_EXTRACTION_ENTERED_BY } from "./curation-schemas";

export interface KbInsertResult {
  citations: number;
  evidence_chunks: number;
  manufacturers: number;
  products: number;
  certificates: number;
  reference_projects: number;
  incidents: number;
  confidence_scores: number;
  confidence_components: number;
  audit_log: number;

  /**
   * EBATT-492 — rows actually written to atlas_product_discharge_rates. Computed
   * from the writer's own decisions, NEVER from dump.product_discharge_rates.length:
   * every sibling field above echoes the payload rather than the database (:238-249),
   * which is the #949 blind spot this field must not reproduce.
   */
  product_discharge_rates: number;
  /**
   * EBATT-492 — atlas_product_ids the clobber guard refused, because the product
   * already holds at least one reviewer-entered row. Ids rather than a bare count
   * (DP-11 Option B): the sender is a machine that would otherwise re-send the same
   * refused payload every run, and a count cannot tell it which products to drop.
   * Bounded by the dump's own product count.
   */
  product_discharge_rates_skipped: string[];

  /**
   * EBATT-493 — rows actually written to atlas_product_curation. Computed from the
   * writer's own decisions, NEVER from dump.product_curation_prefill.length: one
   * written entry is exactly one row, and a guard-skipped entry is zero (#949).
   */
  product_curation_prefill: number;
  /**
   * EBATT-493 — atlas_product_ids the ownership guard refused, because a reviewer has
   * written that product's curation row. Ids rather than a bare count, for the same
   * reason as :47-54: the sender is a machine that would otherwise re-send the same
   * refused payload every run, and a count cannot tell it which products to drop.
   */
  product_curation_prefill_skipped: string[];
}

const SQL = {
  citations:
    "INSERT OR REPLACE INTO atlas_citations (citation_id, source_url, source_class, content_type, retrieved_at, issuer_verified, offset_start, offset_end, parent_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  evidence_chunks:
    "INSERT OR REPLACE INTO atlas_evidence_chunks (chunk_id, citation_id, chunk_text, embedding_model, embedding_dim, indexed_at) VALUES (?, ?, ?, ?, ?, ?)",
  manufacturers:
    "INSERT OR REPLACE INTO atlas_manufacturers (manufacturer_id, name, country, region, web_url, crm_doctype_name, crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  products:
    "INSERT OR REPLACE INTO atlas_products (product_id, manufacturer_id, chemistry, application_type, model_number, voltage_nominal, capacity_ah, form_factor, created_at, updated_at, source_url, source_pdf_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  certificates:
    "INSERT OR REPLACE INTO atlas_certificates (certificate_id, manufacturer_id, product_id, cert_type, issuer, issued_date, expires_date, third_party_witnessed, document_url, citation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  reference_projects:
    "INSERT OR REPLACE INTO atlas_reference_projects (ref_project_id, manufacturer_id, product_id, project_name, deployment_year, application_type, country, chemistry_at_deployment, citation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  incidents:
    "INSERT OR REPLACE INTO atlas_incidents (incident_id, manufacturer_id, product_id, chemistry, severity, incident_date, country, description, citation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  confidence_scores:
    "INSERT OR REPLACE INTO atlas_confidence_scores (score_id, manufacturer_id, product_id, score_value, chemistry, computed_at, next_decay_check) VALUES (?, ?, ?, ?, ?, ?, ?)",
  confidence_components:
    "INSERT OR REPLACE INTO atlas_confidence_components (component_id, score_id, component_name, weight, contribution, evidence_count) VALUES (?, ?, ?, ?, ?, ?)",
  audit_log:
    "INSERT OR REPLACE INTO atlas_audit_log (log_id, entity_type, entity_id, action, actor, before_json, after_json, citation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  // EBATT-492 — deliberately NOT "INSERT OR REPLACE" (spec §5 deviation (a)). See
  // the guarded branch below for why replace semantics are expressed as a scoped
  // DELETE + plain INSERT instead.
  product_discharge_rates_delete:
    "DELETE FROM atlas_product_discharge_rates WHERE atlas_product_id = ? AND entered_by = ?",
  product_discharge_rates_insert:
    "INSERT INTO atlas_product_discharge_rates (atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at) VALUES (?, ?, ?, ?, ?, ?)",
} as const;

const bool = (v: boolean | undefined): number => (v ? 1 : 0);

/**
 * Persists a validated KB dump into the atlas_* tables in FK-declaration order.
 * Each row is one parameterized statement. confidence_scores are written
 * before their components so the components' FK to the score is satisfiable.
 */
export async function insertKbDump(
  db: D1Database,
  dump: KbIngestDump,
): Promise<KbInsertResult> {
  for (const c of dump.citations) {
    await db
      .prepare(SQL.citations)
      .bind(
        c.citation_id,
        c.source_url,
        c.source_class,
        c.content_type,
        c.retrieved_at,
        bool(c.issuer_verified),
        c.offset_start ?? null,
        c.offset_end ?? null,
        c.parent_url ?? null,
      )
      .run();
  }

  for (const e of dump.evidence_chunks) {
    await db
      .prepare(SQL.evidence_chunks)
      .bind(
        e.chunk_id,
        e.citation_id,
        e.chunk_text,
        e.embedding_model,
        e.embedding_dim,
        e.indexed_at,
      )
      .run();
  }

  for (const m of dump.manufacturers) {
    await db
      .prepare(SQL.manufacturers)
      .bind(
        m.manufacturer_id,
        m.name,
        m.country ?? null,
        m.region ?? null,
        m.web_url ?? null,
        m.crm_doctype_name ?? null,
        m.crm_stage,
        m.atlas_stage,
        bool(m.source_balance_satisfied),
        m.created_at,
        m.updated_at,
      )
      .run();
  }

  for (const p of dump.products) {
    await db
      .prepare(SQL.products)
      .bind(
        p.product_id,
        p.manufacturer_id,
        p.chemistry,
        p.application_type,
        p.model_number,
        p.voltage_nominal ?? null,
        p.capacity_ah ?? null,
        p.form_factor ?? null,
        p.created_at,
        p.updated_at,
        p.source_url ?? null, // EBATT-315: ?? null — D1 .bind(undefined) throws D1_TYPE_ERROR
        p.source_pdf_sha256 ?? null,
      )
      .run();
  }

  // EBATT-492 — machine pre-fill of atlas_product_discharge_rates. Placed after the
  // atlas_products loop by house convention only; migration 0066:8-9 declares no FK
  // REFERENCES on any atlas_* id, so nothing here depends on that ordering.
  const skipped: string[] = [];
  let rateRowsWritten = 0;

  for (const entry of dump.product_discharge_rates) {
    // Clobber guard (Constraint 8): one reviewer row anywhere in this product makes
    // the WHOLE product a no-op. Not atomic with the write below — see spec §7.
    if (await hasReviewerEnteredDischargeRates(db, entry.atlas_product_id)) {
      skipped.push(entry.atlas_product_id);
      continue;
    }
    const now = new Date().toISOString();
    await db.batch([
      // Scoped DELETE: replace semantics for THIS product's machine rows only. The
      // entered_by predicate is load-bearing — it cannot reach a reviewer row even if
      // the guard above were bypassed, making the two checks independent.
      db
        .prepare(SQL.product_discharge_rates_delete)
        .bind(entry.atlas_product_id, ATLAS_EXTRACTION_ENTERED_BY),
      ...entry.rates.map((r) =>
        db
          .prepare(SQL.product_discharge_rates_insert)
          .bind(
            entry.atlas_product_id,
            r.end_voltage_vpc,
            r.duration_minutes,
            r.amps,
            ATLAS_EXTRACTION_ENTERED_BY,
            now,
          ),
      ),
    ]);
    rateRowsWritten += entry.rates.length;
  }

  // EBATT-493 — machine pre-fill of atlas_product_curation. The SQL for this branch
  // lives in curation-queries.ts, NOT in the SQL constant above: that is the
  // deliberate split the spec's §3 interface mandates, and it keeps the column-scoped
  // COALESCE upsert next to the ownership guard it depends on. Its absence from SQL
  // is not an oversight.
  const curationSkipped: string[] = [];
  let curationRowsWritten = 0;

  for (const entry of dump.product_curation_prefill) {
    // Ownership guard: a reviewer-written curation row makes the WHOLE product a
    // no-op. Not atomic with the write — see prefillCurationFromMachine's docblock.
    const outcome = await prefillCurationFromMachine(db, entry);
    if (outcome === "skipped") {
      curationSkipped.push(entry.atlas_product_id);
    } else {
      curationRowsWritten += 1;
    }
  }

  for (const cert of dump.certificates) {
    await db
      .prepare(SQL.certificates)
      .bind(
        cert.certificate_id,
        cert.manufacturer_id,
        cert.product_id ?? null,
        cert.cert_type,
        cert.issuer,
        cert.issued_date ?? null,
        cert.expires_date ?? null,
        bool(cert.third_party_witnessed),
        cert.document_url ?? null,
        cert.citation_id ?? null,
        cert.created_at,
      )
      .run();
  }

  for (const r of dump.reference_projects) {
    await db
      .prepare(SQL.reference_projects)
      .bind(
        r.ref_project_id,
        r.manufacturer_id,
        r.product_id ?? null,
        r.project_name,
        r.deployment_year,
        r.application_type,
        r.country ?? null,
        r.chemistry_at_deployment,
        r.citation_id ?? null,
        r.created_at,
      )
      .run();
  }

  for (const inc of dump.incidents) {
    await db
      .prepare(SQL.incidents)
      .bind(
        inc.incident_id,
        inc.manufacturer_id ?? null,
        inc.product_id ?? null,
        inc.chemistry,
        inc.severity,
        inc.incident_date,
        inc.country ?? null,
        inc.description ?? null,
        inc.citation_id ?? null,
        inc.created_at,
      )
      .run();
  }

  let componentCount = 0;
  for (const s of dump.confidence_scores) {
    await db
      .prepare(SQL.confidence_scores)
      .bind(
        s.score_id,
        s.manufacturer_id ?? null,
        s.product_id ?? null,
        s.score_value,
        s.chemistry,
        s.computed_at,
        s.next_decay_check,
      )
      .run();

    for (const comp of s.components) {
      await db
        .prepare(SQL.confidence_components)
        .bind(
          `${s.score_id}:${comp.component_name}`,
          s.score_id,
          comp.component_name,
          comp.weight,
          comp.contribution,
          comp.evidence_count,
        )
        .run();
      componentCount += 1;
    }
  }

  for (const a of dump.audit_log) {
    await db
      .prepare(SQL.audit_log)
      .bind(
        a.log_id,
        a.entity_type,
        a.entity_id,
        a.action,
        a.actor,
        a.before_json ?? null,
        a.after_json ?? null,
        a.citation_id ?? null,
        a.created_at,
      )
      .run();
  }

  return {
    citations: dump.citations.length,
    evidence_chunks: dump.evidence_chunks.length,
    manufacturers: dump.manufacturers.length,
    products: dump.products.length,
    certificates: dump.certificates.length,
    reference_projects: dump.reference_projects.length,
    incidents: dump.incidents.length,
    confidence_scores: dump.confidence_scores.length,
    confidence_components: componentCount,
    audit_log: dump.audit_log.length,
    // EBATT-492 — both from the loop's own decisions above, never from
    // dump.product_discharge_rates.length (#949).
    product_discharge_rates: rateRowsWritten,
    product_discharge_rates_skipped: skipped,
    // EBATT-493 — likewise from the loop's own decisions above, never from
    // dump.product_curation_prefill.length (#949).
    product_curation_prefill: curationRowsWritten,
    product_curation_prefill_skipped: curationSkipped,
  };
}
