// EBATT-889 AD_S1 (Sprint 3) — tables whose rows are deleted in execute (plan §6).
// Every statement counts rows reached through the target only. `?3` is the JSON
// array of sealed personal project ids (S); the dagger tables are counted again
// in counts-scrub as the exact complement. A NULL project counts by org via COALESCE.
import type { CountSpec } from "./types";

export const DELETE_COUNTS: readonly CountSpec[] = [
  // 25 delete-outcome tables (spec §8.A RA-889b seeds one row in each)
  { table: "ai_message_feedback", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM ai_message_feedback WHERE user_id = ?1 OR thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_messages", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_thread_checkpoints", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM ai_thread_checkpoints WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id = ?1)" },
  { table: "ai_threads", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM ai_threads WHERE user_id = ?1" },
  { table: "api_keys", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ?1" },
  { table: "api_usage_logs", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM api_usage_logs WHERE user_id = ?1" },
  { table: "approvals", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM approvals WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  { table: "interview_answers", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents resp ON resp.id = r.respondent_id WHERE resp.user_id = ?1)" },
  { table: "interview_artefacts", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE user_id = ?1)" },
  { table: "interview_consents", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE user_id = ?1)" },
  { table: "interview_messages", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_messages WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents resp ON resp.id = r.respondent_id WHERE resp.user_id = ?1)" },
  { table: "interview_responses", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id IN (SELECT id FROM interview_respondents WHERE user_id = ?1)" },
  { table: "interview_reviews", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_reviews WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents resp ON resp.id = r.respondent_id WHERE resp.user_id = ?1)" },
  { table: "interview_verdicts", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id IN (SELECT r.id FROM interview_responses r JOIN interview_respondents resp ON resp.id = r.respondent_id WHERE resp.user_id = ?1)" },
  { table: "memberships", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?1" },
  { table: "org_invitations", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM org_invitations WHERE lower(email) = lower((SELECT email FROM users WHERE id = ?1))" },
  { table: "package_jobs", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM package_jobs WHERE project_id IN (SELECT value FROM json_each(?3)) OR project_id IN (SELECT value FROM json_each(?4))" },
  { table: "phase_history", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM phase_history WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  { table: "project_workflows", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM project_workflows WHERE user_id = ?1" },
  { table: "projects", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM projects WHERE user_id = ?1" },
  { table: "user_datasheet_extractions", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM user_datasheet_extractions WHERE user_id = ?1" },
  { table: "user_sessions", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ?1" },
  { table: "testimonials", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM testimonials WHERE user_id = ?1" },
  { table: "workflows", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM workflows WHERE user_id = ?1" },
  { table: "design_results", outcome: "delete", sql: "SELECT COUNT(*) AS n FROM design_results WHERE workflow_id IN (SELECT value FROM json_each(?5))" },
  // 13 dagger tables — sealed-scope delete half (S); S is personal by definition
  { table: "design_packages", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM design_packages WHERE created_by = ?1 AND project_id IN (SELECT value FROM json_each(?3))" },
  { table: "doc_register", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM doc_register dr WHERE dr.user_id = ?1 AND dr.project_id IN (SELECT value FROM json_each(?3)) AND (dr.org_id = ?2 OR dr.org_id IS NULL)" },
  { table: "doc_versions", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM doc_versions dv WHERE (dv.user_id = ?1 OR dv.approved_by = ?1) AND dv.doc_id IN (SELECT dr.id FROM doc_register dr WHERE dr.project_id IN (SELECT value FROM json_each(?3)) AND (dr.org_id = ?2 OR dr.org_id IS NULL))" },
  { table: "hybrid_simulations", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM hybrid_simulations hs WHERE hs.user_id = ?1 AND (COALESCE(hs.project_context_id IN (SELECT value FROM json_each(?3)), 0) OR (hs.project_context_id IS NULL AND (hs.org_id = ?2 OR hs.org_id IS NULL)))" },
  { table: "project_contexts", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM project_contexts pc WHERE pc.id IN (SELECT value FROM json_each(?3)) AND (pc.org_id = ?2 OR pc.org_id IS NULL)" },
  { table: "project_document_uploads", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM project_document_uploads pdu WHERE pdu.user_id = ?1 AND (COALESCE(pdu.project_id IN (SELECT value FROM json_each(?3)), 0) OR (pdu.project_id IS NULL AND (pdu.org_id = ?2 OR pdu.org_id IS NULL)))" },
  { table: "quote_requests", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM quote_requests qr WHERE qr.user_id = ?1 AND qr.project_id IN (SELECT value FROM json_each(?3)) AND (qr.org_id = ?2 OR qr.org_id IS NULL)" },
  { table: "revision_events", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM revision_events WHERE (actor_id = ?1 OR lower(actor_id) = lower((SELECT email FROM users WHERE id = ?1))) AND project_id IN (SELECT value FROM json_each(?3))" },
  { table: "user_batteries", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM user_batteries ub WHERE ub.user_id = ?1 AND ub.org_id = ?2" },
  { table: "design_package_items", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM design_package_items WHERE package_id IN (SELECT dp.id FROM design_packages dp WHERE dp.created_by = ?1 AND dp.project_id IN (SELECT value FROM json_each(?3)))" },
  { table: "doc_extractions", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM doc_extractions WHERE upload_id IN (SELECT pdu.id FROM project_document_uploads pdu WHERE pdu.user_id = ?1 AND (COALESCE(pdu.project_id IN (SELECT value FROM json_each(?3)), 0) OR (pdu.project_id IS NULL AND (pdu.org_id = ?2 OR pdu.org_id IS NULL))))" },
  { table: "project_document_page_texts", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM project_document_page_texts WHERE upload_id IN (SELECT pdu.id FROM project_document_uploads pdu WHERE pdu.user_id = ?1 AND (COALESCE(pdu.project_id IN (SELECT value FROM json_each(?3)), 0) OR (pdu.project_id IS NULL AND (pdu.org_id = ?2 OR pdu.org_id IS NULL))))" },
  { table: "project_knowledge", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM project_knowledge WHERE project_id IN (SELECT value FROM json_each(?3))" },
  { table: "user_discharge_rates", outcome: "delete", detail: "sealed personal projects", sql: "SELECT COUNT(*) AS n FROM user_discharge_rates WHERE user_battery_id IN (SELECT ub.id FROM user_batteries ub WHERE ub.user_id = ?1 AND ub.org_id = ?2)" },
];
