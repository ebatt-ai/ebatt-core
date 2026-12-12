/**
 * EBATT-968 (testimonials-2026-12, TM_S5) — the home page's testimonial selection (PRD T5, C5,
 * C6, C10, C16). Request-time only: it reads D1 on every GET, shows nothing on any tenant but
 * ebatt.ai's home tenant, and shows nothing until three testimonials are approved.
 *
 * Depends on TM_S1 only. TM_S2's switch.ts/store.ts are outside this item's dependency closure and
 * may not exist on the landing base, so this module carries the exact-string switch and the
 * selection SQL itself; both are the same rule the sibling modules pin.
 */
import "server-only";
import { headers } from "next/headers";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { DEFAULT_TENANT_ID, resolveTenantFromHost } from "@/lib/api/tenant";
import { TESTIMONIAL_FEATURE_IDS, type TestimonialFeatureId, type TestimonialRow } from "./types";

/** C6: one lonely card reads worse than none. */
export const HOME_SECTION_MINIMUM = 3;
/** C6: at most six, newest approval first. */
export const HOME_SECTION_LIMIT = 6;

/** The columns the section reads; the row is TM_S1's `testimonials` shape. */
export type PublicTestimonialRow = Pick<
  TestimonialRow,
  "id" | "tenant_id" | "body" | "byline" | "features_ticked" | "features_proven" | "status"
>;

/** One card's data, parsed for `TestimonialCard`. */
export interface PublicTestimonial {
  id: string;
  body: string;
  byline: string;
  featuresTicked: TestimonialFeatureId[];
  featuresProven: TestimonialFeatureId[];
}

/** Approved rows for one tenant, newest approval first; the composite index serves this query. */
export const HOME_SECTION_SQL = `SELECT id, tenant_id, body, byline, features_ticked, features_proven, status
  FROM testimonials
 WHERE tenant_id = ? AND status = 'approved'
 ORDER BY decided_at DESC, submitted_at DESC, rowid DESC
 LIMIT ?`;

const KNOWN_FEATURE_IDS: ReadonlySet<string> = new Set(TESTIMONIAL_FEATURE_IDS);

/** A stored JSON feature array as known ids; malformed JSON or an unknown id drops. */
function parseFeatureIds(value: string | null): TestimonialFeatureId[] {
  if (value === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (id): id is TestimonialFeatureId => typeof id === "string" && KNOWN_FEATURE_IDS.has(id),
  );
}

/**
 * The pure selection: approved rows for `tenantId`, in the query's order, at most six, none below
 * three. A row with no words or no byline is not renderable (a withdrawal blanks both).
 */
export function selectHomeTestimonials(
  rows: readonly PublicTestimonialRow[],
  tenantId: string = DEFAULT_TENANT_ID,
): PublicTestimonial[] {
  const renderable = rows
    .filter(
      (row): row is PublicTestimonialRow & { body: string; byline: string } =>
        row.tenant_id === tenantId &&
        row.status === "approved" &&
        row.body !== null &&
        row.byline !== null,
    )
    .slice(0, HOME_SECTION_LIMIT)
    .map((row) => ({
      id: row.id,
      body: row.body,
      byline: row.byline,
      featuresTicked: parseFeatureIds(row.features_ticked),
      featuresProven: parseFeatureIds(row.features_proven),
    }));
  return renderable.length >= HOME_SECTION_MINIMUM ? renderable : [];
}

/** Runs the selection query for one tenant; exported so the gate is testable without `headers()`. */
export async function readHomeTestimonials(
  db: D1Database,
  tenantId: string = DEFAULT_TENANT_ID,
): Promise<PublicTestimonial[]> {
  const result = await db
    .prepare(HOME_SECTION_SQL)
    .bind(tenantId, HOME_SECTION_LIMIT)
    .all<PublicTestimonialRow>();
  return selectHomeTestimonials(result.results ?? [], tenantId);
}

/**
 * The request's section. Off unless `TESTIMONIALS_ENABLED` is exactly "true"; empty on any tenant
 * but `DEFAULT_TENANT_ID`; empty below three. A resolution or D1 failure is one structured log line
 * and an absent section, never a failed home page.
 */
export async function getHomeTestimonials(): Promise<PublicTestimonial[]> {
  if (process.env.TESTIMONIALS_ENABLED !== "true") return [];
  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  if (!env?.DB) return [];
  try {
    const host = (await headers()).get("host");
    const tenant = await resolveTenantFromHost(host, { DB: env.DB, AI_CACHE: env.AI_CACHE });
    if (tenant.id !== DEFAULT_TENANT_ID) return [];
    return await readHomeTestimonials(env.DB);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "testimonials_home_read_failed",
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return [];
  }
}
