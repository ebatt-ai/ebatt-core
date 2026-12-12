/**
 * EBATT-966 (testimonials-2026-12, TM_S2) — the testimonial store: eligibility and used kinds
 * from the account's own usage_events, the live and latest rows, the 30-day send count, insert,
 * the notice-number update, the withdrawal blanking and the home-section selection (PRD C1, C8,
 * C9, C16). Every read is tenant-scoped by the route's already-gated home tenant. No words, name
 * or email is ever logged here.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { TESTIMONIAL_FEATURES } from "./features";
import {
  canonicalContent, TESTIMONIAL_CONSENT_VERSION,
  type TestimonialFeatureId, type TestimonialNameStyle, type TestimonialRow,
} from "./types";

/** One row the submission route inserts; the status, submitted_at and consent version are set here. */
export interface NewTestimonial {
  id: string;
  tenantId: string;
  userId: string;
  body: string;
  byline: string;
  nameStyle: TestimonialNameStyle;
  companyPermission: boolean;
  featuresTicked: readonly TestimonialFeatureId[];
  featuresProven: readonly TestimonialFeatureId[];
  contentSha256: string;
}

/** The form defaults from the account: never the email (users.first_name, last_name, company_name). */
export interface AuthorPrefill {
  firstName: string | null;
  lastInitial: string | null;
  company: string | null;
}

/** Eligibility and the kinds the feature list maps to "You've used this". */
export interface CalculatorUse {
  eligible: boolean;
  kinds: string[];
}

/** The user's non-synthetic kinds in one read; eligibility is a calc.* kind (PRD C1). */
export async function readCalculatorUse(db: D1Database, userId: string): Promise<CalculatorUse> {
  const result = await db.prepare(
    `SELECT DISTINCT kind FROM usage_events WHERE user_id = ? AND synthetic = 0 ORDER BY kind`,
  ).bind(userId).all<{ kind: string }>();
  const kinds = (result.results ?? []).map((row) => row.kind);
  return { eligible: kinds.some((kind) => kind.startsWith("calc.")), kinds };
}

/** Features the account proves, in the feature-list order; assistant/search have no kind. */
export function usedFeatureIds(kindsSeen: readonly string[]): TestimonialFeatureId[] {
  const kinds = new Set(kindsSeen);
  return TESTIMONIAL_FEATURES
    .filter((feature) => feature.kinds.some((kind) => kinds.has(kind)))
    .map((feature) => feature.id);
}

/** The live row (submitted or approved), or null; one live row blocks a second send (C8). */
export async function liveTestimonial(
  db: D1Database, userId: string, tenantId: string,
): Promise<TestimonialRow | null> {
  return db.prepare(
    `SELECT * FROM testimonials
      WHERE user_id = ? AND tenant_id = ? AND status IN ('submitted', 'approved')
      ORDER BY submitted_at DESC, rowid DESC LIMIT 1`,
  ).bind(userId, tenantId).first<TestimonialRow>();
}

/** The author's latest row of any status; the mine route hides a withdrawn one (C9). */
export async function latestTestimonial(
  db: D1Database, userId: string, tenantId: string,
): Promise<TestimonialRow | null> {
  return db.prepare(
    `SELECT * FROM testimonials WHERE user_id = ? AND tenant_id = ?
      ORDER BY submitted_at DESC, rowid DESC LIMIT 1`,
  ).bind(userId, tenantId).first<TestimonialRow>();
}

/** Sends in the last 30 days, counted from the rows themselves, withdrawals included (C8, C9). */
export async function sendsInWindow(
  db: D1Database, userId: string, tenantId: string,
): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM testimonials
      WHERE user_id = ? AND tenant_id = ? AND submitted_at >= datetime('now', '-30 days')`,
  ).bind(userId, tenantId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** One insert; status, submitted_at and consent_version take the schema's values. */
export async function insertTestimonial(db: D1Database, row: NewTestimonial): Promise<void> {
  await db.prepare(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission,
        features_ticked, features_proven, content_sha256, consent_version, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
  ).bind(
    row.id, row.tenantId, row.userId, row.body, row.byline, row.nameStyle,
    row.companyPermission ? 1 : 0, JSON.stringify(row.featuresTicked),
    JSON.stringify(row.featuresProven), row.contentSha256, TESTIMONIAL_CONSENT_VERSION,
  ).run();
}

/** Stores the private notice's issue number; a failure here never fails the submission. */
export async function attachNoticeNumber(
  db: D1Database, id: string, userId: string, issueNumber: number,
): Promise<void> {
  await db.prepare(
    `UPDATE testimonials SET github_issue_number = ? WHERE id = ? AND user_id = ?`,
  ).bind(issueNumber, id, userId).run();
}

/** C9: blank the words, byline, ticks and hash; mark withdrawn and keep ids and dates. */
export async function withdrawLiveTestimonial(
  db: D1Database, userId: string, tenantId: string,
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE testimonials
        SET body = NULL, byline = NULL, features_ticked = NULL, features_proven = NULL,
            content_sha256 = NULL, status = 'withdrawn', withdrawn_at = datetime('now')
      WHERE user_id = ? AND tenant_id = ? AND status IN ('submitted', 'approved')`,
  ).bind(userId, tenantId).run();
  return (result.meta.changes ?? 0) > 0;
}

/** The form defaults; a null name makes the initial/company bylines unavailable, not an email. */
export async function authorPrefill(db: D1Database, userId: string): Promise<AuthorPrefill> {
  const row = await db.prepare(
    `SELECT first_name, last_name, company_name FROM users WHERE id = ?`,
  ).bind(userId).first<{
    first_name: string | null; last_name: string | null; company_name: string | null;
  }>();
  const first = row?.first_name?.trim() ?? "";
  const last = row?.last_name?.trim() ?? "";
  return {
    firstName: first === "" ? null : first,
    lastInitial: last === "" ? null : last.charAt(0).toUpperCase(),
    company: row?.company_name?.trim() || null,
  };
}

/** A stored JSON feature array as known ids; malformed or unknown values drop. */
export function parseFeatureIds(value: string | null): TestimonialFeatureId[] {
  if (value === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const known = new Set<string>(TESTIMONIAL_FEATURES.map((feature) => feature.id));
  return parsed.filter(
    (id): id is TestimonialFeatureId => typeof id === "string" && known.has(id),
  );
}

/** The home section's ids: approved, newest approval first, six, and none below three (C6, C16). */
export async function homeSectionIds(db: D1Database, tenantId: string): Promise<string[]> {
  const result = await db.prepare(
    `SELECT id FROM testimonials WHERE tenant_id = ? AND status = 'approved'
      ORDER BY decided_at DESC, submitted_at DESC, rowid DESC LIMIT 6`,
  ).bind(tenantId).all<{ id: string }>();
  const ids = (result.results ?? []).map((row) => row.id);
  return ids.length >= 3 ? ids : [];
}

/** The exact digest a later approval re-checks (TM_S4): canonicalContent, SHA-256, lowercase hex. */
export async function contentSha256(
  body: string, byline: string, featuresProven: readonly TestimonialFeatureId[],
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalContent(body, byline, featuresProven));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
