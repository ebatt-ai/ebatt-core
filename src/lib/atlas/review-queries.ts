/**
 * EBATT-242 Sprint 1 — D1 queries for the Atlas manufacturer review surface.
 *
 * Raw SQL with parameter binding (no ORM), mirroring the repo's other
 * *-queries.ts modules. Read primitives (list + detail + data-quality flags)
 * feed the Sprint-2 super_admin read APIs; insertReviewDecision is the
 * append-only write the Sprint-4 decision route calls. None of this writes
 * atlas_stage — approval drives the shipped atlas promote() core (Sprint 4),
 * never a direct eBatt-D1 stage UPDATE.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  AtlasReviewListItem,
  AtlasReviewCertificate,
  AtlasReviewDetail,
  AtlasReviewDecision,
  AtlasDataQualityFlag,
} from "./review-types";
import { enrichReviewProducts, type RawReviewProduct } from "./review-readiness"; // EBATT-316 Sprint 4

/** Certificate issuer values the atlas pipeline emits when the issuer is unknown. */
const PLACEHOLDER_ISSUERS = new Set(["<unknown>", "not specified"]);

/**
 * List manufacturers in a given atlas_stage for review. Hides any manufacturer
 * whose LATEST decision is 'reject' (correlated subquery over the append-only
 * atlas_review_decisions log — a newer 'approve' re-surfaces it). Returns the
 * page of items plus the total matching count. Body per spec §5 Sprint 1.
 */
export async function listManufacturersForReview(
  db: D1Database,
  stage: string,
  q: string | undefined,
  page: number,
  pageSize: number,
): Promise<{ items: AtlasReviewListItem[]; total: number }> {
  const offset = (page - 1) * pageSize;
  const like = q ? `%${q}%` : null;
  // Hide manufacturers whose LATEST decision is 'reject' (correlated subquery).
  const where = `m.atlas_stage = ?1
    AND (?2 IS NULL OR m.name LIKE ?2)
    AND COALESCE((SELECT d.decision FROM atlas_review_decisions d
      WHERE d.manufacturer_id = m.manufacturer_id
      ORDER BY d.decided_at DESC LIMIT 1), 'none') != 'reject'`;
  const rows = await db
    .prepare(
      `SELECT m.manufacturer_id, m.name, m.country, m.region, m.atlas_stage,
            m.source_balance_satisfied, m.created_at,
            (SELECT COUNT(*) FROM atlas_products p WHERE p.manufacturer_id = m.manufacturer_id) AS product_count,
            (SELECT COUNT(*) FROM atlas_certificates c WHERE c.manufacturer_id = m.manufacturer_id) AS certificate_count,
            (SELECT COUNT(DISTINCT pr.atlas_product_id) FROM atlas_promotions pr WHERE pr.atlas_manufacturer_id = m.manufacturer_id) AS promoted_product_count
       FROM atlas_manufacturers m WHERE ${where}
      ORDER BY m.created_at DESC LIMIT ?3 OFFSET ?4`,
    )
    .bind(stage, like, pageSize, offset)
    .all<AtlasReviewListItem>();
  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM atlas_manufacturers m WHERE ${where}`)
    .bind(stage, like)
    .first<{ n: number }>();
  return { items: rows.results ?? [], total: totalRow?.n ?? 0 };
}

/**
 * Compute the reviewer-facing data-quality flags from a manufacturer's products,
 * certificates, and source-balance signal. Pure function (no DB) so it is unit-
 * testable in isolation and reusable from getManufacturerReviewDetail.
 */
export function computeDataQualityFlags(input: {
  source_balance_satisfied: number;
  products: Array<{ product_id: string; model_number: string }>;
  certificates: Array<{
    certificate_id: string;
    issuer: string;
    issued_date: string | null;
    expires_date: string | null;
  }>;
}): AtlasDataQualityFlag[] {
  const flags: AtlasDataQualityFlag[] = [];

  for (const c of input.certificates) {
    if (PLACEHOLDER_ISSUERS.has((c.issuer ?? "").trim().toLowerCase())) {
      flags.push({
        code: "placeholder_issuer",
        severity: "warn",
        message: `Certificate ${c.certificate_id} has a placeholder issuer ("${c.issuer}")`,
        ref: c.certificate_id,
      });
    }
    // NULL is the honest "unknown" post-EBATT-243; the epoch branch keeps
    // legacy pre-backfill rows (and a not-yet-fixed atlas emitter) flagged.
    if (c.issued_date == null || c.issued_date.startsWith("1970-01-01")) {
      flags.push({
        code: "missing_issued_date",
        severity: "warn",
        message: `Certificate ${c.certificate_id} has no issued_date`,
        ref: c.certificate_id,
      });
    }
    if (c.expires_date === null) {
      flags.push({
        code: "null_expires_date",
        severity: "info",
        message: `Certificate ${c.certificate_id} has no expires_date`,
        ref: c.certificate_id,
      });
    }
  }

  // Duplicate / collapsed model_number across products.
  const seenModels = new Map<string, string>();
  for (const p of input.products) {
    const key = (p.model_number ?? "").trim().toLowerCase();
    if (!key) continue;
    if (seenModels.has(key)) {
      flags.push({
        code: "duplicate_model",
        severity: "info",
        message: `Duplicate model_number "${p.model_number}"`,
        ref: p.product_id,
      });
    } else {
      seenModels.set(key, p.product_id);
    }
  }

  if (input.source_balance_satisfied === 0) {
    flags.push({
      code: "source_balance_unsatisfied",
      severity: "warn",
      message:
        "source_balance_satisfied=0 — /query will refuse this manufacturer (no_independent_source)",
    });
  }

  return flags;
}

/**
 * Full review detail for one manufacturer: header + curated tier (EBATT-241
 * overlay) + products + certificates + computed data-quality flags + the latest
 * recorded decision. Returns null when the manufacturer does not exist.
 */
export async function getManufacturerReviewDetail(
  db: D1Database,
  manufacturerId: string,
): Promise<AtlasReviewDetail | null> {
  const m = await db
    .prepare(
      `SELECT m.manufacturer_id, m.name, m.country, m.region, m.atlas_stage,
              m.source_balance_satisfied, m.created_at,
              cur.tier AS manufacturer_tier
         FROM atlas_manufacturers m
         LEFT JOIN atlas_manufacturer_curation cur
           ON cur.manufacturer_id = m.manufacturer_id
        WHERE m.manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .first<{
      manufacturer_id: string;
      name: string;
      country: string | null;
      region: string | null;
      atlas_stage: string;
      source_balance_satisfied: number;
      created_at: string;
      manufacturer_tier: number | null;
    }>();
  if (!m) return null;

  const productsRes = await db
    .prepare(
      `SELECT product_id, model_number, chemistry, application_type,
              voltage_nominal, capacity_ah, form_factor, source_url
         FROM atlas_products WHERE manufacturer_id = ? ORDER BY model_number`,
    )
    .bind(manufacturerId)
    .all<RawReviewProduct>();
  // Enrich each product with readiness/promoted/last_promoted_at (EBATT-316
  // Sprint 4). Awaited before return so a rejecting sub-query hits the route catch.
  const products = await enrichReviewProducts(db, productsRes.results ?? []);

  const certsRes = await db
    .prepare(
      `SELECT certificate_id, product_id, cert_type, issuer, issued_date,
              expires_date, third_party_witnessed, document_url
         FROM atlas_certificates WHERE manufacturer_id = ? ORDER BY issued_date DESC`,
    )
    .bind(manufacturerId)
    .all<AtlasReviewCertificate>();
  const certificates = certsRes.results ?? [];

  const latest = await db
    .prepare(
      `SELECT decision_id, manufacturer_id, reviewer_user_id, reviewer_email,
              decision, reason, source_balance_at_decision,
              composite_at_decision, decided_at
         FROM atlas_review_decisions WHERE manufacturer_id = ?
        ORDER BY decided_at DESC LIMIT 1`,
    )
    .bind(manufacturerId)
    .first<AtlasReviewDecision>();

  const flags = computeDataQualityFlags({
    source_balance_satisfied: m.source_balance_satisfied,
    products,
    certificates,
  });

  return {
    manufacturer_id: m.manufacturer_id,
    name: m.name,
    country: m.country,
    region: m.region,
    atlas_stage: m.atlas_stage,
    source_balance_satisfied: m.source_balance_satisfied,
    manufacturer_tier: m.manufacturer_tier ?? null,
    products,
    certificates,
    flags,
    latest_decision: latest ?? null,
    created_at: m.created_at,
  };
}

/**
 * Append a review decision to the audit log. Append-only: never updates or
 * deletes prior rows. Generates the decision_id and decided_at server-side and
 * returns the persisted row.
 */
export async function insertReviewDecision(
  db: D1Database,
  input: {
    manufacturerId: string;
    decision: "approve" | "reject";
    reason: string | null;
    reviewerUserId: string;
    reviewerEmail: string;
    sourceBalance: number;
    composite: number | null;
  },
): Promise<AtlasReviewDecision> {
  const decisionId = crypto.randomUUID();
  const decidedAt = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO atlas_review_decisions
         (decision_id, manufacturer_id, reviewer_user_id, reviewer_email,
          decision, reason, source_balance_at_decision,
          composite_at_decision, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      decisionId,
      input.manufacturerId,
      input.reviewerUserId,
      input.reviewerEmail,
      input.decision,
      input.reason,
      input.sourceBalance,
      input.composite,
      decidedAt,
    )
    .run();

  return {
    decision_id: decisionId,
    manufacturer_id: input.manufacturerId,
    reviewer_user_id: input.reviewerUserId,
    reviewer_email: input.reviewerEmail,
    decision: input.decision,
    reason: input.reason,
    source_balance_at_decision: input.sourceBalance,
    composite_at_decision: input.composite,
    decided_at: decidedAt,
  };
}
