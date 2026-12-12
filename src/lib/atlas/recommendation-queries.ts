// src/lib/atlas/recommendation-queries.ts
// EBATT-238 — first reader of the Atlas KB confidence schema (EBATT-236).
// Parameterized D1 reads only. The PRD §7 #1 hard block is enforced twice:
// the SQL `WHERE m.atlas_stage = ?` bound to APPROVED_STAGE, AND a post-query
// .filter() that drops + logs any row whose atlas_stage !== 'approved'.
import type { D1Database } from "@/lib/cloudflare-types";
import {
  APPROVED_STAGE,
  DEFAULT_MIN_CONFIDENCE,
  MAX_RECOMMENDATIONS,
  type AtlasRecommendation,
  type AtlasConfidenceComponent,
  type AtlasComponentName,
} from "./recommendation-types";

export interface AtlasQueryParams {
  application?: string | null; // atlas_products.application_type filter (product-level only)
  chemistry?: string | null; // atlas_confidence_scores.chemistry filter
  minConfidence?: number; // default DEFAULT_MIN_CONFIDENCE
  limit?: number; // default MAX_RECOMMENDATIONS, capped at MAX_RECOMMENDATIONS
}

interface ScoreRow {
  score_id: string;
  manufacturer_id: string; // resolved (direct or via product) — always non-null after join
  manufacturer_name: string;
  atlas_stage: string;
  product_id: string | null;
  product_model: string | null;
  chemistry: string;
  score_value: number;
  computed_at: string;
}

interface ComponentRow {
  score_id: string;
  component_name: AtlasComponentName;
  weight: number;
  contribution: number;
  evidence_count: number;
}

interface CountRow {
  c: number;
}

/**
 * Returns approved, confidence-scored recommendations, highest score first.
 * HARD BLOCK (PRD §7 #1): WHERE m.atlas_stage = 'approved' in SQL, AND a
 * post-query assertion drops any row whose atlas_stage !== 'approved'
 * (defence-in-depth; logs atlas_recommendation_unapproved_leak on breach).
 */
export async function queryAtlasRecommendations(
  db: D1Database,
  params: AtlasQueryParams,
): Promise<AtlasRecommendation[]> {
  const minConfidence = params.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const limit = Math.min(
    params.limit ?? MAX_RECOMMENDATIONS,
    MAX_RECOMMENDATIONS,
  );

  // One SELECT covers both manufacturer-level and product-level scores via
  // LEFT JOIN atlas_products, then COALESCE the manufacturer FK so the
  // approved-stage JOIN to atlas_manufacturers always resolves the owner.
  const sql = `
    SELECT s.score_id, m.manufacturer_id AS manufacturer_id, m.name AS manufacturer_name,
           m.atlas_stage AS atlas_stage, p.product_id AS product_id,
           p.model_number AS product_model, s.chemistry AS chemistry,
           s.score_value AS score_value, s.computed_at AS computed_at
      FROM atlas_confidence_scores s
      LEFT JOIN atlas_products p ON p.product_id = s.product_id
      JOIN atlas_manufacturers m
        ON m.manufacturer_id = COALESCE(s.manufacturer_id, p.manufacturer_id)
     WHERE m.atlas_stage = ?
       AND s.score_value >= ?
       AND (? IS NULL OR s.chemistry = ?)
       AND (? IS NULL OR p.application_type = ?)
     ORDER BY s.score_value DESC, m.name ASC
     LIMIT ?`;
  const chem = params.chemistry ?? null;
  const app = params.application ?? null;
  const res = await db
    .prepare(sql)
    .bind(APPROVED_STAGE, minConfidence, chem, chem, app, app, limit)
    .all<ScoreRow>();

  const rows = (res.results ?? []).filter((r) => {
    if (r.atlas_stage !== APPROVED_STAGE) {
      console.error(
        JSON.stringify({
          event: "atlas_recommendation_unapproved_leak",
          score_id: r.score_id,
          atlas_stage: r.atlas_stage,
        }),
      );
      return false;
    }
    return true;
  });
  if (rows.length === 0) return [];

  // Components + evidence counts per score (small N — limit ≤ 5).
  const out: AtlasRecommendation[] = [];
  for (const r of rows) {
    const comps = await db
      .prepare(
        `SELECT score_id, component_name, weight, contribution, evidence_count
                  FROM atlas_confidence_components WHERE score_id = ?`,
      )
      .bind(r.score_id)
      .all<ComponentRow>();
    const certCount = await db
      .prepare(
        `SELECT COUNT(*) AS c FROM atlas_certificates WHERE manufacturer_id = ?`,
      )
      .bind(r.manufacturer_id)
      .first<CountRow>();
    const refCount = await db
      .prepare(
        `SELECT COUNT(*) AS c FROM atlas_reference_projects WHERE manufacturer_id = ?`,
      )
      .bind(r.manufacturer_id)
      .first<CountRow>();
    const components: AtlasConfidenceComponent[] = (comps.results ?? []).map(
      (c) => ({
        componentName: c.component_name,
        weight: c.weight,
        contribution: c.contribution,
        evidenceCount: c.evidence_count,
      }),
    );
    out.push({
      scoreId: r.score_id,
      manufacturerId: r.manufacturer_id,
      manufacturerName: r.manufacturer_name,
      atlasStage: r.atlas_stage,
      productId: r.product_id,
      productModel: r.product_model,
      chemistry: r.chemistry,
      scoreValue: r.score_value,
      computedAt: r.computed_at,
      components,
      evidence: {
        certificateCount: certCount?.c ?? 0,
        referenceProjectCount: refCount?.c ?? 0,
      },
    });
  }
  return out;
}
