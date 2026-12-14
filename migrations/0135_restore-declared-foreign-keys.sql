-- Migration 0135 (DRAFT, owner review, issue #2456): restore production's missing foreign keys.
--
-- DO NOT MERGE OR APPLY without the owner's explicit yes. Runbook, backup and the owner's decisions:
-- docs/ops/fk-restore-2456.md.
--
-- WHY. The July 2026 database swap (36c623311, EBATT-336) exported, edited and re-imported production
-- and removed every REFERENCES clause. 48 tables still lack 84 declared keys. A database built from
-- these files has them, so CI tests a stricter schema than customers use. ai_message_feedback,
-- battery_current_maps and battery_module_tables kept their keys; they are rebuilt unchanged because
-- they reference tables that are dropped here.
--
-- METHOD. D1 refuses to drop a table that has populated foreign-key children (error 7500), and a drop
-- fires ON DELETE CASCADE, which would silently empty the child. So every table is copied to a plain
-- _fk0135_ table, dropped children first, recreated parents first, and refilled. The same file works
-- on production (no keys) and on a database built from the migrations (all keys present).
--
-- ONE KEY IS NOT RESTORED: hybrid_simulations.user_id -> users(id). The app saves a signed-out
-- simulation under the id 'anonymous', which has no users row, so the key would make every signed-out
-- simulation fail. This file removes it from the migrations' schema too, so both shapes agree.
--
-- APPLY with `wrangler d1 migrations apply`, which sends the file as one transaction. Any failed guard
-- or key rolls the whole file back. Never use PRAGMA foreign_keys = OFF; remote D1 ignores it.

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE _fk0135_guard (what TEXT NOT NULL, n INTEGER NOT NULL CHECK (n = 0));

-- 1. These tables already reference a table rebuilt below and are not rebuilt themselves. They were
--    empty in production on 2026-12-12; a row in any of them stops the migration here.
INSERT INTO _fk0135_guard SELECT 'must be empty: engineering_charges', COUNT(*) FROM engineering_charges;
INSERT INTO _fk0135_guard SELECT 'must be empty: quotes', COUNT(*) FROM quotes;
INSERT INTO _fk0135_guard SELECT 'must be empty: rfi_links', COUNT(*) FROM rfi_links;
INSERT INTO _fk0135_guard SELECT 'must be empty: rfi_responses', COUNT(*) FROM rfi_responses;
INSERT INTO _fk0135_guard SELECT 'must be empty: rfq_invitations', COUNT(*) FROM rfq_invitations;
INSERT INTO _fk0135_guard SELECT 'must be empty: transmittal_items', COUNT(*) FROM transmittal_items;
INSERT INTO _fk0135_guard SELECT 'must be empty: transmittals', COUNT(*) FROM transmittals;

-- 2. Copy every row aside.
CREATE TABLE _fk0135_ai_threads AS SELECT * FROM ai_threads;
CREATE TABLE _fk0135_api_keys AS SELECT * FROM api_keys;
CREATE TABLE _fk0135_atlas_audit_log AS SELECT * FROM atlas_audit_log;
CREATE TABLE _fk0135_atlas_evidence_chunks AS SELECT * FROM atlas_evidence_chunks;
CREATE TABLE _fk0135_atlas_manufacturer_curation AS SELECT * FROM atlas_manufacturer_curation;
CREATE TABLE _fk0135_atlas_products AS SELECT * FROM atlas_products;
CREATE TABLE _fk0135_atlas_review_decisions AS SELECT * FROM atlas_review_decisions;
CREATE TABLE _fk0135_datasheet_extractions AS SELECT * FROM datasheet_extractions;
CREATE TABLE _fk0135_doc_register AS SELECT * FROM doc_register;
CREATE TABLE _fk0135_hybrid_simulations AS SELECT * FROM hybrid_simulations;
CREATE TABLE _fk0135_manufacturer_profiles AS SELECT * FROM manufacturer_profiles;
CREATE TABLE _fk0135_manufacturer_users AS SELECT * FROM manufacturer_users;
CREATE TABLE _fk0135_messages AS SELECT * FROM messages;
CREATE TABLE _fk0135_package_purchases AS SELECT * FROM package_purchases;
CREATE TABLE _fk0135_pdf_downloads AS SELECT * FROM pdf_downloads;
CREATE TABLE _fk0135_project_workflows AS SELECT * FROM project_workflows;
CREATE TABLE _fk0135_quote_requests AS SELECT * FROM quote_requests;
CREATE TABLE _fk0135_user_batteries AS SELECT * FROM user_batteries;
CREATE TABLE _fk0135_user_datasheet_extractions AS SELECT * FROM user_datasheet_extractions;
CREATE TABLE _fk0135_user_sessions AS SELECT * FROM user_sessions;
CREATE TABLE _fk0135_vendor_leads AS SELECT * FROM vendor_leads;
CREATE TABLE _fk0135_vendor_listings AS SELECT * FROM vendor_listings;
CREATE TABLE _fk0135_vendor_services AS SELECT * FROM vendor_services;
CREATE TABLE _fk0135_ai_messages AS SELECT * FROM ai_messages;
CREATE TABLE _fk0135_ai_thread_checkpoints AS SELECT * FROM ai_thread_checkpoints;
CREATE TABLE _fk0135_atlas_certificates AS SELECT * FROM atlas_certificates;
CREATE TABLE _fk0135_atlas_confidence_scores AS SELECT * FROM atlas_confidence_scores;
CREATE TABLE _fk0135_atlas_incidents AS SELECT * FROM atlas_incidents;
CREATE TABLE _fk0135_atlas_reference_projects AS SELECT * FROM atlas_reference_projects;
CREATE TABLE _fk0135_batteries AS SELECT * FROM batteries;
CREATE TABLE _fk0135_design_packages AS SELECT * FROM design_packages;
CREATE TABLE _fk0135_expert_requests AS SELECT * FROM expert_requests;
CREATE TABLE _fk0135_manufacturer_sessions AS SELECT * FROM manufacturer_sessions;
CREATE TABLE _fk0135_package_jobs AS SELECT * FROM package_jobs;
CREATE TABLE _fk0135_project_document_uploads AS SELECT * FROM project_document_uploads;
CREATE TABLE _fk0135_project_knowledge AS SELECT * FROM project_knowledge;
CREATE TABLE _fk0135_quote_request_manufacturers AS SELECT * FROM quote_request_manufacturers;
CREATE TABLE _fk0135_rfq_schedule_documents AS SELECT * FROM rfq_schedule_documents;
CREATE TABLE _fk0135_user_discharge_rates AS SELECT * FROM user_discharge_rates;
CREATE TABLE _fk0135_ai_message_feedback AS SELECT * FROM ai_message_feedback;
CREATE TABLE _fk0135_atlas_confidence_components AS SELECT * FROM atlas_confidence_components;
CREATE TABLE _fk0135_battery_current_maps AS SELECT * FROM battery_current_maps;
CREATE TABLE _fk0135_battery_documents AS SELECT * FROM battery_documents;
CREATE TABLE _fk0135_battery_module_tables AS SELECT * FROM battery_module_tables;
CREATE TABLE _fk0135_design_package_items AS SELECT * FROM design_package_items;
CREATE TABLE _fk0135_discharge_rates AS SELECT * FROM discharge_rates;
CREATE TABLE _fk0135_doc_extractions AS SELECT * FROM doc_extractions;
CREATE TABLE _fk0135_doc_versions AS SELECT * FROM doc_versions;
CREATE TABLE _fk0135_quote_responses AS SELECT * FROM quote_responses;
CREATE TABLE _fk0135_message_attachments AS SELECT * FROM message_attachments;
CREATE TABLE _fk0135_revision_events AS SELECT * FROM revision_events;

-- 3. Two package purchases (ids 1 and 2) name projects that were deleted. Clear those two references,
--    as account deletion does. Any other orphan is left alone, so its key fails and rolls back.
UPDATE _fk0135_package_purchases SET project_id = NULL
 WHERE id IN (1, 2) AND project_id NOT IN (SELECT id FROM project_contexts);

-- 3b. No other row may break a restored key. Without this check D1 reports only 'internal error' when
--     the transaction commits. docs/ops/fk-restore-2456-preflight.sql names the key and the rows.
INSERT INTO _fk0135_guard SELECT 'ai_threads.project_context_id', COUNT(*) FROM _fk0135_ai_threads c
 WHERE c.project_context_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_context_id);
INSERT INTO _fk0135_guard SELECT 'ai_threads.tenant_id', COUNT(*) FROM _fk0135_ai_threads c
 WHERE c.tenant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tenants p WHERE p.id = c.tenant_id);
INSERT INTO _fk0135_guard SELECT 'ai_threads.user_id', COUNT(*) FROM _fk0135_ai_threads c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'api_keys.user_id', COUNT(*) FROM _fk0135_api_keys c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'atlas_audit_log.citation_id', COUNT(*) FROM _fk0135_atlas_audit_log c
 WHERE c.citation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_citations p WHERE p.citation_id = c.citation_id);
INSERT INTO _fk0135_guard SELECT 'atlas_evidence_chunks.citation_id', COUNT(*) FROM _fk0135_atlas_evidence_chunks c
 WHERE c.citation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_citations p WHERE p.citation_id = c.citation_id);
INSERT INTO _fk0135_guard SELECT 'atlas_manufacturer_curation.manufacturer_id', COUNT(*) FROM _fk0135_atlas_manufacturer_curation c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_products.manufacturer_id', COUNT(*) FROM _fk0135_atlas_products c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_review_decisions.manufacturer_id', COUNT(*) FROM _fk0135_atlas_review_decisions c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'datasheet_extractions.manufacturer_id', COUNT(*) FROM _fk0135_datasheet_extractions c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'doc_register.project_id', COUNT(*) FROM _fk0135_doc_register c
 WHERE c.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_id);
INSERT INTO _fk0135_guard SELECT 'doc_register.user_id', COUNT(*) FROM _fk0135_doc_register c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'hybrid_simulations.project_context_id', COUNT(*) FROM _fk0135_hybrid_simulations c
 WHERE c.project_context_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_context_id);
INSERT INTO _fk0135_guard SELECT 'manufacturer_profiles.manufacturer_id', COUNT(*) FROM _fk0135_manufacturer_profiles c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'manufacturer_users.manufacturer_id', COUNT(*) FROM _fk0135_manufacturer_users c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'messages.thread_id', COUNT(*) FROM _fk0135_messages c
 WHERE c.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM threads p WHERE p.id = c.thread_id);
INSERT INTO _fk0135_guard SELECT 'package_purchases.project_id', COUNT(*) FROM _fk0135_package_purchases c
 WHERE c.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_id);
INSERT INTO _fk0135_guard SELECT 'package_purchases.user_id', COUNT(*) FROM _fk0135_package_purchases c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'pdf_downloads.credit_transaction_id', COUNT(*) FROM _fk0135_pdf_downloads c
 WHERE c.credit_transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM credits p WHERE p.id = c.credit_transaction_id);
INSERT INTO _fk0135_guard SELECT 'pdf_downloads.user_id', COUNT(*) FROM _fk0135_pdf_downloads c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'project_workflows.user_id', COUNT(*) FROM _fk0135_project_workflows c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'quote_requests.accepted_response_id', COUNT(*) FROM _fk0135_quote_requests c
 WHERE c.accepted_response_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quote_responses p WHERE p.id = c.accepted_response_id);
INSERT INTO _fk0135_guard SELECT 'quote_requests.project_id', COUNT(*) FROM _fk0135_quote_requests c
 WHERE c.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_id);
INSERT INTO _fk0135_guard SELECT 'user_batteries.user_id', COUNT(*) FROM _fk0135_user_batteries c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'user_datasheet_extractions.user_id', COUNT(*) FROM _fk0135_user_datasheet_extractions c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'user_sessions.user_id', COUNT(*) FROM _fk0135_user_sessions c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'vendor_leads.vendor_id', COUNT(*) FROM _fk0135_vendor_leads c
 WHERE c.vendor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.vendor_id);
INSERT INTO _fk0135_guard SELECT 'vendor_listings.manufacturer_id', COUNT(*) FROM _fk0135_vendor_listings c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'vendor_services.manufacturer_id', COUNT(*) FROM _fk0135_vendor_services c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'ai_messages.thread_id', COUNT(*) FROM _fk0135_ai_messages c
 WHERE c.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_threads p WHERE p.id = c.thread_id);
INSERT INTO _fk0135_guard SELECT 'ai_thread_checkpoints.thread_id', COUNT(*) FROM _fk0135_ai_thread_checkpoints c
 WHERE c.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_threads p WHERE p.id = c.thread_id);
INSERT INTO _fk0135_guard SELECT 'atlas_certificates.citation_id', COUNT(*) FROM _fk0135_atlas_certificates c
 WHERE c.citation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_citations p WHERE p.citation_id = c.citation_id);
INSERT INTO _fk0135_guard SELECT 'atlas_certificates.manufacturer_id', COUNT(*) FROM _fk0135_atlas_certificates c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_certificates.product_id', COUNT(*) FROM _fk0135_atlas_certificates c
 WHERE c.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_products p WHERE p.product_id = c.product_id);
INSERT INTO _fk0135_guard SELECT 'atlas_confidence_scores.manufacturer_id', COUNT(*) FROM _fk0135_atlas_confidence_scores c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_confidence_scores.product_id', COUNT(*) FROM _fk0135_atlas_confidence_scores c
 WHERE c.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_products p WHERE p.product_id = c.product_id);
INSERT INTO _fk0135_guard SELECT 'atlas_incidents.citation_id', COUNT(*) FROM _fk0135_atlas_incidents c
 WHERE c.citation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_citations p WHERE p.citation_id = c.citation_id);
INSERT INTO _fk0135_guard SELECT 'atlas_incidents.manufacturer_id', COUNT(*) FROM _fk0135_atlas_incidents c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_incidents.product_id', COUNT(*) FROM _fk0135_atlas_incidents c
 WHERE c.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_products p WHERE p.product_id = c.product_id);
INSERT INTO _fk0135_guard SELECT 'atlas_reference_projects.citation_id', COUNT(*) FROM _fk0135_atlas_reference_projects c
 WHERE c.citation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_citations p WHERE p.citation_id = c.citation_id);
INSERT INTO _fk0135_guard SELECT 'atlas_reference_projects.manufacturer_id', COUNT(*) FROM _fk0135_atlas_reference_projects c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_manufacturers p WHERE p.manufacturer_id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'atlas_reference_projects.product_id', COUNT(*) FROM _fk0135_atlas_reference_projects c
 WHERE c.product_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_products p WHERE p.product_id = c.product_id);
INSERT INTO _fk0135_guard SELECT 'batteries.manufacturer_id', COUNT(*) FROM _fk0135_batteries c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'batteries.source_extraction_id', COUNT(*) FROM _fk0135_batteries c
 WHERE c.source_extraction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM datasheet_extractions p WHERE p.id = c.source_extraction_id);
INSERT INTO _fk0135_guard SELECT 'design_packages.purchase_id', COUNT(*) FROM _fk0135_design_packages c
 WHERE c.purchase_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM package_purchases p WHERE p.id = c.purchase_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.doc_register_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.doc_register_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.doc_register_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.expert_user_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.expert_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.expert_user_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.project_context_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.project_context_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_context_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.tenant_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.tenant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tenants p WHERE p.id = c.tenant_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.thread_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM threads p WHERE p.id = c.thread_id);
INSERT INTO _fk0135_guard SELECT 'expert_requests.user_id', COUNT(*) FROM _fk0135_expert_requests c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'manufacturer_sessions.manufacturer_user_id', COUNT(*) FROM _fk0135_manufacturer_sessions c
 WHERE c.manufacturer_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturer_users p WHERE p.id = c.manufacturer_user_id);
INSERT INTO _fk0135_guard SELECT 'package_jobs.created_by', COUNT(*) FROM _fk0135_package_jobs c
 WHERE c.created_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.created_by);
INSERT INTO _fk0135_guard SELECT 'package_jobs.project_id', COUNT(*) FROM _fk0135_package_jobs c
 WHERE c.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_workflows p WHERE p.id = c.project_id);
INSERT INTO _fk0135_guard SELECT 'project_document_uploads.superseded_by_doc_register_id', COUNT(*) FROM _fk0135_project_document_uploads c
 WHERE c.superseded_by_doc_register_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.superseded_by_doc_register_id);
INSERT INTO _fk0135_guard SELECT 'project_document_uploads.user_id', COUNT(*) FROM _fk0135_project_document_uploads c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'project_document_uploads.workflow_id', COUNT(*) FROM _fk0135_project_document_uploads c
 WHERE c.workflow_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_workflows p WHERE p.id = c.workflow_id);
INSERT INTO _fk0135_guard SELECT 'project_knowledge.source_doc_id', COUNT(*) FROM _fk0135_project_knowledge c
 WHERE c.source_doc_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.source_doc_id);
INSERT INTO _fk0135_guard SELECT 'quote_request_manufacturers.manufacturer_id', COUNT(*) FROM _fk0135_quote_request_manufacturers c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'quote_request_manufacturers.quote_request_id', COUNT(*) FROM _fk0135_quote_request_manufacturers c
 WHERE c.quote_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quote_requests p WHERE p.id = c.quote_request_id);
INSERT INTO _fk0135_guard SELECT 'rfq_schedule_documents.doc_id', COUNT(*) FROM _fk0135_rfq_schedule_documents c
 WHERE c.doc_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.doc_id);
INSERT INTO _fk0135_guard SELECT 'rfq_schedule_documents.manufacturer_id', COUNT(*) FROM _fk0135_rfq_schedule_documents c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'rfq_schedule_documents.quote_request_id', COUNT(*) FROM _fk0135_rfq_schedule_documents c
 WHERE c.quote_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quote_requests p WHERE p.id = c.quote_request_id);
INSERT INTO _fk0135_guard SELECT 'user_discharge_rates.user_battery_id', COUNT(*) FROM _fk0135_user_discharge_rates c
 WHERE c.user_battery_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM user_batteries p WHERE p.id = c.user_battery_id);
INSERT INTO _fk0135_guard SELECT 'atlas_confidence_components.score_id', COUNT(*) FROM _fk0135_atlas_confidence_components c
 WHERE c.score_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM atlas_confidence_scores p WHERE p.score_id = c.score_id);
INSERT INTO _fk0135_guard SELECT 'battery_documents.battery_id', COUNT(*) FROM _fk0135_battery_documents c
 WHERE c.battery_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM batteries p WHERE p.id = c.battery_id);
INSERT INTO _fk0135_guard SELECT 'battery_documents.manufacturer_id', COUNT(*) FROM _fk0135_battery_documents c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'design_package_items.doc_id', COUNT(*) FROM _fk0135_design_package_items c
 WHERE c.doc_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.doc_id);
INSERT INTO _fk0135_guard SELECT 'design_package_items.package_id', COUNT(*) FROM _fk0135_design_package_items c
 WHERE c.package_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM design_packages p WHERE p.id = c.package_id);
INSERT INTO _fk0135_guard SELECT 'discharge_rates.battery_id', COUNT(*) FROM _fk0135_discharge_rates c
 WHERE c.battery_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM batteries p WHERE p.id = c.battery_id);
INSERT INTO _fk0135_guard SELECT 'doc_extractions.upload_id', COUNT(*) FROM _fk0135_doc_extractions c
 WHERE c.upload_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_document_uploads p WHERE p.id = c.upload_id);
INSERT INTO _fk0135_guard SELECT 'doc_versions.doc_id', COUNT(*) FROM _fk0135_doc_versions c
 WHERE c.doc_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.doc_id);
INSERT INTO _fk0135_guard SELECT 'doc_versions.upload_id', COUNT(*) FROM _fk0135_doc_versions c
 WHERE c.upload_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_document_uploads p WHERE p.id = c.upload_id);
INSERT INTO _fk0135_guard SELECT 'doc_versions.user_id', COUNT(*) FROM _fk0135_doc_versions c
 WHERE c.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users p WHERE p.id = c.user_id);
INSERT INTO _fk0135_guard SELECT 'quote_responses.battery_id', COUNT(*) FROM _fk0135_quote_responses c
 WHERE c.battery_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM batteries p WHERE p.id = c.battery_id);
INSERT INTO _fk0135_guard SELECT 'quote_responses.manufacturer_id', COUNT(*) FROM _fk0135_quote_responses c
 WHERE c.manufacturer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturers p WHERE p.id = c.manufacturer_id);
INSERT INTO _fk0135_guard SELECT 'quote_responses.manufacturer_user_id', COUNT(*) FROM _fk0135_quote_responses c
 WHERE c.manufacturer_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM manufacturer_users p WHERE p.id = c.manufacturer_user_id);
INSERT INTO _fk0135_guard SELECT 'quote_responses.quote_request_id', COUNT(*) FROM _fk0135_quote_responses c
 WHERE c.quote_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quote_requests p WHERE p.id = c.quote_request_id);
INSERT INTO _fk0135_guard SELECT 'message_attachments.message_id', COUNT(*) FROM _fk0135_message_attachments c
 WHERE c.message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages p WHERE p.id = c.message_id);
INSERT INTO _fk0135_guard SELECT 'message_attachments.version_id', COUNT(*) FROM _fk0135_message_attachments c
 WHERE c.version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_versions p WHERE p.id = c.version_id);
INSERT INTO _fk0135_guard SELECT 'revision_events.doc_id', COUNT(*) FROM _fk0135_revision_events c
 WHERE c.doc_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_register p WHERE p.id = c.doc_id);
INSERT INTO _fk0135_guard SELECT 'revision_events.project_id', COUNT(*) FROM _fk0135_revision_events c
 WHERE c.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_contexts p WHERE p.id = c.project_id);
INSERT INTO _fk0135_guard SELECT 'revision_events.version_id', COUNT(*) FROM _fk0135_revision_events c
 WHERE c.version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doc_versions p WHERE p.id = c.version_id);

-- 4. Remember the AUTOINCREMENT counters, so a deleted row's id is never reused.
CREATE TABLE _fk0135_seq AS SELECT name, seq FROM sqlite_sequence
 WHERE name IN ('datasheet_extractions', 'manufacturer_profiles', 'package_purchases', 'pdf_downloads', 'batteries', 'user_discharge_rates');

-- 5. Drop, children first. quote_requests and quote_responses reference each other, so break that
--    loop first; step 7 restores the value from the copy.
UPDATE quote_requests SET accepted_response_id = NULL WHERE accepted_response_id IS NOT NULL;
DROP TABLE revision_events;
DROP TABLE message_attachments;
DROP TABLE quote_responses;
DROP TABLE doc_versions;
DROP TABLE doc_extractions;
DROP TABLE discharge_rates;
DROP TABLE design_package_items;
DROP TABLE battery_module_tables;
DROP TABLE battery_documents;
DROP TABLE battery_current_maps;
DROP TABLE atlas_confidence_components;
DROP TABLE ai_message_feedback;
DROP TABLE user_discharge_rates;
DROP TABLE rfq_schedule_documents;
DROP TABLE quote_request_manufacturers;
DROP TABLE project_knowledge;
DROP TABLE project_document_uploads;
DROP TABLE package_jobs;
DROP TABLE manufacturer_sessions;
DROP TABLE expert_requests;
DROP TABLE design_packages;
DROP TABLE batteries;
DROP TABLE atlas_reference_projects;
DROP TABLE atlas_incidents;
DROP TABLE atlas_confidence_scores;
DROP TABLE atlas_certificates;
DROP TABLE ai_thread_checkpoints;
DROP TABLE ai_messages;
DROP TABLE vendor_services;
DROP TABLE vendor_listings;
DROP TABLE vendor_leads;
DROP TABLE user_sessions;
DROP TABLE user_datasheet_extractions;
DROP TABLE user_batteries;
DROP TABLE quote_requests;
DROP TABLE project_workflows;
DROP TABLE pdf_downloads;
DROP TABLE package_purchases;
DROP TABLE messages;
DROP TABLE manufacturer_users;
DROP TABLE manufacturer_profiles;
DROP TABLE hybrid_simulations;
DROP TABLE doc_register;
DROP TABLE datasheet_extractions;
DROP TABLE atlas_review_decisions;
DROP TABLE atlas_products;
DROP TABLE atlas_manufacturer_curation;
DROP TABLE atlas_evidence_chunks;
DROP TABLE atlas_audit_log;
DROP TABLE api_keys;
DROP TABLE ai_threads;

-- 6. Recreate every table with its declared keys.
CREATE TABLE ai_threads (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  project_context_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active', 'archived', 'deleted')),
  total_turns INTEGER NOT NULL DEFAULT 0,
  last_compacted_at INTEGER,
  last_message_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  archived_at INTEGER,
  deleted_at INTEGER, pending_turns INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (project_context_id) REFERENCES project_contexts(id)
) STRICT;

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  permissions TEXT NOT NULL DEFAULT 'calculate',
  rate_limit_tier TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE atlas_audit_log (
  log_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('manufacturer','product','certificate','reference_project','incident','confidence_score','prompt_version','eval_run')),
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create','update','delete','approve','reject','decay_recompute')),
  actor TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

CREATE TABLE atlas_evidence_chunks (
  chunk_id CHAR(64) PRIMARY KEY,
  citation_id CHAR(64) NOT NULL REFERENCES atlas_citations(citation_id),
  chunk_text TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_dim INTEGER NOT NULL,
  indexed_at TEXT NOT NULL
);

CREATE TABLE atlas_manufacturer_curation (
  manufacturer_id TEXT PRIMARY KEY REFERENCES atlas_manufacturers(manufacturer_id),
  tier INTEGER CHECK (tier IS NULL OR (tier BETWEEN 1 AND 4)),
  tier_set_by TEXT,
  tier_rationale TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE atlas_products (
  product_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  chemistry TEXT NOT NULL CHECK (chemistry IN ('lead_acid','vrla','lifepo4','nmc','lto','sodium_ion','nickel_cadmium','flow_vanadium','flow_iron','other')),
  application_type TEXT NOT NULL CHECK (application_type IN ('telecom_dc','data_centre_ups','substation_backup','off_grid','solar_storage_hybrid','building_backup')),
  model_number TEXT NOT NULL,
  voltage_nominal REAL,
  capacity_ah REAL,
  form_factor TEXT CHECK (form_factor IN ('cell','block','module','cabinet','rack')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, source_url TEXT, source_pdf_sha256 TEXT);

CREATE TABLE atlas_review_decisions (
  decision_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  reviewer_user_id TEXT NOT NULL,
  reviewer_email TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve','reject')),
  reason TEXT,
  source_balance_at_decision INTEGER NOT NULL CHECK (source_balance_at_decision IN (0,1)),
  composite_at_decision REAL,
  decided_at TEXT NOT NULL
);

CREATE TABLE datasheet_extractions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  extraction_model TEXT NOT NULL,
  extraction_confidence REAL,
  batteries_extracted INTEGER DEFAULT 0,
  discharge_rates_extracted INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'approved', 'rejected', 'failed')),
  extracted_data_json TEXT,
  error_message TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE doc_register (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  originator TEXT NOT NULL DEFAULT 'USER' CHECK(originator IN ('USER','SUPPLIER','STAFF','SYSTEM')),
  current_rev INTEGER NOT NULL DEFAULT 1,
  current_status TEXT NOT NULL DEFAULT 'S0' CHECK(current_status IN ('S0','S1','S2','S3','S4','S5')),
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()), org_id TEXT REFERENCES organisations(id),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(project_id, doc_number)
) STRICT;

CREATE TABLE hybrid_simulations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_workflow_id TEXT,
  topology INTEGER NOT NULL,
  control_mode INTEGER NOT NULL DEFAULT 1,
  latitude REAL NOT NULL,
  seed INTEGER NOT NULL,
  input_json TEXT NOT NULL,
  summary_json TEXT,
  r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT, contact_email TEXT, contact_name TEXT, contact_company TEXT, contact_phone TEXT, request_discussion INTEGER DEFAULT 0, request_quote INTEGER DEFAULT 0, lead_captured INTEGER DEFAULT 0, project_context_id TEXT REFERENCES project_contexts(id), org_id TEXT REFERENCES organisations(id)
);

CREATE TABLE manufacturer_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
    regions_served TEXT NOT NULL DEFAULT '[]',
    chemistries_offered TEXT NOT NULL DEFAULT '[]',
    min_order_value_usd INTEGER,
    typical_lead_time_days INTEGER,
    accepts_rfq INTEGER NOT NULL DEFAULT 1,
    max_capacity_ah REAL,
    min_capacity_ah REAL,
    voltage_ranges TEXT DEFAULT '[]',
    certifications TEXT DEFAULT '[]',
    profile_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (profile_status IN ('pending', 'active', 'suspended')),
    notes TEXT,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE TABLE manufacturer_users (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  email TEXT NOT NULL UNIQUE,
  first_name TEXT,
  last_name TEXT,
  role TEXT NOT NULL DEFAULT 'sales_rep' CHECK (role IN ('sales_rep', 'admin', 'viewer')),
  email_verified INTEGER NOT NULL DEFAULT 0,
  last_login INTEGER,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'deleted', 'pending')),
  created_at INTEGER DEFAULT (unixepoch()),
  updated_at INTEGER DEFAULT (unixepoch()),
  verification_token TEXT,
  verification_expires INTEGER
) STRICT;

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  direction TEXT NOT NULL
    CHECK(direction IN ('INBOUND','OUTBOUND','INTERNAL')),
  channel TEXT NOT NULL
    CHECK(channel IN ('PORTAL','EMAIL','SYSTEM')),
  from_party_id TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by TEXT NOT NULL,
  in_reply_to_message_id TEXT,
  FOREIGN KEY (thread_id) REFERENCES threads(id)
) STRICT;

CREATE TABLE package_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  purchase_type TEXT NOT NULL DEFAULT 'credits'
    CHECK (purchase_type IN ('credits', 'stripe_checkout')),
  credits_deducted INTEGER NOT NULL DEFAULT 0,
  stripe_session_id TEXT,
  amount_cents INTEGER,
  purchased_at TEXT NOT NULL DEFAULT (datetime('now')), project_id TEXT REFERENCES project_contexts(id), regeneration_expires_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE pdf_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  calculator_type TEXT NOT NULL CHECK (calculator_type IN ('ieee485', 'hydrogen-venting')),
  pdf_tier TEXT NOT NULL CHECK (pdf_tier IN ('draft', 'submission')),
  calculation_hash TEXT NOT NULL,
  download_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  user_agent TEXT,
  download_ip TEXT,
  credits_deducted INTEGER DEFAULT 0,
  credit_transaction_id INTEGER REFERENCES credits(id),
  file_size_bytes INTEGER,
  generation_time_ms INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
, tenant_id TEXT NOT NULL DEFAULT 'ebatt');

CREATE TABLE project_workflows (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_type TEXT,
  requirements_json TEXT,
  selected_battery_id TEXT,
  selected_battery_source TEXT,
  workflow_state TEXT NOT NULL DEFAULT 'requirements',
  completed_steps TEXT NOT NULL DEFAULT '[]',
  sizing_result_json TEXT,
  spatial_result_json TEXT,
  quote_request_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE TABLE quote_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_data_json TEXT,
    chemistry TEXT CHECK (chemistry IN ('VRLA', 'LiFePO4', 'NiCd', 'VLA', 'any')),
    system_voltage INTEGER,
    min_capacity_ah REAL,
    quantity INTEGER NOT NULL DEFAULT 1,
    cells_per_string INTEGER,
    application_type TEXT,
    delivery_region TEXT
        CHECK (delivery_region IN ('north_america', 'europe', 'asia_pacific', 'middle_east', 'latin_america', 'africa')),
    delivery_country TEXT,
    delivery_city TEXT,
    required_by_date TEXT,
    urgency TEXT NOT NULL DEFAULT 'standard'
        CHECK (urgency IN ('urgent', 'standard', 'flexible')),
    requirements_text TEXT,
    design_constraints_json TEXT,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'submitted', 'sent', 'responses_received', 'completed', 'expired', 'cancelled')),
    sent_at INTEGER,
    expires_at INTEGER,
    response_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()),
    accepted_response_id TEXT REFERENCES quote_responses(id),
    accepted_at INTEGER,
    project_id TEXT REFERENCES project_contexts(id)
, org_id TEXT REFERENCES organisations(id), site_id TEXT REFERENCES tenants(id), standard_system_id INTEGER, standard_system_version INTEGER, buyer_name TEXT, buyer_company TEXT) STRICT;

CREATE TABLE user_batteries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_extraction_id TEXT,
  manufacturer TEXT,
  model_name TEXT NOT NULL,
  product_range TEXT,
  chemistry TEXT NOT NULL,
  nominal_voltage REAL NOT NULL,
  cell_count INTEGER,
  nominal_capacity_ah REAL NOT NULL,
  weight_kg REAL,
  length_mm REAL,
  width_mm REAL,
  height_mm REAL,
  design_life_years INTEGER,
  datasheet_r2_key TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()), org_id TEXT REFERENCES organisations(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE TABLE user_datasheet_extractions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'confirmed', 'rejected', 'error')),
  extracted_data TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id)
) STRICT;

CREATE TABLE user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
  user_agent TEXT,
  ip_address TEXT,
  is_active BOOLEAN DEFAULT TRUE
, tenant_id TEXT NOT NULL DEFAULT 'ebatt', acting_org_id TEXT);

CREATE TABLE vendor_leads (
  id TEXT PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES manufacturers(id),
  user_id TEXT,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN (
    'calculator_match', 'quote_request', 'ai_inquiry'
  )),
  system_spec_json TEXT NOT NULL,
  location_summary_json TEXT NOT NULL,
  contact_details_json TEXT,
  contact_preference TEXT
    CHECK (contact_preference IN ('email', 'phone', 'either') OR contact_preference IS NULL),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'viewed', 'contacted', 'converted', 'declined')),
  unlocked_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  viewed_at INTEGER,
  contacted_at INTEGER
) STRICT;

CREATE TABLE vendor_listings (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  category TEXT NOT NULL CHECK (category IN (
    'solar_pv', 'battery', 'inverter', 'generator'
  )),
  product_name TEXT NOT NULL,
  brand TEXT,
  model TEXT,
  specifications_json TEXT NOT NULL,
  price_amount REAL,
  price_currency TEXT NOT NULL DEFAULT 'AUD',
  price_type TEXT NOT NULL DEFAULT 'unit'
    CHECK (price_type IN ('unit', 'per_kwh', 'per_kw')),
  moq INTEGER NOT NULL DEFAULT 1,
  lead_time_days INTEGER,
  warranty_years INTEGER,
  country_code TEXT,
  region_code TEXT,
  service_area_json TEXT,
  certifications_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'rejected')),
  available INTEGER NOT NULL DEFAULT 1
    CHECK (available IN (0, 1)),
  rejection_reason TEXT,
  listed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER,
  deleted_at INTEGER
) STRICT;

CREATE TABLE vendor_services (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
  service_type TEXT NOT NULL CHECK (service_type IN (
    'design', 'installation', 'commissioning', 'maintenance', 'warranty'
  )),
  description TEXT,
  pricing_model TEXT NOT NULL CHECK (pricing_model IN (
    'hourly', 'fixed', 'per_kw', 'quote_required'
  )),
  price_amount REAL,
  price_currency TEXT NOT NULL DEFAULT 'AUD',
  country_code TEXT,
  region_code TEXT,
  service_area_json TEXT NOT NULL,
  certifications_json TEXT,
  min_system_size_kw REAL,
  max_system_size_kw REAL,
  response_time_hours INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'rejected')),
  available INTEGER NOT NULL DEFAULT 1
    CHECK (available IN (0, 1)),
  rejection_reason TEXT,
  listed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  deleted_at INTEGER
) STRICT;

CREATE TABLE ai_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  role TEXT NOT NULL
    CHECK(role IN ('user', 'assistant', 'tool', 'system')),
  content_json TEXT NOT NULL,
  tool_calls_json TEXT,
  tool_results_json TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()), model_id TEXT,
  FOREIGN KEY (thread_id) REFERENCES ai_threads(id)
) STRICT;

CREATE TABLE ai_thread_checkpoints (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  through_turn_index INTEGER NOT NULL,
  summary_text TEXT NOT NULL,
  decisions_json TEXT,
  source_turn_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (thread_id) REFERENCES ai_threads(id)
) STRICT;

CREATE TABLE atlas_certificates (
  certificate_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  cert_type TEXT NOT NULL CHECK (cert_type IN ('ul_9540','ul_9540a','ul_1973','iec_62619','iec_62620','iec_62133','un_38_3','nfpa_855_compliance','ce','rcm','type_test_report','installation_manual','om_manual','msds','warranty','brochure','other')),
  issuer TEXT NOT NULL,
  issued_date TEXT,
  expires_date TEXT,
  third_party_witnessed INTEGER NOT NULL DEFAULT 0 CHECK (third_party_witnessed IN (0,1)),
  document_url TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

CREATE TABLE atlas_confidence_scores (
  score_id TEXT PRIMARY KEY,
  manufacturer_id TEXT REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  score_value REAL NOT NULL CHECK (score_value >= 0 AND score_value <= 100),
  chemistry TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  next_decay_check TEXT NOT NULL,
  CHECK ((manufacturer_id IS NULL) <> (product_id IS NULL))
);

CREATE TABLE atlas_incidents (
  incident_id TEXT PRIMARY KEY,
  manufacturer_id TEXT REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  chemistry TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('catastrophic','major','minor')),
  incident_date TEXT NOT NULL,
  country TEXT,
  description TEXT,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

CREATE TABLE atlas_reference_projects (
  ref_project_id TEXT PRIMARY KEY,
  manufacturer_id TEXT NOT NULL REFERENCES atlas_manufacturers(manufacturer_id),
  product_id TEXT REFERENCES atlas_products(product_id),
  project_name TEXT NOT NULL,
  deployment_year INTEGER NOT NULL,
  application_type TEXT NOT NULL,
  country TEXT,
  chemistry_at_deployment TEXT NOT NULL,
  citation_id CHAR(64) REFERENCES atlas_citations(citation_id),
  created_at TEXT NOT NULL
);

CREATE TABLE batteries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    manufacturer_id INTEGER NOT NULL,
    model_name TEXT NOT NULL,
    product_range TEXT,
    chemistry TEXT NOT NULL CHECK (chemistry IN ('VRLA', 'LiFePO4', 'NiCd', 'VLA')),
    nominal_voltage REAL NOT NULL,
    cell_count INTEGER NOT NULL,
    nominal_capacity_ah REAL NOT NULL,
    weight_kg REAL,
    length_mm INTEGER NOT NULL,
    width_mm INTEGER NOT NULL,
    height_mm INTEGER NOT NULL,
    design_life_years INTEGER,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()), source_extraction_id INTEGER REFERENCES datasheet_extractions(id), source_page_number INTEGER, tenant_id TEXT NOT NULL DEFAULT 'ebatt', source_atlas_product_id TEXT, deactivated_at INTEGER, review_status TEXT NOT NULL DEFAULT 'unreviewed', last_review_id INTEGER, capacity_rate_hours REAL, end_cell_voltage REAL, capacity_ref_temp_c REAL, product_designation TEXT, capacity_tolerance_pct REAL, cells_in_series INTEGER, module_low_voltage_disconnect_v REAL, charge_voltage_v REAL, bms_discharge_cutoff_a REAL, short_time_peak_w REAL, short_time_peak_w_seconds INTEGER, short_time_peak_a REAL, short_time_peak_a_seconds INTEGER, charge_current_limit_a REAL, charge_temp_min_c REAL, charge_temp_max_c REAL, discharge_temp_min_c REAL, discharge_temp_max_c REAL, cycle_life_cycles INTEGER, cycle_life_rate_c REAL, cycle_life_temp_c REAL, cycle_life_depth_pct REAL, cycle_life_end_soh_pct REAL, calendar_life_years REAL,
    UNIQUE (manufacturer_id, model_name),
    FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(id)
) STRICT;

CREATE TABLE design_packages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  workflow_id TEXT,
  purchase_id INTEGER,
  package_type TEXT NOT NULL CHECK (package_type IN ('TECHNICAL_DOCS','PRICE_ESTIMATE','WORKFLOW_OUTPUT','CUSTOM')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','GENERATING','COMPLETE','FAILED','PARTIAL_RETRY')),
  doc_count_expected INTEGER NOT NULL DEFAULT 0,
  doc_count_generated INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  error_message TEXT,
  FOREIGN KEY (purchase_id) REFERENCES package_purchases(id)
);

CREATE TABLE expert_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  project_context_id TEXT NOT NULL,
  thread_id TEXT,
  doc_register_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'in-progress', 'answered', 'cancelled', 'refunded')),
  question_body TEXT NOT NULL,
  include_chat_transcript INTEGER NOT NULL DEFAULT 0
    CHECK(include_chat_transcript IN (0, 1)),
  credits_charged INTEGER NOT NULL DEFAULT 5,
  expert_user_id TEXT,
  submitted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  claimed_at INTEGER,
  answered_at INTEGER,
  cancelled_at INTEGER, calcom_booking_uid TEXT, scheduled_at INTEGER, booking_status TEXT,
  FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (project_context_id) REFERENCES project_contexts(id),
  FOREIGN KEY (thread_id) REFERENCES threads(id),
  FOREIGN KEY (doc_register_id) REFERENCES doc_register(id),
  FOREIGN KEY (expert_user_id) REFERENCES users(id)
) STRICT;

CREATE TABLE manufacturer_sessions (
    id TEXT PRIMARY KEY,
    manufacturer_user_id TEXT NOT NULL REFERENCES manufacturer_users(id),
    expires_at INTEGER NOT NULL,
    last_accessed INTEGER DEFAULT (unixepoch()),
    user_agent TEXT,
    ip_address TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER DEFAULT (unixepoch())
) STRICT;

CREATE TABLE package_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  package_type TEXT NOT NULL
    CHECK(package_type IN ('SINGLE_DOC','CATEGORY_BUNDLE','CUSTOM_SELECTION','FULL_PROJECT')),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(status IN ('PENDING','PROCESSING','COMPLETE','FAILED')),
  total_files INTEGER NOT NULL DEFAULT 0,
  processed_files INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  error_message TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) STRICT;

CREATE TABLE project_document_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workflow_id TEXT,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL
    CHECK(file_type IN ('pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp')),
  r2_key TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'confirmed', 'rejected', 'error')),
  project_type TEXT
    CHECK(project_type IS NULL OR project_type IN ('substation', 'data_center', 'telecom_ups', 'renewable', 'general')),
  extracted_params TEXT,
  extraction_confidence REAL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()), superseded_by_doc_register_id TEXT
  REFERENCES doc_register(id) ON DELETE SET NULL, project_id TEXT REFERENCES project_contexts(id) ON DELETE SET NULL, org_id TEXT REFERENCES organisations(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (workflow_id) REFERENCES project_workflows(id)
) STRICT;

CREATE TABLE project_knowledge (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  key TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  value_text TEXT NOT NULL,
  value_num REAL,
  unit TEXT,
  source TEXT NOT NULL,
  source_doc_id TEXT,
  rev_number INTEGER NOT NULL DEFAULT 1,
  captured_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (source_doc_id) REFERENCES doc_register(id)
);

CREATE TABLE quote_request_manufacturers (
    quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    sent_at INTEGER,
    viewed_at INTEGER,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'viewed', 'responded', 'declined', 'expired')),
    decline_reason TEXT,
    created_at INTEGER DEFAULT (unixepoch()),
    PRIMARY KEY (quote_request_id, manufacturer_id)
) STRICT;

CREATE TABLE rfq_schedule_documents (
  id TEXT PRIMARY KEY,
  quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
  manufacturer_id INTEGER REFERENCES manufacturers(id),
  doc_id TEXT NOT NULL REFERENCES doc_register(id),
  direction TEXT NOT NULL CHECK (direction IN ('blank', 'completed')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE user_discharge_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_battery_id TEXT NOT NULL,
  end_voltage_vpc REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  amps REAL NOT NULL,
  FOREIGN KEY (user_battery_id) REFERENCES user_batteries(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE ai_message_feedback (
  id                          TEXT    PRIMARY KEY,
  tenant_id                   TEXT    NOT NULL,
  user_id                     TEXT    NOT NULL,
  thread_id                   TEXT    NOT NULL,
  message_id                  TEXT    NOT NULL,
  vote                        INTEGER NOT NULL CHECK (vote IN (-1, 1)),
  qualifier                   TEXT    CHECK (qualifier IN
                                        ('wrong_numbers','wrong_source','unhelpful',
                                         'too_long','unsafe','great','other')),
  comment                     TEXT,
  model_id                    TEXT,
  surfaced_manufacturers_json TEXT,
  created_at                  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at                  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (message_id, user_id),
  FOREIGN KEY (thread_id)  REFERENCES ai_threads(id)  ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES ai_messages(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE atlas_confidence_components (
  component_id TEXT PRIMARY KEY,
  score_id TEXT NOT NULL REFERENCES atlas_confidence_scores(score_id),
  component_name TEXT NOT NULL CHECK (component_name IN ('reference_projects','compliance_certificates','manufacturer_tier','field_failure_record','data_freshness','verified_user_evidence')),
  weight REAL NOT NULL,
  contribution REAL NOT NULL,
  evidence_count INTEGER NOT NULL
);

CREATE TABLE battery_current_maps (
  battery_id INTEGER NOT NULL,
  temperature_c REAL NOT NULL,
  state_of_charge_pct REAL NOT NULL,
  continuous_a REAL NOT NULL,
  short_time_a REAL,
  short_time_seconds INTEGER,
  PRIMARY KEY (battery_id, temperature_c, state_of_charge_pct),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE,
  CHECK (temperature_c BETWEEN -60 AND 100),
  CHECK (state_of_charge_pct BETWEEN 0 AND 100),
  CHECK (continuous_a > 0),
  CHECK (short_time_a IS NULL OR short_time_a > 0),
  CHECK (short_time_seconds IS NULL OR short_time_seconds > 0),
  CHECK ((short_time_a IS NULL) = (short_time_seconds IS NULL))
) STRICT;

CREATE TABLE battery_documents (
  id TEXT PRIMARY KEY,
  manufacturer_id INTEGER NOT NULL,
  battery_id INTEGER,
  document_type TEXT NOT NULL CHECK (document_type IN ('datasheet','type_test_report','installation_manual','om_manual','msds','compliance_cert','warranty','brochure','other')),
  cert_standard TEXT,
  title TEXT,
  issuer TEXT,
  issued_date TEXT,
  expires_date TEXT,
  source_url TEXT NOT NULL,
  atlas_certificate_id TEXT,
  atlas_citation_id TEXT,
  r2_key TEXT,
  sha256 TEXT,
  size_bytes INTEGER,
  mime_type TEXT,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (battery_id, sha256),
  UNIQUE (battery_id, source_url),
  FOREIGN KEY (manufacturer_id) REFERENCES manufacturers(id),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE SET NULL
) STRICT;

CREATE TABLE battery_module_tables (
  battery_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('CC', 'CP', 'energy')),
  end_voltage_v REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  value REAL NOT NULL,
  temperature_c REAL NOT NULL,
  life_basis TEXT NOT NULL CHECK (life_basis IN ('BOL', 'EOL')),
  PRIMARY KEY (battery_id, kind, end_voltage_v, duration_minutes, temperature_c, life_basis),
  FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE,
  CHECK (duration_minutes > 0),
  CHECK (end_voltage_v > 0),
  CHECK (value > 0)
) STRICT;

CREATE TABLE design_package_items (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  generation_status TEXT NOT NULL DEFAULT 'pending' CHECK (generation_status IN ('pending','generating','complete','failed')),
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (package_id) REFERENCES design_packages(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id)
);

CREATE TABLE discharge_rates (
    battery_id INTEGER NOT NULL,
    end_voltage_vpc REAL NOT NULL,
    duration_minutes INTEGER NOT NULL,
    amps REAL NOT NULL,
    PRIMARY KEY (battery_id, end_voltage_vpc, duration_minutes),
    FOREIGN KEY (battery_id) REFERENCES batteries(id) ON DELETE CASCADE
) STRICT;

CREATE TABLE doc_extractions (
  id                     TEXT PRIMARY KEY,
  upload_id              TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN ('pending','extracting','review','error')),
  project_type           TEXT,
  extracted_params       TEXT,
  extraction_confidence  REAL,
  routed_to              TEXT,
  error_message          TEXT,
  created_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id) ON DELETE CASCADE
);

CREATE TABLE doc_versions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  doc_id TEXT NOT NULL,
  rev_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'S0' CHECK(status IN ('S0','S1','S2','S3','S4','S5')),
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL,
  change_reason TEXT,
  change_category TEXT CHECK(change_category IS NULL OR change_category IN ('DESIGN_CHANGE','REVIEWER_COMMENT','SUPPLIER_CLARIFICATION','ERROR_CORRECTION','SCOPE_CHANGE','REGULATORY_UPDATE')),
  user_id TEXT NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  upload_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()), is_pro INTEGER NOT NULL DEFAULT 0, sealed_externally INTEGER NOT NULL DEFAULT 0
  CHECK (sealed_externally IN (0, 1)),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id),
  UNIQUE(doc_id, rev_number)
) STRICT;

CREATE TABLE quote_responses (
    id TEXT PRIMARY KEY,
    quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    manufacturer_user_id TEXT REFERENCES manufacturer_users(id),
    battery_id INTEGER REFERENCES batteries(id),
    battery_snapshot_json TEXT NOT NULL,
    offered_model_name TEXT NOT NULL,
    offered_chemistry TEXT NOT NULL,
    offered_capacity_ah REAL NOT NULL,
    offered_voltage REAL NOT NULL,
    unit_price_amount REAL NOT NULL,
    unit_price_currency TEXT NOT NULL DEFAULT 'USD'
        CHECK (unit_price_currency IN ('USD', 'EUR', 'GBP', 'CNY', 'AUD', 'NZD')),
    total_price_amount REAL,
    quantity_offered INTEGER NOT NULL,
    lead_time_days INTEGER NOT NULL,
    shipping_cost_amount REAL,
    shipping_cost_currency TEXT DEFAULT 'USD',
    shipping_method TEXT,
    warranty_years INTEGER,
    warranty_terms TEXT,
    payment_terms TEXT,
    valid_until INTEGER,
    conditions_text TEXT,
    meets_spec INTEGER,
    compliance_notes TEXT,
    status TEXT NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'under_review', 'accepted', 'rejected', 'withdrawn', 'expired')),
    submitted_at INTEGER DEFAULT (unixepoch()),
    reviewed_at INTEGER,
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch())
, incoterm TEXT, origin_country TEXT) STRICT;

CREATE TABLE message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  attachment_role TEXT NOT NULL
    CHECK(attachment_role IN ('ATTACHMENT','REFERENCE','SUPERSEDED_BY')),
  FOREIGN KEY (message_id) REFERENCES messages(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

CREATE TABLE revision_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_id TEXT,
  version_id TEXT,
  event_type TEXT NOT NULL CHECK(event_type IN ('DOC_CREATED','VERSION_CREATED','STATUS_CHANGED','DOC_APPROVED','DOC_SUPERSEDED')),
  payload TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  prev_event_hash TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

-- 7. Refill, parents first. No trigger exists yet, so none fires.
INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_compacted_at, last_message_at, created_at, archived_at, deleted_at, pending_turns)
SELECT id, tenant_id, user_id, project_context_id, status, total_turns, last_compacted_at, last_message_at, created_at, archived_at, deleted_at, pending_turns
  FROM _fk0135_ai_threads;
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name, permissions, rate_limit_tier, created_at, last_used_at, revoked_at)
SELECT id, key_hash, key_prefix, tenant_id, user_id, name, permissions, rate_limit_tier, created_at, last_used_at, revoked_at
  FROM _fk0135_api_keys;
INSERT INTO atlas_audit_log (log_id, entity_type, entity_id, action, actor, before_json, after_json, citation_id, created_at)
SELECT log_id, entity_type, entity_id, action, actor, before_json, after_json, citation_id, created_at
  FROM _fk0135_atlas_audit_log;
INSERT INTO atlas_evidence_chunks (chunk_id, citation_id, chunk_text, embedding_model, embedding_dim, indexed_at)
SELECT chunk_id, citation_id, chunk_text, embedding_model, embedding_dim, indexed_at
  FROM _fk0135_atlas_evidence_chunks;
INSERT INTO atlas_manufacturer_curation (manufacturer_id, tier, tier_set_by, tier_rationale, created_at, updated_at)
SELECT manufacturer_id, tier, tier_set_by, tier_rationale, created_at, updated_at
  FROM _fk0135_atlas_manufacturer_curation;
INSERT INTO atlas_products (product_id, manufacturer_id, chemistry, application_type, model_number, voltage_nominal, capacity_ah, form_factor, created_at, updated_at, source_url, source_pdf_sha256)
SELECT product_id, manufacturer_id, chemistry, application_type, model_number, voltage_nominal, capacity_ah, form_factor, created_at, updated_at, source_url, source_pdf_sha256
  FROM _fk0135_atlas_products;
INSERT INTO atlas_review_decisions (decision_id, manufacturer_id, reviewer_user_id, reviewer_email, decision, reason, source_balance_at_decision, composite_at_decision, decided_at)
SELECT decision_id, manufacturer_id, reviewer_user_id, reviewer_email, decision, reason, source_balance_at_decision, composite_at_decision, decided_at
  FROM _fk0135_atlas_review_decisions;
INSERT INTO datasheet_extractions (id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, batteries_extracted, discharge_rates_extracted, status, extracted_data_json, error_message, reviewed_by, reviewed_at, created_at, updated_at)
SELECT id, manufacturer_id, r2_key, filename, file_size_bytes, page_count, extraction_model, extraction_confidence, batteries_extracted, discharge_rates_extracted, status, extracted_data_json, error_message, reviewed_by, reviewed_at, created_at, updated_at
  FROM _fk0135_datasheet_extractions;
INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id, created_at, updated_at, org_id)
SELECT id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id, created_at, updated_at, org_id
  FROM _fk0135_doc_register;
INSERT INTO hybrid_simulations (id, user_id, project_workflow_id, topology, control_mode, latitude, seed, input_json, summary_json, r2_key, status, error_message, created_at, completed_at, contact_email, contact_name, contact_company, contact_phone, request_discussion, request_quote, lead_captured, project_context_id, org_id)
SELECT id, user_id, project_workflow_id, topology, control_mode, latitude, seed, input_json, summary_json, r2_key, status, error_message, created_at, completed_at, contact_email, contact_name, contact_company, contact_phone, request_discussion, request_quote, lead_captured, project_context_id, org_id
  FROM _fk0135_hybrid_simulations;
INSERT INTO manufacturer_profiles (id, manufacturer_id, regions_served, chemistries_offered, min_order_value_usd, typical_lead_time_days, accepts_rfq, max_capacity_ah, min_capacity_ah, voltage_ranges, certifications, profile_status, notes, created_at, updated_at)
SELECT id, manufacturer_id, regions_served, chemistries_offered, min_order_value_usd, typical_lead_time_days, accepts_rfq, max_capacity_ah, min_capacity_ah, voltage_ranges, certifications, profile_status, notes, created_at, updated_at
  FROM _fk0135_manufacturer_profiles;
INSERT INTO manufacturer_users (id, manufacturer_id, email, first_name, last_name, role, email_verified, last_login, account_status, created_at, updated_at, verification_token, verification_expires)
SELECT id, manufacturer_id, email, first_name, last_name, role, email_verified, last_login, account_status, created_at, updated_at, verification_token, verification_expires
  FROM _fk0135_manufacturer_users;
INSERT INTO messages (id, thread_id, project_id, direction, channel, from_party_id, body, sent_at, created_by, in_reply_to_message_id)
SELECT id, thread_id, project_id, direction, channel, from_party_id, body, sent_at, created_by, in_reply_to_message_id
  FROM _fk0135_messages;
INSERT INTO package_purchases (id, user_id, workflow_id, purchase_type, credits_deducted, stripe_session_id, amount_cents, purchased_at, project_id, regeneration_expires_at)
SELECT id, user_id, workflow_id, purchase_type, credits_deducted, stripe_session_id, amount_cents, purchased_at, project_id, regeneration_expires_at
  FROM _fk0135_package_purchases;
INSERT INTO pdf_downloads (id, user_id, calculator_type, pdf_tier, calculation_hash, download_timestamp, user_agent, download_ip, credits_deducted, credit_transaction_id, file_size_bytes, generation_time_ms, created_at, tenant_id)
SELECT id, user_id, calculator_type, pdf_tier, calculation_hash, download_timestamp, user_agent, download_ip, credits_deducted, credit_transaction_id, file_size_bytes, generation_time_ms, created_at, tenant_id
  FROM _fk0135_pdf_downloads;
INSERT INTO project_workflows (id, user_id, project_type, requirements_json, selected_battery_id, selected_battery_source, workflow_state, completed_steps, sizing_result_json, spatial_result_json, quote_request_id, created_at, updated_at)
SELECT id, user_id, project_type, requirements_json, selected_battery_id, selected_battery_source, workflow_state, completed_steps, sizing_result_json, spatial_result_json, quote_request_id, created_at, updated_at
  FROM _fk0135_project_workflows;
INSERT INTO quote_requests (id, user_id, title, source_type, source_data_json, chemistry, system_voltage, min_capacity_ah, quantity, cells_per_string, application_type, delivery_region, delivery_country, delivery_city, required_by_date, urgency, requirements_text, design_constraints_json, status, sent_at, expires_at, response_count, created_at, updated_at, accepted_response_id, accepted_at, project_id, org_id, site_id, standard_system_id, standard_system_version, buyer_name, buyer_company)
SELECT id, user_id, title, source_type, source_data_json, chemistry, system_voltage, min_capacity_ah, quantity, cells_per_string, application_type, delivery_region, delivery_country, delivery_city, required_by_date, urgency, requirements_text, design_constraints_json, status, sent_at, expires_at, response_count, created_at, updated_at, accepted_response_id, accepted_at, project_id, org_id, site_id, standard_system_id, standard_system_version, buyer_name, buyer_company
  FROM _fk0135_quote_requests;
INSERT INTO user_batteries (id, user_id, source_extraction_id, manufacturer, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, datasheet_r2_key, created_at, updated_at, org_id)
SELECT id, user_id, source_extraction_id, manufacturer, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, datasheet_r2_key, created_at, updated_at, org_id
  FROM _fk0135_user_batteries;
INSERT INTO user_datasheet_extractions (id, user_id, filename, r2_key, status, extracted_data, created_at)
SELECT id, user_id, filename, r2_key, status, extracted_data, created_at
  FROM _fk0135_user_datasheet_extractions;
INSERT INTO user_sessions (id, user_id, created_at, expires_at, last_accessed, user_agent, ip_address, is_active, tenant_id, acting_org_id)
SELECT id, user_id, created_at, expires_at, last_accessed, user_agent, ip_address, is_active, tenant_id, acting_org_id
  FROM _fk0135_user_sessions;
INSERT INTO vendor_leads (id, vendor_id, user_id, trigger_type, system_spec_json, location_summary_json, contact_details_json, contact_preference, status, unlocked_at, created_at, viewed_at, contacted_at)
SELECT id, vendor_id, user_id, trigger_type, system_spec_json, location_summary_json, contact_details_json, contact_preference, status, unlocked_at, created_at, viewed_at, contacted_at
  FROM _fk0135_vendor_leads;
INSERT INTO vendor_listings (id, manufacturer_id, category, product_name, brand, model, specifications_json, price_amount, price_currency, price_type, moq, lead_time_days, warranty_years, country_code, region_code, service_area_json, certifications_json, status, available, rejection_reason, listed_at, updated_at, expires_at, deleted_at)
SELECT id, manufacturer_id, category, product_name, brand, model, specifications_json, price_amount, price_currency, price_type, moq, lead_time_days, warranty_years, country_code, region_code, service_area_json, certifications_json, status, available, rejection_reason, listed_at, updated_at, expires_at, deleted_at
  FROM _fk0135_vendor_listings;
INSERT INTO vendor_services (id, manufacturer_id, service_type, description, pricing_model, price_amount, price_currency, country_code, region_code, service_area_json, certifications_json, min_system_size_kw, max_system_size_kw, response_time_hours, status, available, rejection_reason, listed_at, updated_at, deleted_at)
SELECT id, manufacturer_id, service_type, description, pricing_model, price_amount, price_currency, country_code, region_code, service_area_json, certifications_json, min_system_size_kw, max_system_size_kw, response_time_hours, status, available, rejection_reason, listed_at, updated_at, deleted_at
  FROM _fk0135_vendor_services;
INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, created_at, model_id)
SELECT id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, created_at, model_id
  FROM _fk0135_ai_messages;
INSERT INTO ai_thread_checkpoints (id, thread_id, through_turn_index, summary_text, decisions_json, source_turn_count, created_at)
SELECT id, thread_id, through_turn_index, summary_text, decisions_json, source_turn_count, created_at
  FROM _fk0135_ai_thread_checkpoints;
INSERT INTO atlas_certificates (certificate_id, manufacturer_id, product_id, cert_type, issuer, issued_date, expires_date, third_party_witnessed, document_url, citation_id, created_at)
SELECT certificate_id, manufacturer_id, product_id, cert_type, issuer, issued_date, expires_date, third_party_witnessed, document_url, citation_id, created_at
  FROM _fk0135_atlas_certificates;
INSERT INTO atlas_confidence_scores (score_id, manufacturer_id, product_id, score_value, chemistry, computed_at, next_decay_check)
SELECT score_id, manufacturer_id, product_id, score_value, chemistry, computed_at, next_decay_check
  FROM _fk0135_atlas_confidence_scores;
INSERT INTO atlas_incidents (incident_id, manufacturer_id, product_id, chemistry, severity, incident_date, country, description, citation_id, created_at)
SELECT incident_id, manufacturer_id, product_id, chemistry, severity, incident_date, country, description, citation_id, created_at
  FROM _fk0135_atlas_incidents;
INSERT INTO atlas_reference_projects (ref_project_id, manufacturer_id, product_id, project_name, deployment_year, application_type, country, chemistry_at_deployment, citation_id, created_at)
SELECT ref_project_id, manufacturer_id, product_id, project_name, deployment_year, application_type, country, chemistry_at_deployment, citation_id, created_at
  FROM _fk0135_atlas_reference_projects;
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, created_at, updated_at, source_extraction_id, source_page_number, tenant_id, source_atlas_product_id, deactivated_at, review_status, last_review_id, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c, product_designation, capacity_tolerance_pct, cells_in_series, module_low_voltage_disconnect_v, charge_voltage_v, bms_discharge_cutoff_a, short_time_peak_w, short_time_peak_w_seconds, short_time_peak_a, short_time_peak_a_seconds, charge_current_limit_a, charge_temp_min_c, charge_temp_max_c, discharge_temp_min_c, discharge_temp_max_c, cycle_life_cycles, cycle_life_rate_c, cycle_life_temp_c, cycle_life_depth_pct, cycle_life_end_soh_pct, calendar_life_years)
SELECT id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, created_at, updated_at, source_extraction_id, source_page_number, tenant_id, source_atlas_product_id, deactivated_at, review_status, last_review_id, capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c, product_designation, capacity_tolerance_pct, cells_in_series, module_low_voltage_disconnect_v, charge_voltage_v, bms_discharge_cutoff_a, short_time_peak_w, short_time_peak_w_seconds, short_time_peak_a, short_time_peak_a_seconds, charge_current_limit_a, charge_temp_min_c, charge_temp_max_c, discharge_temp_min_c, discharge_temp_max_c, cycle_life_cycles, cycle_life_rate_c, cycle_life_temp_c, cycle_life_depth_pct, cycle_life_end_soh_pct, calendar_life_years
  FROM _fk0135_batteries;
INSERT INTO design_packages (id, project_id, workflow_id, purchase_id, package_type, status, doc_count_expected, doc_count_generated, created_by, created_at, completed_at, updated_at, error_message)
SELECT id, project_id, workflow_id, purchase_id, package_type, status, doc_count_expected, doc_count_generated, created_by, created_at, completed_at, updated_at, error_message
  FROM _fk0135_design_packages;
INSERT INTO expert_requests (id, tenant_id, user_id, project_context_id, thread_id, doc_register_id, status, question_body, include_chat_transcript, credits_charged, expert_user_id, submitted_at, claimed_at, answered_at, cancelled_at, calcom_booking_uid, scheduled_at, booking_status)
SELECT id, tenant_id, user_id, project_context_id, thread_id, doc_register_id, status, question_body, include_chat_transcript, credits_charged, expert_user_id, submitted_at, claimed_at, answered_at, cancelled_at, calcom_booking_uid, scheduled_at, booking_status
  FROM _fk0135_expert_requests;
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, last_accessed, user_agent, ip_address, is_active, created_at)
SELECT id, manufacturer_user_id, expires_at, last_accessed, user_agent, ip_address, is_active, created_at
  FROM _fk0135_manufacturer_sessions;
INSERT INTO package_jobs (id, project_id, package_type, status, total_files, processed_files, r2_key, error_message, created_by, created_at, completed_at)
SELECT id, project_id, package_type, status, total_files, processed_files, r2_key, error_message, created_by, created_at, completed_at
  FROM _fk0135_package_jobs;
INSERT INTO project_document_uploads (id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes, status, project_type, extracted_params, extraction_confidence, created_at, updated_at, superseded_by_doc_register_id, project_id, org_id)
SELECT id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes, status, project_type, extracted_params, extraction_confidence, created_at, updated_at, superseded_by_doc_register_id, project_id, org_id
  FROM _fk0135_project_document_uploads;
INSERT INTO project_knowledge (id, project_id, "key", scope, value_text, value_num, unit, source, source_doc_id, rev_number, captured_at)
SELECT id, project_id, "key", scope, value_text, value_num, unit, source, source_doc_id, rev_number, captured_at
  FROM _fk0135_project_knowledge;
INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, sent_at, viewed_at, status, decline_reason, created_at)
SELECT quote_request_id, manufacturer_id, sent_at, viewed_at, status, decline_reason, created_at
  FROM _fk0135_quote_request_manufacturers;
INSERT INTO rfq_schedule_documents (id, quote_request_id, manufacturer_id, doc_id, direction, created_by, created_at)
SELECT id, quote_request_id, manufacturer_id, doc_id, direction, created_by, created_at
  FROM _fk0135_rfq_schedule_documents;
INSERT INTO user_discharge_rates (id, user_battery_id, end_voltage_vpc, duration_minutes, amps)
SELECT id, user_battery_id, end_voltage_vpc, duration_minutes, amps
  FROM _fk0135_user_discharge_rates;
INSERT INTO ai_message_feedback (id, tenant_id, user_id, thread_id, message_id, vote, qualifier, comment, model_id, surfaced_manufacturers_json, created_at, updated_at)
SELECT id, tenant_id, user_id, thread_id, message_id, vote, qualifier, comment, model_id, surfaced_manufacturers_json, created_at, updated_at
  FROM _fk0135_ai_message_feedback;
INSERT INTO atlas_confidence_components (component_id, score_id, component_name, weight, contribution, evidence_count)
SELECT component_id, score_id, component_name, weight, contribution, evidence_count
  FROM _fk0135_atlas_confidence_components;
INSERT INTO battery_current_maps (battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds)
SELECT battery_id, temperature_c, state_of_charge_pct, continuous_a, short_time_a, short_time_seconds
  FROM _fk0135_battery_current_maps;
INSERT INTO battery_documents (id, manufacturer_id, battery_id, document_type, cert_standard, title, issuer, issued_date, expires_date, source_url, atlas_certificate_id, atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id, created_at)
SELECT id, manufacturer_id, battery_id, document_type, cert_standard, title, issuer, issued_date, expires_date, source_url, atlas_certificate_id, atlas_citation_id, r2_key, sha256, size_bytes, mime_type, tenant_id, created_at
  FROM _fk0135_battery_documents;
INSERT INTO battery_module_tables (battery_id, kind, end_voltage_v, duration_minutes, "value", temperature_c, life_basis)
SELECT battery_id, kind, end_voltage_v, duration_minutes, "value", temperature_c, life_basis
  FROM _fk0135_battery_module_tables;
INSERT INTO design_package_items (id, package_id, doc_id, doc_type, generation_status, idempotency_key, created_at)
SELECT id, package_id, doc_id, doc_type, generation_status, idempotency_key, created_at
  FROM _fk0135_design_package_items;
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
SELECT battery_id, end_voltage_vpc, duration_minutes, amps
  FROM _fk0135_discharge_rates;
INSERT INTO doc_extractions (id, upload_id, status, project_type, extracted_params, extraction_confidence, routed_to, error_message, created_at, updated_at)
SELECT id, upload_id, status, project_type, extracted_params, extraction_confidence, routed_to, error_message, created_at, updated_at
  FROM _fk0135_doc_extractions;
INSERT INTO doc_versions (id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, change_reason, change_category, user_id, approved_by, approved_at, upload_id, created_at, is_pro, sealed_externally)
SELECT id, tenant_id, doc_id, rev_number, status, sha256, r2_key, file_size_bytes, filename, file_type, change_reason, change_category, user_id, approved_by, approved_at, upload_id, created_at, is_pro, sealed_externally
  FROM _fk0135_doc_versions;
INSERT INTO quote_responses (id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_id, battery_snapshot_json, offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency, total_price_amount, quantity_offered, lead_time_days, shipping_cost_amount, shipping_cost_currency, shipping_method, warranty_years, warranty_terms, payment_terms, valid_until, conditions_text, meets_spec, compliance_notes, status, submitted_at, reviewed_at, created_at, updated_at, incoterm, origin_country)
SELECT id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_id, battery_snapshot_json, offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency, total_price_amount, quantity_offered, lead_time_days, shipping_cost_amount, shipping_cost_currency, shipping_method, warranty_years, warranty_terms, payment_terms, valid_until, conditions_text, meets_spec, compliance_notes, status, submitted_at, reviewed_at, created_at, updated_at, incoterm, origin_country
  FROM _fk0135_quote_responses;
INSERT INTO message_attachments (id, message_id, version_id, attachment_role)
SELECT id, message_id, version_id, attachment_role
  FROM _fk0135_message_attachments;
INSERT INTO revision_events (id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
SELECT id, tenant_id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at
  FROM _fk0135_revision_events;

-- 8. Row counts must match the copies.
INSERT INTO _fk0135_guard SELECT 'rows lost: ai_threads',
  (SELECT COUNT(*) FROM _fk0135_ai_threads) - (SELECT COUNT(*) FROM ai_threads);
INSERT INTO _fk0135_guard SELECT 'rows lost: api_keys',
  (SELECT COUNT(*) FROM _fk0135_api_keys) - (SELECT COUNT(*) FROM api_keys);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_audit_log',
  (SELECT COUNT(*) FROM _fk0135_atlas_audit_log) - (SELECT COUNT(*) FROM atlas_audit_log);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_evidence_chunks',
  (SELECT COUNT(*) FROM _fk0135_atlas_evidence_chunks) - (SELECT COUNT(*) FROM atlas_evidence_chunks);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_manufacturer_curation',
  (SELECT COUNT(*) FROM _fk0135_atlas_manufacturer_curation) - (SELECT COUNT(*) FROM atlas_manufacturer_curation);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_products',
  (SELECT COUNT(*) FROM _fk0135_atlas_products) - (SELECT COUNT(*) FROM atlas_products);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_review_decisions',
  (SELECT COUNT(*) FROM _fk0135_atlas_review_decisions) - (SELECT COUNT(*) FROM atlas_review_decisions);
INSERT INTO _fk0135_guard SELECT 'rows lost: datasheet_extractions',
  (SELECT COUNT(*) FROM _fk0135_datasheet_extractions) - (SELECT COUNT(*) FROM datasheet_extractions);
INSERT INTO _fk0135_guard SELECT 'rows lost: doc_register',
  (SELECT COUNT(*) FROM _fk0135_doc_register) - (SELECT COUNT(*) FROM doc_register);
INSERT INTO _fk0135_guard SELECT 'rows lost: hybrid_simulations',
  (SELECT COUNT(*) FROM _fk0135_hybrid_simulations) - (SELECT COUNT(*) FROM hybrid_simulations);
INSERT INTO _fk0135_guard SELECT 'rows lost: manufacturer_profiles',
  (SELECT COUNT(*) FROM _fk0135_manufacturer_profiles) - (SELECT COUNT(*) FROM manufacturer_profiles);
INSERT INTO _fk0135_guard SELECT 'rows lost: manufacturer_users',
  (SELECT COUNT(*) FROM _fk0135_manufacturer_users) - (SELECT COUNT(*) FROM manufacturer_users);
INSERT INTO _fk0135_guard SELECT 'rows lost: messages',
  (SELECT COUNT(*) FROM _fk0135_messages) - (SELECT COUNT(*) FROM messages);
INSERT INTO _fk0135_guard SELECT 'rows lost: package_purchases',
  (SELECT COUNT(*) FROM _fk0135_package_purchases) - (SELECT COUNT(*) FROM package_purchases);
INSERT INTO _fk0135_guard SELECT 'rows lost: pdf_downloads',
  (SELECT COUNT(*) FROM _fk0135_pdf_downloads) - (SELECT COUNT(*) FROM pdf_downloads);
INSERT INTO _fk0135_guard SELECT 'rows lost: project_workflows',
  (SELECT COUNT(*) FROM _fk0135_project_workflows) - (SELECT COUNT(*) FROM project_workflows);
INSERT INTO _fk0135_guard SELECT 'rows lost: quote_requests',
  (SELECT COUNT(*) FROM _fk0135_quote_requests) - (SELECT COUNT(*) FROM quote_requests);
INSERT INTO _fk0135_guard SELECT 'rows lost: user_batteries',
  (SELECT COUNT(*) FROM _fk0135_user_batteries) - (SELECT COUNT(*) FROM user_batteries);
INSERT INTO _fk0135_guard SELECT 'rows lost: user_datasheet_extractions',
  (SELECT COUNT(*) FROM _fk0135_user_datasheet_extractions) - (SELECT COUNT(*) FROM user_datasheet_extractions);
INSERT INTO _fk0135_guard SELECT 'rows lost: user_sessions',
  (SELECT COUNT(*) FROM _fk0135_user_sessions) - (SELECT COUNT(*) FROM user_sessions);
INSERT INTO _fk0135_guard SELECT 'rows lost: vendor_leads',
  (SELECT COUNT(*) FROM _fk0135_vendor_leads) - (SELECT COUNT(*) FROM vendor_leads);
INSERT INTO _fk0135_guard SELECT 'rows lost: vendor_listings',
  (SELECT COUNT(*) FROM _fk0135_vendor_listings) - (SELECT COUNT(*) FROM vendor_listings);
INSERT INTO _fk0135_guard SELECT 'rows lost: vendor_services',
  (SELECT COUNT(*) FROM _fk0135_vendor_services) - (SELECT COUNT(*) FROM vendor_services);
INSERT INTO _fk0135_guard SELECT 'rows lost: ai_messages',
  (SELECT COUNT(*) FROM _fk0135_ai_messages) - (SELECT COUNT(*) FROM ai_messages);
INSERT INTO _fk0135_guard SELECT 'rows lost: ai_thread_checkpoints',
  (SELECT COUNT(*) FROM _fk0135_ai_thread_checkpoints) - (SELECT COUNT(*) FROM ai_thread_checkpoints);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_certificates',
  (SELECT COUNT(*) FROM _fk0135_atlas_certificates) - (SELECT COUNT(*) FROM atlas_certificates);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_confidence_scores',
  (SELECT COUNT(*) FROM _fk0135_atlas_confidence_scores) - (SELECT COUNT(*) FROM atlas_confidence_scores);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_incidents',
  (SELECT COUNT(*) FROM _fk0135_atlas_incidents) - (SELECT COUNT(*) FROM atlas_incidents);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_reference_projects',
  (SELECT COUNT(*) FROM _fk0135_atlas_reference_projects) - (SELECT COUNT(*) FROM atlas_reference_projects);
INSERT INTO _fk0135_guard SELECT 'rows lost: batteries',
  (SELECT COUNT(*) FROM _fk0135_batteries) - (SELECT COUNT(*) FROM batteries);
INSERT INTO _fk0135_guard SELECT 'rows lost: design_packages',
  (SELECT COUNT(*) FROM _fk0135_design_packages) - (SELECT COUNT(*) FROM design_packages);
INSERT INTO _fk0135_guard SELECT 'rows lost: expert_requests',
  (SELECT COUNT(*) FROM _fk0135_expert_requests) - (SELECT COUNT(*) FROM expert_requests);
INSERT INTO _fk0135_guard SELECT 'rows lost: manufacturer_sessions',
  (SELECT COUNT(*) FROM _fk0135_manufacturer_sessions) - (SELECT COUNT(*) FROM manufacturer_sessions);
INSERT INTO _fk0135_guard SELECT 'rows lost: package_jobs',
  (SELECT COUNT(*) FROM _fk0135_package_jobs) - (SELECT COUNT(*) FROM package_jobs);
INSERT INTO _fk0135_guard SELECT 'rows lost: project_document_uploads',
  (SELECT COUNT(*) FROM _fk0135_project_document_uploads) - (SELECT COUNT(*) FROM project_document_uploads);
INSERT INTO _fk0135_guard SELECT 'rows lost: project_knowledge',
  (SELECT COUNT(*) FROM _fk0135_project_knowledge) - (SELECT COUNT(*) FROM project_knowledge);
INSERT INTO _fk0135_guard SELECT 'rows lost: quote_request_manufacturers',
  (SELECT COUNT(*) FROM _fk0135_quote_request_manufacturers) - (SELECT COUNT(*) FROM quote_request_manufacturers);
INSERT INTO _fk0135_guard SELECT 'rows lost: rfq_schedule_documents',
  (SELECT COUNT(*) FROM _fk0135_rfq_schedule_documents) - (SELECT COUNT(*) FROM rfq_schedule_documents);
INSERT INTO _fk0135_guard SELECT 'rows lost: user_discharge_rates',
  (SELECT COUNT(*) FROM _fk0135_user_discharge_rates) - (SELECT COUNT(*) FROM user_discharge_rates);
INSERT INTO _fk0135_guard SELECT 'rows lost: ai_message_feedback',
  (SELECT COUNT(*) FROM _fk0135_ai_message_feedback) - (SELECT COUNT(*) FROM ai_message_feedback);
INSERT INTO _fk0135_guard SELECT 'rows lost: atlas_confidence_components',
  (SELECT COUNT(*) FROM _fk0135_atlas_confidence_components) - (SELECT COUNT(*) FROM atlas_confidence_components);
INSERT INTO _fk0135_guard SELECT 'rows lost: battery_current_maps',
  (SELECT COUNT(*) FROM _fk0135_battery_current_maps) - (SELECT COUNT(*) FROM battery_current_maps);
INSERT INTO _fk0135_guard SELECT 'rows lost: battery_documents',
  (SELECT COUNT(*) FROM _fk0135_battery_documents) - (SELECT COUNT(*) FROM battery_documents);
INSERT INTO _fk0135_guard SELECT 'rows lost: battery_module_tables',
  (SELECT COUNT(*) FROM _fk0135_battery_module_tables) - (SELECT COUNT(*) FROM battery_module_tables);
INSERT INTO _fk0135_guard SELECT 'rows lost: design_package_items',
  (SELECT COUNT(*) FROM _fk0135_design_package_items) - (SELECT COUNT(*) FROM design_package_items);
INSERT INTO _fk0135_guard SELECT 'rows lost: discharge_rates',
  (SELECT COUNT(*) FROM _fk0135_discharge_rates) - (SELECT COUNT(*) FROM discharge_rates);
INSERT INTO _fk0135_guard SELECT 'rows lost: doc_extractions',
  (SELECT COUNT(*) FROM _fk0135_doc_extractions) - (SELECT COUNT(*) FROM doc_extractions);
INSERT INTO _fk0135_guard SELECT 'rows lost: doc_versions',
  (SELECT COUNT(*) FROM _fk0135_doc_versions) - (SELECT COUNT(*) FROM doc_versions);
INSERT INTO _fk0135_guard SELECT 'rows lost: quote_responses',
  (SELECT COUNT(*) FROM _fk0135_quote_responses) - (SELECT COUNT(*) FROM quote_responses);
INSERT INTO _fk0135_guard SELECT 'rows lost: message_attachments',
  (SELECT COUNT(*) FROM _fk0135_message_attachments) - (SELECT COUNT(*) FROM message_attachments);
INSERT INTO _fk0135_guard SELECT 'rows lost: revision_events',
  (SELECT COUNT(*) FROM _fk0135_revision_events) - (SELECT COUNT(*) FROM revision_events);

-- 9. Restore the AUTOINCREMENT counters.
DELETE FROM sqlite_sequence WHERE name IN (SELECT name FROM _fk0135_seq);
INSERT INTO sqlite_sequence (name, seq) SELECT name, seq FROM _fk0135_seq;

-- 10. Indexes and triggers.
CREATE UNIQUE INDEX idx_ai_threads_active_per_project
  ON ai_threads(user_id, project_context_id)
  WHERE status = 'active';
CREATE INDEX idx_ai_threads_deleted_sweep
  ON ai_threads(deleted_at)
  WHERE status = 'deleted';
CREATE INDEX idx_ai_threads_tenant_user
  ON ai_threads(tenant_id, user_id);
CREATE INDEX idx_api_keys_key_hash ON api_keys(key_hash);
CREATE INDEX idx_api_keys_user_id ON api_keys(user_id);
CREATE INDEX idx_atlas_audit_log_action ON atlas_audit_log(action, created_at);
CREATE INDEX idx_atlas_audit_log_actor ON atlas_audit_log(actor, created_at);
CREATE INDEX idx_atlas_audit_log_entity ON atlas_audit_log(entity_type, entity_id, created_at);
CREATE INDEX idx_atlas_evidence_chunks_citation ON atlas_evidence_chunks(citation_id);
CREATE INDEX idx_atlas_evidence_chunks_model ON atlas_evidence_chunks(embedding_model, indexed_at);
CREATE INDEX idx_atlas_manufacturer_curation_tier ON atlas_manufacturer_curation(tier);
CREATE INDEX idx_atlas_products_chem_app ON atlas_products(chemistry, application_type);
CREATE INDEX idx_atlas_products_manufacturer ON atlas_products(manufacturer_id);
CREATE INDEX idx_atlas_products_model ON atlas_products(model_number);
CREATE INDEX idx_atlas_review_decisions_mfr_decided ON atlas_review_decisions(manufacturer_id, decided_at);
CREATE INDEX idx_extractions_manufacturer ON datasheet_extractions(manufacturer_id);
CREATE INDEX idx_extractions_status ON datasheet_extractions(status);
CREATE INDEX idx_doc_register_org ON doc_register(org_id);
CREATE INDEX idx_doc_register_tenant_project
  ON doc_register(tenant_id, project_id);
CREATE INDEX idx_hybrid_simulations_contact
  ON hybrid_simulations (contact_email)
  WHERE contact_email IS NOT NULL;
CREATE INDEX idx_hybrid_simulations_org ON hybrid_simulations(org_id, created_at DESC);
CREATE INDEX idx_hybrid_simulations_project ON hybrid_simulations(project_workflow_id);
CREATE INDEX idx_hybrid_simulations_project_context
  ON hybrid_simulations(project_context_id)
  WHERE project_context_id IS NOT NULL;
CREATE INDEX idx_hybrid_simulations_status ON hybrid_simulations(status);
CREATE INDEX idx_hybrid_simulations_user ON hybrid_simulations(user_id);
CREATE INDEX idx_mfr_profiles_accepts ON manufacturer_profiles(accepts_rfq);
CREATE INDEX idx_mfr_profiles_status ON manufacturer_profiles(profile_status);
CREATE INDEX idx_mfr_users_email ON manufacturer_users(email);
CREATE INDEX idx_mfr_users_manufacturer ON manufacturer_users(manufacturer_id);
CREATE INDEX idx_messages_project ON messages(project_id);
CREATE INDEX idx_messages_thread ON messages(thread_id);
CREATE INDEX idx_package_purchases_project_user
  ON package_purchases(project_id, user_id)
  WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX idx_package_purchases_stripe ON package_purchases(stripe_session_id)
  WHERE stripe_session_id IS NOT NULL;
CREATE INDEX idx_package_purchases_user ON package_purchases(user_id);
CREATE INDEX idx_package_purchases_workflow ON package_purchases(workflow_id);
CREATE INDEX idx_downloads_tenant ON pdf_downloads(tenant_id, user_id);
CREATE INDEX idx_pdf_downloads_timestamp ON pdf_downloads(download_timestamp);
CREATE INDEX idx_pdf_downloads_user_id ON pdf_downloads(user_id);
CREATE INDEX idx_project_workflows_state ON project_workflows(workflow_state);
CREATE INDEX idx_project_workflows_user_id ON project_workflows(user_id);
CREATE INDEX idx_quote_requests_org ON quote_requests(org_id);
CREATE INDEX idx_quote_requests_project
  ON quote_requests(project_id, created_at DESC)
  WHERE project_id IS NOT NULL;
CREATE INDEX idx_quotes_chemistry ON quote_requests(chemistry);
CREATE INDEX idx_quotes_created ON quote_requests(created_at);
CREATE INDEX idx_quotes_status ON quote_requests(status);
CREATE INDEX idx_quotes_user ON quote_requests(user_id);
CREATE INDEX idx_user_batteries_org ON user_batteries(org_id);
CREATE INDEX idx_user_batteries_user ON user_batteries(user_id);
CREATE INDEX idx_user_extractions_status ON user_datasheet_extractions(status);
CREATE INDEX idx_user_extractions_user ON user_datasheet_extractions(user_id);
CREATE INDEX idx_sessions_tenant ON user_sessions(tenant_id);
CREATE INDEX idx_user_sessions_expires ON user_sessions(expires_at);
CREATE INDEX idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX idx_vendor_leads_vendor
  ON vendor_leads (vendor_id, status, created_at);
CREATE INDEX idx_vendor_listings_lookup
  ON vendor_listings (country_code, region_code, category, status)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_vendor_listings_manufacturer
  ON vendor_listings (manufacturer_id)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_vendor_listings_pending
  ON vendor_listings (listed_at)
  WHERE status = 'pending' AND deleted_at IS NULL;
CREATE INDEX idx_vendor_services_lookup
  ON vendor_services (country_code, region_code, service_type, status)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_vendor_services_manufacturer
  ON vendor_services (manufacturer_id)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_ai_messages_thread_created
  ON ai_messages(thread_id, created_at);
CREATE UNIQUE INDEX idx_ai_messages_thread_turn
  ON ai_messages(thread_id, turn_index);
CREATE INDEX idx_ai_thread_checkpoints_thread
  ON ai_thread_checkpoints(thread_id, through_turn_index DESC);
CREATE INDEX idx_atlas_certificates_expires ON atlas_certificates(expires_date);
CREATE INDEX idx_atlas_certificates_mfr_type ON atlas_certificates(manufacturer_id, cert_type);
CREATE INDEX idx_atlas_certificates_type ON atlas_certificates(cert_type);
CREATE INDEX idx_atlas_confidence_scores_decay ON atlas_confidence_scores(next_decay_check);
CREATE INDEX idx_atlas_confidence_scores_mfr ON atlas_confidence_scores(manufacturer_id, computed_at);
CREATE INDEX idx_atlas_confidence_scores_product ON atlas_confidence_scores(product_id, computed_at);
CREATE INDEX idx_atlas_incidents_chem_sev ON atlas_incidents(chemistry, severity);
CREATE INDEX idx_atlas_incidents_date ON atlas_incidents(incident_date);
CREATE INDEX idx_atlas_incidents_mfr ON atlas_incidents(manufacturer_id);
CREATE INDEX idx_atlas_reference_projects_mfr ON atlas_reference_projects(manufacturer_id);
CREATE INDEX idx_atlas_reference_projects_year_app ON atlas_reference_projects(deployment_year, application_type);
CREATE INDEX idx_batteries_capacity ON batteries(nominal_capacity_ah);
CREATE INDEX idx_batteries_chem_volt ON batteries(chemistry, nominal_voltage);
CREATE INDEX idx_batteries_deactivated ON batteries(deactivated_at);
CREATE INDEX idx_batteries_dims ON batteries(length_mm, width_mm, height_mm);
CREATE INDEX idx_batteries_source_atlas ON batteries(source_atlas_product_id);
CREATE INDEX idx_batteries_tenant_mfr ON batteries(tenant_id, manufacturer_id);
CREATE INDEX idx_batteries_tenant_model ON batteries(tenant_id, model_name);
CREATE INDEX idx_design_packages_project ON design_packages(project_id);
CREATE INDEX idx_design_packages_workflow ON design_packages(workflow_id);
CREATE INDEX idx_expert_requests_booking_uid
  ON expert_requests(calcom_booking_uid)
  WHERE calcom_booking_uid IS NOT NULL;
CREATE INDEX idx_expert_requests_expert
  ON expert_requests(expert_user_id, status)
  WHERE expert_user_id IS NOT NULL;
CREATE INDEX idx_expert_requests_status
  ON expert_requests(status, submitted_at);
CREATE INDEX idx_expert_requests_user
  ON expert_requests(tenant_id, user_id);
CREATE INDEX idx_mfr_sessions_expires ON manufacturer_sessions(expires_at);
CREATE INDEX idx_mfr_sessions_user ON manufacturer_sessions(manufacturer_user_id);
CREATE INDEX idx_package_jobs_project ON package_jobs(project_id);
CREATE INDEX idx_package_jobs_status ON package_jobs(status);
CREATE INDEX idx_pdu_org ON project_document_uploads(org_id);
CREATE INDEX idx_pdu_project
  ON project_document_uploads(project_id)
  WHERE project_id IS NOT NULL;
CREATE INDEX idx_pdu_superseded
  ON project_document_uploads(superseded_by_doc_register_id)
  WHERE superseded_by_doc_register_id IS NOT NULL;
CREATE INDEX idx_project_doc_uploads_status ON project_document_uploads(status);
CREATE INDEX idx_project_doc_uploads_user ON project_document_uploads(user_id);
CREATE INDEX idx_project_doc_uploads_workflow ON project_document_uploads(workflow_id);
CREATE UNIQUE INDEX idx_project_knowledge_key ON project_knowledge(project_id, key, scope);
CREATE INDEX idx_project_knowledge_project ON project_knowledge(project_id);
CREATE INDEX idx_qrm_manufacturer ON quote_request_manufacturers(manufacturer_id);
CREATE INDEX idx_qrm_status ON quote_request_manufacturers(status);
CREATE INDEX idx_rfq_sched_rfq ON rfq_schedule_documents(quote_request_id);
CREATE INDEX idx_rfq_sched_vendor ON rfq_schedule_documents(quote_request_id, manufacturer_id);
CREATE INDEX idx_user_discharge_rates_battery ON user_discharge_rates(user_battery_id);
CREATE INDEX idx_ai_message_feedback_tenant_created
  ON ai_message_feedback(tenant_id, created_at);
CREATE INDEX idx_ai_message_feedback_thread
  ON ai_message_feedback(thread_id);
CREATE INDEX idx_atlas_confidence_components_score ON atlas_confidence_components(score_id);
CREATE INDEX idx_battdocs_battery ON battery_documents(battery_id);
CREATE INDEX idx_battdocs_manufacturer ON battery_documents(manufacturer_id);
CREATE INDEX idx_battdocs_type ON battery_documents(document_type);
CREATE UNIQUE INDEX ux_battdocs_mfr_sha_nullbatt ON battery_documents(manufacturer_id, sha256) WHERE battery_id IS NULL AND sha256 IS NOT NULL;
CREATE UNIQUE INDEX ux_battdocs_mfr_source_nullbatt ON battery_documents(manufacturer_id, source_url) WHERE battery_id IS NULL;
CREATE INDEX idx_battery_module_tables_lookup
  ON battery_module_tables(battery_id, kind, temperature_c, life_basis);
CREATE UNIQUE INDEX idx_design_package_items_idempotency ON design_package_items(idempotency_key);
CREATE INDEX idx_design_package_items_package ON design_package_items(package_id);
CREATE INDEX idx_discharge_lookup ON discharge_rates(end_voltage_vpc, duration_minutes, battery_id);
CREATE INDEX idx_doc_extractions_upload ON doc_extractions(upload_id);
CREATE INDEX idx_doc_versions_doc ON doc_versions(doc_id);
CREATE INDEX idx_doc_versions_tenant ON doc_versions(tenant_id);
CREATE INDEX idx_responses_manufacturer ON quote_responses(manufacturer_id);
CREATE INDEX idx_responses_quote ON quote_responses(quote_request_id);
CREATE INDEX idx_responses_status ON quote_responses(status);
CREATE INDEX idx_msg_attachments_message ON message_attachments(message_id);
CREATE INDEX idx_revision_events_doc ON revision_events(doc_id);
CREATE INDEX idx_revision_events_project ON revision_events(project_id);
CREATE INDEX idx_revision_events_tenant ON revision_events(tenant_id);
CREATE TRIGGER doc_register_default_org AFTER INSERT ON doc_register
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE doc_register SET org_id = CASE
      WHEN EXISTS (SELECT 1 FROM project_contexts pc WHERE pc.id = NEW.project_id)
        THEN (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id)
      ELSE (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id) END
   WHERE id = NEW.id;
END;
CREATE TRIGGER hybrid_simulations_default_org AFTER INSERT ON hybrid_simulations
WHEN NEW.org_id IS NULL AND NEW.user_id <> 'anonymous'
BEGIN
  UPDATE hybrid_simulations SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_context_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;
CREATE TRIGGER update_credits_remaining
AFTER INSERT ON pdf_downloads
WHEN NEW.credits_deducted > 0
BEGIN
  UPDATE credits
  SET credits_used = credits_used + NEW.credits_deducted,
      credits_remaining = credits_remaining - NEW.credits_deducted,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = NEW.credit_transaction_id;
END;
CREATE TRIGGER quote_requests_default_org AFTER INSERT ON quote_requests
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE quote_requests SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;
CREATE TRIGGER user_batteries_default_org AFTER INSERT ON user_batteries
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE user_batteries
     SET org_id = (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id)
   WHERE id = NEW.id;
END;
CREATE TRIGGER batteries_lithium_module_lapse
AFTER UPDATE OF cells_in_series, module_low_voltage_disconnect_v, charge_voltage_v,
  bms_discharge_cutoff_a, short_time_peak_w, short_time_peak_w_seconds,
  short_time_peak_a, short_time_peak_a_seconds, charge_current_limit_a,
  charge_temp_min_c, charge_temp_max_c, discharge_temp_min_c, discharge_temp_max_c,
  cycle_life_cycles, cycle_life_rate_c, cycle_life_temp_c, cycle_life_depth_pct,
  cycle_life_end_soh_pct, calendar_life_years
ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.cells_in_series IS NOT OLD.cells_in_series
  OR NEW.module_low_voltage_disconnect_v IS NOT OLD.module_low_voltage_disconnect_v
  OR NEW.charge_voltage_v IS NOT OLD.charge_voltage_v
  OR NEW.bms_discharge_cutoff_a IS NOT OLD.bms_discharge_cutoff_a
  OR NEW.short_time_peak_w IS NOT OLD.short_time_peak_w
  OR NEW.short_time_peak_w_seconds IS NOT OLD.short_time_peak_w_seconds
  OR NEW.short_time_peak_a IS NOT OLD.short_time_peak_a
  OR NEW.short_time_peak_a_seconds IS NOT OLD.short_time_peak_a_seconds
  OR NEW.charge_current_limit_a IS NOT OLD.charge_current_limit_a
  OR NEW.charge_temp_min_c IS NOT OLD.charge_temp_min_c
  OR NEW.charge_temp_max_c IS NOT OLD.charge_temp_max_c
  OR NEW.discharge_temp_min_c IS NOT OLD.discharge_temp_min_c
  OR NEW.discharge_temp_max_c IS NOT OLD.discharge_temp_max_c
  OR NEW.cycle_life_cycles IS NOT OLD.cycle_life_cycles
  OR NEW.cycle_life_rate_c IS NOT OLD.cycle_life_rate_c
  OR NEW.cycle_life_temp_c IS NOT OLD.cycle_life_temp_c
  OR NEW.cycle_life_depth_pct IS NOT OLD.cycle_life_depth_pct
  OR NEW.cycle_life_end_soh_pct IS NOT OLD.cycle_life_end_soh_pct
  OR NEW.calendar_life_years IS NOT OLD.calendar_life_years)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('batteries', CAST(NEW.id AS TEXT), 'lapse', NEW.review_status, 'unreviewed',
          'A lithium module datasheet value changed; the review lapsed (DV-2).');
  UPDATE batteries SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'batteries' AND spec_id = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER batteries_review_insert_guard BEFORE INSERT ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' OR NEW.last_review_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a new catalogue row enters unreviewed');
END;
CREATE TRIGGER batteries_review_lapse AFTER UPDATE ON batteries
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.manufacturer_id IS NOT OLD.manufacturer_id OR NEW.model_name IS NOT OLD.model_name
  OR NEW.product_range IS NOT OLD.product_range OR NEW.chemistry IS NOT OLD.chemistry
  OR NEW.nominal_voltage IS NOT OLD.nominal_voltage OR NEW.cell_count IS NOT OLD.cell_count
  OR NEW.nominal_capacity_ah IS NOT OLD.nominal_capacity_ah OR NEW.weight_kg IS NOT OLD.weight_kg
  OR NEW.length_mm IS NOT OLD.length_mm OR NEW.width_mm IS NOT OLD.width_mm
  OR NEW.height_mm IS NOT OLD.height_mm OR NEW.design_life_years IS NOT OLD.design_life_years
  OR NEW.capacity_rate_hours IS NOT OLD.capacity_rate_hours
  OR NEW.end_cell_voltage IS NOT OLD.end_cell_voltage
  OR NEW.capacity_ref_temp_c IS NOT OLD.capacity_ref_temp_c)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('batteries', CAST(NEW.id AS TEXT), 'lapse', NEW.review_status, 'unreviewed',
          'An attested value changed; the review lapsed (DV-2).');
  UPDATE batteries SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'batteries' AND spec_id = CAST(NEW.id AS TEXT);
END;
CREATE TRIGGER batteries_review_raise_guard
BEFORE UPDATE OF review_status, last_review_id ON batteries
WHEN NEW.review_status IN ('verified', 'flagged')
  AND (NEW.review_status IS NOT OLD.review_status OR NEW.last_review_id IS NOT OLD.last_review_id)
  AND NOT (NEW.last_review_id IS NOT OLD.last_review_id
    AND NEW.last_review_id IS NOT NULL
    AND NEW.last_review_id IS (SELECT MAX(r.id) FROM catalogue_reviews r
                               WHERE r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT))
    AND EXISTS (SELECT 1 FROM catalogue_reviews r WHERE r.id = NEW.last_review_id
                AND r.spec_table = 'batteries' AND r.spec_id = CAST(NEW.id AS TEXT)
                AND r.action = 'review' AND r.status_after = NEW.review_status))
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a raised review_status needs a fresh review record');
END;
CREATE TRIGGER pdu_default_org AFTER INSERT ON project_document_uploads
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE project_document_uploads SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;
CREATE TRIGGER pdu_filed_org AFTER UPDATE OF project_id ON project_document_uploads
WHEN NEW.project_id IS NOT NULL
BEGIN
  UPDATE project_document_uploads SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;

-- 11. Remove the copies.
DROP TABLE _fk0135_ai_threads;
DROP TABLE _fk0135_api_keys;
DROP TABLE _fk0135_atlas_audit_log;
DROP TABLE _fk0135_atlas_evidence_chunks;
DROP TABLE _fk0135_atlas_manufacturer_curation;
DROP TABLE _fk0135_atlas_products;
DROP TABLE _fk0135_atlas_review_decisions;
DROP TABLE _fk0135_datasheet_extractions;
DROP TABLE _fk0135_doc_register;
DROP TABLE _fk0135_hybrid_simulations;
DROP TABLE _fk0135_manufacturer_profiles;
DROP TABLE _fk0135_manufacturer_users;
DROP TABLE _fk0135_messages;
DROP TABLE _fk0135_package_purchases;
DROP TABLE _fk0135_pdf_downloads;
DROP TABLE _fk0135_project_workflows;
DROP TABLE _fk0135_quote_requests;
DROP TABLE _fk0135_user_batteries;
DROP TABLE _fk0135_user_datasheet_extractions;
DROP TABLE _fk0135_user_sessions;
DROP TABLE _fk0135_vendor_leads;
DROP TABLE _fk0135_vendor_listings;
DROP TABLE _fk0135_vendor_services;
DROP TABLE _fk0135_ai_messages;
DROP TABLE _fk0135_ai_thread_checkpoints;
DROP TABLE _fk0135_atlas_certificates;
DROP TABLE _fk0135_atlas_confidence_scores;
DROP TABLE _fk0135_atlas_incidents;
DROP TABLE _fk0135_atlas_reference_projects;
DROP TABLE _fk0135_batteries;
DROP TABLE _fk0135_design_packages;
DROP TABLE _fk0135_expert_requests;
DROP TABLE _fk0135_manufacturer_sessions;
DROP TABLE _fk0135_package_jobs;
DROP TABLE _fk0135_project_document_uploads;
DROP TABLE _fk0135_project_knowledge;
DROP TABLE _fk0135_quote_request_manufacturers;
DROP TABLE _fk0135_rfq_schedule_documents;
DROP TABLE _fk0135_user_discharge_rates;
DROP TABLE _fk0135_ai_message_feedback;
DROP TABLE _fk0135_atlas_confidence_components;
DROP TABLE _fk0135_battery_current_maps;
DROP TABLE _fk0135_battery_documents;
DROP TABLE _fk0135_battery_module_tables;
DROP TABLE _fk0135_design_package_items;
DROP TABLE _fk0135_discharge_rates;
DROP TABLE _fk0135_doc_extractions;
DROP TABLE _fk0135_doc_versions;
DROP TABLE _fk0135_quote_responses;
DROP TABLE _fk0135_message_attachments;
DROP TABLE _fk0135_revision_events;
DROP TABLE _fk0135_seq;
DROP TABLE _fk0135_guard;
