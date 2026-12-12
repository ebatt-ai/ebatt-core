/**
 * EBATT-898 Sprint 2 — the migrations-built deletion fixture shared by Sprints 1–3.
 * The real `migrations/*.sql` own the schema; this file seeds deterministic rows
 * (foreign keys ON, parents first) and offers the dump helpers the suites compare.
 *
 * Sprint 2 split the 481-line original by a pure move: constants and insert helpers in
 * `fixture-support.ts`, the Sprint 1 seed in `fixture-base.ts`, the scrub/keep seed in
 * `fixture-scrub.ts`. The Sprint 1 exports below are unchanged for their consumers.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { seedBase } from "./fixture-base";
import { seedScrubKeep } from "./fixture-scrub";
import { createTestD1, openMigrationTestDb } from "./schema";

export interface DeletionFixture { sqlite: SqliteDb; db: D1Database }

export {
  BUSINESS_PROJECT, OTHER, SEALED_PROJECT, TARGET,
} from "./fixture-support";

/** Every table this fixture seeds; the no-change cases dump exactly these. */
export const SEEDED_TABLES: readonly string[] = [
  "users", "organisations", "memberships", "project_contexts",
  "projects", "workflows", "project_workflows", "approvals", "phase_history",
  "design_results", "package_jobs",
  "doc_register", "doc_versions", "project_document_uploads", "project_document_page_texts", "design_packages",
  "design_package_items", "project_knowledge", "revision_events", "hybrid_simulations",
  "user_batteries", "user_discharge_rates", "quote_requests", "package_purchases",
  "doc_extractions", "threads", "quotes", "quote_letters", "lead_releases",
  "ai_threads", "ai_messages", "ai_thread_checkpoints", "ai_message_feedback",
  "api_keys", "api_usage_logs", "user_sessions", "testimonials",
  "user_datasheet_extractions", "org_invitations",
  "interview_cohorts", "interview_invitations", "interview_respondents",
  "interview_responses", "interview_answers", "interview_messages", "interview_reviews",
  "interview_verdicts", "interview_artefacts", "interview_consents",
  "atlas_manufacturers", "manufacturers", "products", "atlas_promotions",
  "atlas_review_decisions", "expert_requests", "messages", "rfis", "rfi_responses",
  "transmittals", "transmittal_recipients", "transmittal_acks", "statement_line_verdicts",
  "statement_line_verdict_history", "vendor_leads", "usage_events", "engineering_charges",
  "engineering_charge_events", "engineering_charge_defaults", "pdf_downloads",
  "design_review_orders", "offers",
];

/** O-owned rows in every table the batch can touch; `where` uses O's natural key. */
export const CONTROL_ROWS: ReadonlyArray<{ table: string; where: string }> = [
  { table: "users", where: "id = 'u_ad_other'" },
  { table: "organisations", where: "id = 'org_u_u_ad_other'" },
  { table: "organisations", where: "id = 'org_ad_business'" },
  { table: "organisations", where: "id = 'org_ad_vendor'" },
  { table: "memberships", where: "user_id = 'u_ad_other'" },
  { table: "project_contexts", where: "id = 'pc_o_ad'" },
  { table: "projects", where: "id = 'proj_o_ad'" },
  { table: "workflows", where: "id = 'wf_o_ad'" },
  { table: "project_workflows", where: "id = 'pw_o_ad'" },
  { table: "approvals", where: "workflow_id = 'wf_o_ad'" },
  { table: "phase_history", where: "workflow_id = 'wf_o_ad'" },
  { table: "design_results", where: "workflow_id = 'wf_o_ad'" },
  { table: "package_jobs", where: "project_id = 'pw_o_ad'" },
  { table: "doc_register", where: "id = 'dr_o_ad'" },
  { table: "doc_versions", where: "id = 'dv_o_ad'" },
  { table: "project_document_uploads", where: "id = 'pdu_o_ad'" },
  { table: "project_document_page_texts", where: "upload_id = 'pdu_o_ad'" },
  { table: "design_packages", where: "id = 'dp_o_ad'" },
  { table: "design_package_items", where: "id = 'dpi_o_ad'" },
  { table: "project_knowledge", where: "id = 'pk_o_ad'" },
  { table: "revision_events", where: "project_id = 'pc_o_ad'" },
  { table: "hybrid_simulations", where: "id = 'hs_o_ad'" },
  { table: "user_batteries", where: "id = 'ub_o_ad'" },
  { table: "user_discharge_rates", where: "user_battery_id = 'ub_o_ad'" },
  { table: "quote_requests", where: "id = 'qr_o_ad'" },
  { table: "package_purchases", where: "id = 9201" },
  { table: "doc_extractions", where: "id = 'de_o_ad'" },
  { table: "threads", where: "created_by = 'u_ad_other'" },
  { table: "ai_threads", where: "id = 'thread_o_ad'" },
  { table: "ai_messages", where: "thread_id = 'thread_o_ad'" },
  { table: "ai_thread_checkpoints", where: "thread_id = 'thread_o_ad'" },
  { table: "ai_message_feedback", where: "id = 'fb_o_ad'" },
  { table: "api_keys", where: "user_id = 'u_ad_other'" },
  { table: "api_usage_logs", where: "id = 'aul_o_ad'" },
  { table: "user_sessions", where: "id = 'sess_o_ad'" },
  { table: "testimonials", where: "id = 't_o_ad'" },
  { table: "user_datasheet_extractions", where: "id = 'ude_o_ad'" },
  { table: "org_invitations", where: "id = 'oi_o_ad'" },
  { table: "interview_cohorts", where: "id = 'coh_o_ad'" },
  { table: "interview_invitations", where: "id = 'inv_o_ad'" },
  { table: "interview_respondents", where: "id = 'resp_o_ad'" },
  { table: "interview_responses", where: "id = 'ir_o_ad'" },
  { table: "interview_answers", where: "id = 'ia_o_ad'" },
  { table: "interview_messages", where: "id = 'im_o_ad'" },
  { table: "interview_reviews", where: "id = 'irv_o_ad'" },
  { table: "interview_verdicts", where: "id = 'iver_o_ad'" },
  { table: "interview_artefacts", where: "id = 'art_o_ad'" },
  { table: "interview_consents", where: "id = 'con_o_ad'" },
  { table: "atlas_promotions", where: "promoted_by = 'u_ad_other'" },
  { table: "atlas_review_decisions", where: "reviewer_user_id = 'u_ad_other'" },
  { table: "expert_requests", where: "user_id = 'u_ad_other'" },
  { table: "messages", where: "id = 'msg_o_business'" },
  { table: "rfis", where: "id = 'rfi_o_ad'" },
  { table: "rfi_responses", where: "id = 'rr_o_ad'" },
  { table: "transmittals", where: "id = 'tr_o_ad'" },
  { table: "transmittal_recipients", where: "id = 'trr_o_ad'" },
  { table: "transmittal_acks", where: "id = 'tra_o_ad'" },
  { table: "statement_line_verdicts", where: "decided_by = 'u_ad_other'" },
  { table: "statement_line_verdict_history", where: "decided_by = 'u_ad_other'" },
  { table: "vendor_leads", where: "user_id = 'u_ad_other'" },
  { table: "usage_events", where: "user_id = 'u_ad_other'" },
  { table: "engineering_charges", where: "id = 'ec_o_ad'" },
  { table: "engineering_charge_events", where: "id = 'ece_o_ad'" },
  { table: "pdf_downloads", where: "id = 9802" },
  { table: "design_review_orders", where: "id = 'dro_o_ad'" },
  { table: "offers", where: "id = 'ofr_o_ad'" },
];

/** A full ordered dump of `tables`, used by the no-change cases (test 6/7). */
export function dumpTables(
  sqlite: SqliteDb, tables: readonly string[],
): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const table of tables) {
    const rows = sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
    out[table] = rows.map((row) => ({ ...row }));
  }
  return out;
}

/** Opens the migrations-built schema with foreign keys ON and seeds both fixture parts. */
export async function openDeletionFixture(): Promise<DeletionFixture> {
  const sqlite = openMigrationTestDb();
  sqlite.exec("PRAGMA foreign_keys = ON");
  const db = createTestD1(sqlite);
  await seedBase(sqlite);
  seedScrubKeep(sqlite);
  return { sqlite, db };
}
