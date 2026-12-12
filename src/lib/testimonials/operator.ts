/**
 * EBATT-967 (testimonials-2026-12, TM_S4) — the operator view and the decisions (PRD T4).
 * The switch and the Host tenant are checked before authentication (C15). The author's email is
 * returned to the operator route only; the words, name and email are never logged. This module
 * does not import TM_S2's switch.ts: TM_S4 is its sibling with only TM_S1 as a dependency and the
 * two items touch disjoint files (§2.3).
 */
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { DEFAULT_TENANT_ID, resolveTenantFromHost } from "@/lib/api/tenant";
import { sha256Hex } from "@/lib/catalogue-review/attested";
import { TESTIMONIAL_FEATURES } from "./features";
import { canonicalContent, type TestimonialFeatureId, type TestimonialStatus } from "./types";

export interface OperatorEnv {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

/** The statuses the console lists: the ones that can still be acted on. */
export const OPERATOR_LIST_STATUSES = ["submitted", "approved"] as const;
export type OperatorListStatus = (typeof OPERATOR_LIST_STATUSES)[number];

/** One row of the operator list; camelCase over the stored snake_case row. */
export interface AdminTestimonial {
  id: string;
  body: string | null;
  byline: string | null;
  /** The author's account email, for the operator only. Never a rendered table column. */
  email: string | null;
  featuresTicked: TestimonialFeatureId[];
  featuresProven: TestimonialFeatureId[];
  status: TestimonialStatus;
  submittedAt: string;
  decidedAt: string | null;
}

export type AdminGate =
  | { allowed: true; db: D1Database }
  | { allowed: false; status: 404 | 503; message: string };

/** Owner switch: true only for the exact string "true"; read at request time, no default. */
export function isTestimonialsAdminEnabled(): boolean {
  return process.env.TESTIMONIALS_ENABLED === "true";
}

/**
 * 404 while the switch is off (before any tenant lookup), 503 without D1, 404 on any tenant but
 * ebatt.ai's home tenant; otherwise the D1 handle the route needs (C10, C15).
 */
export async function testimonialAdminGate(request: Request): Promise<AdminGate> {
  if (!isTestimonialsAdminEnabled()) {
    return { allowed: false, status: 404, message: "Not found" };
  }
  const env = getCloudflareEnv<OperatorEnv>();
  if (!env?.DB) {
    return { allowed: false, status: 503, message: "Service temporarily unavailable" };
  }
  const tenant = await resolveTenantFromHost(request.headers.get("Host"), {
    DB: env.DB,
    AI_CACHE: env.AI_CACHE,
  });
  if (tenant.id !== DEFAULT_TENANT_ID) {
    return { allowed: false, status: 404, message: "Not found" };
  }
  return { allowed: true, db: env.DB };
}

/** Known feature ids from a stored JSON column; malformed text, non-arrays and unknown ids drop. */
export function parseFeatureIds(raw: string | null): TestimonialFeatureId[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const known = new Set<string>(TESTIMONIAL_FEATURES.map((feature) => feature.id));
    return value.filter(
      (id): id is TestimonialFeatureId => typeof id === "string" && known.has(id),
    );
  } catch {
    return [];
  }
}

interface OperatorRow {
  id: string;
  body: string | null;
  byline: string | null;
  features_ticked: string | null;
  features_proven: string | null;
  status: TestimonialStatus;
  submitted_at: string;
  decided_at: string | null;
  author_email: string | null;
}

/**
 * The operator queue, tenant-scoped: submitted first (oldest first), then approved (newest
 * decision first). `?status` narrows to one of the two actionable statuses; declined and
 * withdrawn rows are never returned (§2.6).
 */
export async function listTestimonials(
  db: D1Database,
  tenantId: string,
  status?: OperatorListStatus,
): Promise<AdminTestimonial[]> {
  const statuses = status ? [status] : [...OPERATOR_LIST_STATUSES];
  const placeholders = statuses.map(() => "?").join(", ");
  const result = await db.prepare(
    `SELECT t.id, t.body, t.byline, t.features_ticked, t.features_proven, t.status,
            t.submitted_at, t.decided_at, u.email AS author_email
       FROM testimonials t
       LEFT JOIN users u ON u.id = t.user_id
      WHERE t.tenant_id = ? AND t.status IN (${placeholders})
      ORDER BY CASE t.status WHEN 'submitted' THEN 0 ELSE 1 END,
               CASE WHEN t.status = 'submitted' THEN t.submitted_at END ASC,
               t.decided_at DESC, t.submitted_at DESC, t.rowid DESC`,
  ).bind(tenantId, ...statuses).all<OperatorRow>();
  return (result.results ?? []).map((row) => ({
    id: row.id,
    body: row.body,
    byline: row.byline,
    email: row.author_email,
    featuresTicked: parseFeatureIds(row.features_ticked),
    featuresProven: parseFeatureIds(row.features_proven),
    status: row.status,
    submittedAt: row.submitted_at,
    decidedAt: row.decided_at,
  }));
}

export type DecisionAction = "approve" | "decline" | "take_down";

export type DecisionOutcome =
  | { ok: true; status: Extract<TestimonialStatus, "approved" | "declined"> }
  | { ok: false; reason: "not_found" | "invalid_transition" | "hash_mismatch" };

const TRANSITIONS: Record<
  DecisionAction,
  { from: TestimonialStatus; to: "approved" | "declined" }
> = {
  approve: { from: "submitted", to: "approved" },
  decline: { from: "submitted", to: "declined" },
  take_down: { from: "approved", to: "declined" },
};

/**
 * One conditional status transition. Approve re-computes the content hash and refuses a mismatch
 * (§2.4); the UPDATE carries the expected current status, so a concurrent decision produces one
 * transition and one `invalid_transition`. This function never writes body, byline or features.
 */
export async function decideTestimonial(
  db: D1Database,
  tenantId: string,
  id: string,
  action: DecisionAction,
  decidedBy: string,
): Promise<DecisionOutcome> {
  const rule = TRANSITIONS[action];
  const row = await db.prepare(
    `SELECT body, byline, features_proven, content_sha256, status
       FROM testimonials WHERE id = ? AND tenant_id = ?`,
  ).bind(id, tenantId).first<{
    body: string | null;
    byline: string | null;
    features_proven: string | null;
    content_sha256: string | null;
    status: TestimonialStatus;
  }>();
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== rule.from) return { ok: false, reason: "invalid_transition" };
  if (action === "approve") {
    const recomputed =
      row.body === null || row.byline === null || row.content_sha256 === null
        ? null
        : await sha256Hex(
            canonicalContent(row.body, row.byline, parseFeatureIds(row.features_proven)),
          );
    if (recomputed === null || recomputed !== row.content_sha256) {
      return { ok: false, reason: "hash_mismatch" };
    }
  }
  const result = await db.prepare(
    `UPDATE testimonials
        SET status = ?, decided_at = datetime('now'), decided_by = ?
      WHERE id = ? AND tenant_id = ? AND status = ?`,
  ).bind(rule.to, decidedBy, id, tenantId, rule.from).run();
  if ((result.meta?.changes ?? 0) === 0) {
    return { ok: false, reason: "invalid_transition" };
  }
  return { ok: true, status: rule.to };
}

/** One feature's count in the operator tally; all nine features are returned, zeros included. */
export interface FeatureTally {
  id: TestimonialFeatureId;
  label: string;
  count: number;
}

/** Every ticked feature across submitted, approved and declined rows; withdrawn rows excluded. */
export async function featureTally(
  db: D1Database,
  tenantId: string,
): Promise<FeatureTally[]> {
  const result = await db.prepare(
    `SELECT features_ticked FROM testimonials
      WHERE tenant_id = ? AND status IN ('submitted', 'approved', 'declined')`,
  ).bind(tenantId).all<{ features_ticked: string | null }>();
  const counts = new Map<string, number>();
  for (const row of result.results ?? []) {
    for (const id of new Set(parseFeatureIds(row.features_ticked))) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return TESTIMONIAL_FEATURES.map((feature) => ({
    id: feature.id,
    label: feature.label,
    count: counts.get(feature.id) ?? 0,
  }));
}
