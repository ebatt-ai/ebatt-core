/**
 * EBATT-898 Sprint 2 — the Sprint 1 target/control seed of the migrations-built
 * deletion fixture. Split out of `fixture.ts` by a pure move (no seed value or SQL
 * changed); `fixture.ts` re-exports the constants and opens the fixture.
 */
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { computeEventHash } from "@/lib/doc-register/event-ledger";
import { run } from "./schema";
import {
  B, BUSINESS_PROJECT, L, LEGACY_PROJECT, O_PERSONAL, OTHER, P, SEALED_PROJECT,
  TARGET, VENDOR, W, insertLegacy, insertMembership, insertOrg, insertProject, insertUser,
} from "./fixture-support";

/** Seeds the Sprint 1 target, sealed/exposed/business projects and the O control rows. */
export async function seedBase(sqlite: SqliteDb): Promise<void> {
  insertUser(sqlite, TARGET, "Target@Example.test", "Target");
  insertUser(sqlite, OTHER, "other@example.test", "Other");

  insertOrg(sqlite, P, "p-ad-target", "personal", "P Personal", TARGET);
  insertOrg(sqlite, O_PERSONAL, "o-ad-other", "personal", "O Personal", OTHER);
  insertOrg(sqlite, B, "b-ad-business", "business", "B Business");
  insertOrg(sqlite, VENDOR, "v-ad-vendor", "business", "Vendor Business");

  insertMembership(sqlite, TARGET, P, "owner", "signup");
  insertMembership(sqlite, TARGET, B, "member", "invitation");
  insertMembership(sqlite, OTHER, B, "owner", "signup");
  insertMembership(sqlite, OTHER, O_PERSONAL, "owner", "signup");

  insertProject(sqlite, SEALED_PROJECT, P, TARGET, "Sealed project");
  insertProject(sqlite, "pc_ad_exposed", P, TARGET, "Exposed project");
  insertProject(sqlite, BUSINESS_PROJECT, B, TARGET, "Business project");
  insertProject(sqlite, "pc_o_ad", O_PERSONAL, OTHER, "O project");

  insertLegacy(sqlite, TARGET, W, L, LEGACY_PROJECT);
  insertLegacy(sqlite, OTHER, "pw_o_ad", "wf_o_ad", "proj_o_ad");

  // Sealed personal project: every delete table the batch reaches through S/P.
  run(sqlite, `INSERT INTO project_document_uploads
      (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
      VALUES ('pdu_ad_sealed', ?1, 'sealed.pdf', 'pdf',
              'project-docs/' || ?1 || '/sealed.pdf', 10, ?2, ?3)`,
  TARGET, SEALED_PROJECT, P);
  // EBATT-925: one page row per fixture upload, so the counts and the batch reach it.
  run(sqlite, `INSERT INTO project_document_page_texts
      (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count)
      VALUES ('pdu_ad_sealed', 1, 'ebatt', ?1, 'sealed page text', 1, 16)`, P);
  run(sqlite, `INSERT INTO doc_register
      (id, project_id, doc_number, title, doc_type, user_id, org_id)
      VALUES ('dr_ad_sealed', ?1, 'AD-SEALED-001', 'Sealed doc', 'TECHNICAL_DOCS', ?2, ?3)`,
  SEALED_PROJECT, TARGET, P);
  run(sqlite, `INSERT INTO doc_versions
      (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
      VALUES ('dv_ad_sealed', 'dr_ad_sealed', 1, 'sha_ad_sealed', 'r2/ad/dv', 10, 'sealed.pdf', 'pdf', ?1)`,
  TARGET);
  run(sqlite, `INSERT INTO design_packages
      (id, project_id, package_type, created_by) VALUES ('dp_ad_sealed', ?1, 'WORKFLOW_OUTPUT', ?2)`,
  SEALED_PROJECT, TARGET);
  run(sqlite, `INSERT INTO design_package_items
      (id, package_id, doc_id, doc_type, idempotency_key)
      VALUES ('dpi_ad_sealed', 'dp_ad_sealed', 'dr_ad_sealed', 'TECHNICAL_DOCS', 'idem_ad_sealed')`);
  run(sqlite, `INSERT INTO project_knowledge
      (id, project_id, key, value_text, source)
      VALUES ('pk_ad_sealed', ?1, 'ad.key', 'value', 'manual')`, SEALED_PROJECT);
  const sealedHash1 = await computeEventHash(null, '{"sealed":1}');
  const sealedHash2 = await computeEventHash(sealedHash1, '{"sealed":2}');
  run(sqlite, `INSERT INTO revision_events
      (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
      VALUES ('re_ad_sealed_1', ?1, 'DOC_CREATED', '{"sealed":1}', ?2, ?3, NULL, 1000)`,
  SEALED_PROJECT, TARGET, sealedHash1);
  run(sqlite, `INSERT INTO revision_events
      (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
      VALUES ('re_ad_sealed_2', ?1, 'VERSION_CREATED', '{"sealed":2}', ?2, ?3, ?4, 2000)`,
  SEALED_PROJECT, TARGET, sealedHash2, sealedHash1);
  run(sqlite, `INSERT INTO hybrid_simulations
      (id, user_id, project_context_id, org_id, topology, latitude, seed, input_json)
      VALUES ('hs_ad_sealed', ?1, ?2, ?3, 1, 0, 1, '{}')`, TARGET, SEALED_PROJECT, P);
  run(sqlite, `INSERT INTO quote_requests
      (id, user_id, title, source_type, project_id, org_id, status)
      VALUES ('qr_ad_sealed', ?1, 'Sealed RFQ', 'manual', ?2, ?3, 'draft')`,
  TARGET, SEALED_PROJECT, P);
  run(sqlite, `INSERT INTO package_purchases (id, user_id, workflow_id, project_id)
      VALUES (9101, ?1, 'wf_ad_opaque', ?2)`, TARGET, SEALED_PROJECT);
  run(sqlite, `INSERT INTO user_batteries
      (id, user_id, org_id, model_name, chemistry, nominal_voltage, nominal_capacity_ah)
      VALUES ('ub_ad_sealed', ?1, ?2, 'AD Battery', 'VRLA', 12, 100)`, TARGET, P);
  run(sqlite, `INSERT INTO user_discharge_rates
      (user_battery_id, end_voltage_vpc, duration_minutes, amps)
      VALUES ('ub_ad_sealed', 1.8, 60, 10)`);
  run(sqlite, `INSERT INTO doc_extractions (id, upload_id, status)
      VALUES ('de_ad_sealed', 'pdu_ad_sealed', 'review')`);

  // Exposed personal project: O's thread keeps it out of S.
  run(sqlite, `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
      VALUES ('th_ad_exposed', 'pc_ad_exposed', 'GENERAL', 'Exposed', ?1)`, OTHER);

  // Business project: kept rows plus the quote/letter/lead-release shapes Sprint 2 needs.
  run(sqlite, `INSERT INTO doc_register
      (id, project_id, doc_number, title, doc_type, user_id, org_id)
      VALUES ('dr_ad_business', ?1, 'AD-BUS-001', 'Business doc', 'TECHNICAL_DOCS', ?2, ?3)`,
  BUSINESS_PROJECT, TARGET, B);
  run(sqlite, `INSERT INTO doc_versions
      (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
      VALUES ('dv_ad_business', 'dr_ad_business', 1, 'sha_ad_business', 'r2/ad/dvb', 10,
              'business.pdf', 'pdf', ?1)`, TARGET);
  run(sqlite, `INSERT INTO project_document_uploads
      (id, user_id, workflow_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
      VALUES ('pdu_ad_kept', ?1, ?2, 'kept.pdf', 'pdf', 'r2/ad/kept', 10, ?3, ?4)`,
  TARGET, W, BUSINESS_PROJECT, B);
  run(sqlite, `INSERT INTO project_document_page_texts
      (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count)
      VALUES ('pdu_ad_kept', 1, 'ebatt', ?1, 'kept page text', 1, 14)`, B);
  const businessHash1 = await computeEventHash(null, '{"business":1}');
  const businessHash2 = await computeEventHash(businessHash1, '{"business":2}');
  run(sqlite, `INSERT INTO revision_events
      (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
      VALUES ('re_ad_business_1', ?1, 'DOC_CREATED', '{"business":1}', ?2, ?3, NULL, 3000)`,
  BUSINESS_PROJECT, TARGET, businessHash1);
  run(sqlite, `INSERT INTO revision_events
      (id, project_id, event_type, payload, actor_id, event_hash, prev_event_hash, created_at)
      VALUES ('re_ad_business_2', ?1, 'VERSION_CREATED', '{"business":2}', 'Target@Example.test', ?2, ?3, 4000)`,
  BUSINESS_PROJECT, businessHash2, businessHash1);
  run(sqlite, `INSERT INTO hybrid_simulations
      (id, user_id, project_workflow_id, project_context_id, org_id, topology, latitude, seed, input_json)
      VALUES ('hs_ad_kept', ?1, ?2, ?3, ?4, 1, 0, 1, '{}')`,
  TARGET, W, BUSINESS_PROJECT, B);
  run(sqlite, `INSERT INTO quote_requests
      (id, user_id, title, source_type, project_id, org_id, status)
      VALUES ('qr_ad_business', ?1, 'Business RFQ', 'manual', ?2, ?3, 'submitted')`,
  TARGET, BUSINESS_PROJECT, B);
  const quoteColumns = `(id, seller_org_id, buyer_org_id, rfq_id, project_id, currency, market_id,
      tax_name, tax_rate_bp, created_by)`;
  const quoteValues = "VALUES (?1, ?2, ?3, ?4, ?5, 'USD', 'us', 'GST', 0, ?6)";
  run(sqlite, `INSERT INTO quotes ${quoteColumns} ${quoteValues}`,
    "q_ad_buyer", VENDOR, B, "qr_ad_business", BUSINESS_PROJECT, null);
  run(sqlite, `INSERT INTO quotes ${quoteColumns} ${quoteValues}`,
    "q_ad_seller", B, O_PERSONAL, null, BUSINESS_PROJECT, TARGET);
  run(sqlite, `INSERT INTO quote_letters
      (id, quote_id, template_version, body_text, body_sha256, signatory_name, signatory_title,
       consent_text_version, authorised_at, buyer_name, buyer_company, buyer_email)
      VALUES ('ql_ad', 'q_ad_buyer', 'v1', 'body', 'sha_body', 'Seller Name', 'Director',
              'consent@1', '2026-02-01T00:00:00Z', 'Target Person', 'Company', 'Target@Example.test')`);
  run(sqlite, `INSERT INTO lead_releases
      (id, quote_id, vendor_kind, vendor_ref, buyer_name, buyer_company, buyer_email,
       consent_text_version, agreed_by_name, agreed_by_title, agreed_at)
      VALUES ('lr_ad', 'q_ad_buyer', 'marketplace', 'vendor-ad', 'Target Person', 'Company',
              'Target@Example.test', 'consent@1', 'Target Person', 'Buyer', '2026-02-01T00:00:00Z')`);

  // Interview rows for U: one operator-entry and one registration respondent.
  run(sqlite, `INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
      VALUES ('coh_ad', 'invited', 'A4', 'AD cohort', ?1)`, TARGET);
  run(sqlite, `INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status,
       created_by, created_at, updated_at)
      VALUES ('inv_ad_operator', 'coh_ad', 'Target@Example.test', 'Target Person',
              'Company', 'buyer', 'sent', ?1, '2020-01-01 00:00:00', '2020-01-01 00:00:00')`, TARGET);
  run(sqlite, `INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status,
       created_by, created_at, updated_at)
      VALUES ('inv_ad_reg', 'coh_ad', 'Target.Reg@Example.test', 'Target Person',
              'Company', 'buyer', 'draft', ?1, '2020-01-01 00:00:00', '2020-01-01 00:00:00')`, TARGET);
  // Email-only branch of ERASE_INVITATIONS_SQL: lower-case address matches U, no respondent.
  // The live-email unique index (migrations/0100:60) is case-sensitive, so this does not collide.
  run(sqlite, `INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status,
       created_by, created_at, updated_at)
      VALUES ('inv_ad_email', 'coh_ad', 'target@example.test', 'Target Person',
              'Company', 'buyer', 'sent', ?1, '2020-01-01 00:00:00', '2020-01-01 00:00:00')`, TARGET);
  run(sqlite, `INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, status)
      VALUES ('resp_ad_operator', 'inv_ad_operator', 'coh_ad', 'operator_entry', ?1, 'active')`, TARGET);
  run(sqlite, `INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, status)
      VALUES ('resp_ad_reg', 'inv_ad_reg', 'coh_ad', 'user_registration', ?1, 'active')`, TARGET);
  run(sqlite, `INSERT INTO interview_responses
      (id, respondent_id, guide_id, bank_version, status)
      VALUES ('ir_ad_operator', 'resp_ad_operator', 'A4', 'A4@1', 'in_progress')`);
  run(sqlite, `INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, source)
      VALUES ('ia_ad_operator', 'ir_ad_operator', 'A4.01', 1, 'answered', 'form')`);
  run(sqlite, `INSERT INTO interview_messages
      (id, response_id, seq, role, content)
      VALUES ('im_ad_operator', 'ir_ad_operator', 1, 'interviewer', 'hello')`);
  run(sqlite, `INSERT INTO interview_reviews (id, response_id, recorded_by)
      VALUES ('irv_ad_operator', 'ir_ad_operator', ?1)`, TARGET);
  run(sqlite, `INSERT INTO interview_verdicts
      (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
      VALUES ('iver_ad_operator', 'ir_ad_operator', 'H1', 'supports', 'evidence', ?1)`, TARGET);
  run(sqlite, `INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256)
      VALUES ('art_ad_operator', 'resp_ad_operator', 'ir_ad_operator',
              'interview-artefacts/resp_ad_operator/art_ad_operator',
              'art.pdf', 'application/pdf', 10, 'sha_art')`);
  run(sqlite, `INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method)
      VALUES ('con_ad_operator', 'resp_ad_operator', 'consent@1', '["form"]', 'self')`);

  // Other delete-table rows reached through U.
  run(sqlite, `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
      VALUES ('thread_ad_operator', 'ebatt', ?1, ?2)`, TARGET, BUSINESS_PROJECT);
  run(sqlite, `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json)
      VALUES ('msg_ad_operator', 'thread_ad_operator', 1, 'user', '{"text":"hi"}')`);
  run(sqlite, `INSERT INTO ai_thread_checkpoints
      (id, thread_id, through_turn_index, summary_text, source_turn_count)
      VALUES ('ckpt_ad_operator', 'thread_ad_operator', 1, 'summary', 1)`);
  run(sqlite, `INSERT INTO ai_message_feedback
      (id, tenant_id, user_id, thread_id, message_id, vote)
      VALUES ('fb_ad_operator', 'ebatt', ?1, 'thread_ad_operator', 'msg_ad_operator', 1)`, TARGET);
  run(sqlite, `INSERT INTO api_keys (id, key_hash, key_prefix, user_id, name)
      VALUES ('key_ad_target', 'hash_ad_target', 'ad_targ', ?1, 'AD key')`, TARGET);
  run(sqlite, `INSERT INTO api_usage_logs
      (id, user_id, endpoint, status_code, response_time_ms)
      VALUES ('aul_ad_target', ?1, '/api/v1/calculate/ieee485', 200, 5)`, TARGET);
  run(sqlite, `INSERT INTO user_sessions (id, user_id, expires_at)
      VALUES ('sess_ad_target', ?1, '2030-01-01T00:00:00Z')`, TARGET);
  run(sqlite, `INSERT INTO testimonials
      (id, tenant_id, user_id, body, byline, name_style, company_permission,
       features_ticked, features_proven, content_sha256, consent_version, status, submitted_at)
      VALUES ('t_ad_target', 'ebatt', ?1, 'AD testimonial', 'Target T.', 'initial', 0,
              '["ieee485"]', '["ieee485"]', 'sha_ad_t', 'testimonial-consent@1', 'submitted',
              '2026-01-01T00:00:00Z')`, TARGET);
  run(sqlite, `INSERT INTO user_datasheet_extractions (id, user_id, filename)
      VALUES ('ude_ad_target', ?1, 'target.pdf')`, TARGET);
  run(sqlite, `INSERT INTO org_invitations (id, org_id, email, expires_at)
      VALUES ('oi_ad_target', ?1, 'Target@Example.test', '2030-01-01T00:00:00Z')`, B);

  // The second account's control rows in every touched table.
  run(sqlite, `INSERT INTO project_document_uploads
      (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
      VALUES ('pdu_o_ad', ?1, 'o.pdf', 'pdf', 'r2/o/pdu', 10, 'pc_o_ad', ?2)`,
  OTHER, O_PERSONAL);
  run(sqlite, `INSERT INTO project_document_page_texts
      (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count)
      VALUES ('pdu_o_ad', 1, 'ebatt', ?1, 'o page text', 1, 11)`, O_PERSONAL);
  run(sqlite, `INSERT INTO doc_register
      (id, project_id, doc_number, title, doc_type, user_id, org_id)
      VALUES ('dr_o_ad', 'pc_o_ad', 'O-001', 'O doc', 'TECHNICAL_DOCS', ?1, ?2)`,
  OTHER, O_PERSONAL);
  run(sqlite, `INSERT INTO doc_versions
      (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
      VALUES ('dv_o_ad', 'dr_o_ad', 1, 'sha_o', 'r2/o/dv', 10, 'o.pdf', 'pdf', ?1)`, OTHER);
  run(sqlite, `INSERT INTO design_packages
      (id, project_id, package_type, created_by) VALUES ('dp_o_ad', 'pc_o_ad', 'WORKFLOW_OUTPUT', ?1)`,
  OTHER);
  run(sqlite, `INSERT INTO design_package_items
      (id, package_id, doc_id, doc_type, idempotency_key)
      VALUES ('dpi_o_ad', 'dp_o_ad', 'dr_o_ad', 'TECHNICAL_DOCS', 'idem_o_ad')`);
  run(sqlite, `INSERT INTO project_knowledge (id, project_id, key, value_text, source)
      VALUES ('pk_o_ad', 'pc_o_ad', 'o.key', 'value', 'manual')`);
  const otherHash = await computeEventHash(null, '{"o":1}');
  run(sqlite, `INSERT INTO revision_events
      (id, project_id, event_type, payload, actor_id, event_hash, created_at)
      VALUES ('re_o_ad', 'pc_o_ad', 'DOC_CREATED', '{"o":1}', ?1, ?2, 5000)`,
  OTHER, otherHash);
  run(sqlite, `INSERT INTO hybrid_simulations
      (id, user_id, project_context_id, org_id, topology, latitude, seed, input_json)
      VALUES ('hs_o_ad', ?1, 'pc_o_ad', ?2, 1, 0, 1, '{}')`, OTHER, O_PERSONAL);
  run(sqlite, `INSERT INTO user_batteries
      (id, user_id, org_id, model_name, chemistry, nominal_voltage, nominal_capacity_ah)
      VALUES ('ub_o_ad', ?1, ?2, 'O Battery', 'VRLA', 12, 100)`, OTHER, O_PERSONAL);
  run(sqlite, `INSERT INTO user_discharge_rates
      (user_battery_id, end_voltage_vpc, duration_minutes, amps)
      VALUES ('ub_o_ad', 1.8, 60, 10)`);
  run(sqlite, `INSERT INTO quote_requests
      (id, user_id, title, source_type, project_id, org_id, status)
      VALUES ('qr_o_ad', ?1, 'O RFQ', 'manual', 'pc_o_ad', ?2, 'draft')`, OTHER, O_PERSONAL);
  run(sqlite, `INSERT INTO package_purchases (id, user_id, workflow_id, project_id)
      VALUES (9201, ?1, 'wf_o_ad_opaque', 'pc_o_ad')`, OTHER);
  run(sqlite, `INSERT INTO doc_extractions (id, upload_id, status)
      VALUES ('de_o_ad', 'pdu_o_ad', 'review')`);
  run(sqlite, `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
      VALUES ('thread_o_ad', 'ebatt', ?1, 'pc_o_ad')`, OTHER);
  run(sqlite, `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json)
      VALUES ('msg_o_ad', 'thread_o_ad', 1, 'user', '{"text":"o"}')`);
  run(sqlite, `INSERT INTO ai_thread_checkpoints
      (id, thread_id, through_turn_index, summary_text, source_turn_count)
      VALUES ('ckpt_o_ad', 'thread_o_ad', 1, 'summary', 1)`);
  run(sqlite, `INSERT INTO ai_message_feedback
      (id, tenant_id, user_id, thread_id, message_id, vote)
      VALUES ('fb_o_ad', 'ebatt', ?1, 'thread_o_ad', 'msg_o_ad', 1)`, OTHER);
  run(sqlite, `INSERT INTO api_keys (id, key_hash, key_prefix, user_id, name)
      VALUES ('key_o_ad', 'hash_o_ad', 'o_key', ?1, 'O key')`, OTHER);
  run(sqlite, `INSERT INTO api_usage_logs
      (id, user_id, endpoint, status_code, response_time_ms)
      VALUES ('aul_o_ad', ?1, '/api/v1/calculate/ieee485', 200, 5)`, OTHER);
  run(sqlite, `INSERT INTO user_sessions (id, user_id, expires_at)
      VALUES ('sess_o_ad', ?1, '2030-01-01T00:00:00Z')`, OTHER);
  run(sqlite, `INSERT INTO testimonials
      (id, tenant_id, user_id, body, byline, name_style, company_permission,
       features_ticked, features_proven, content_sha256, consent_version, status, submitted_at)
      VALUES ('t_o_ad', 'ebatt', ?1, 'O testimonial', 'Other O.', 'initial', 0,
              '["ieee485"]', '["ieee485"]', 'sha_o_t', 'testimonial-consent@1', 'submitted',
              '2026-01-01T00:00:00Z')`, OTHER);
  run(sqlite, `INSERT INTO user_datasheet_extractions (id, user_id, filename)
      VALUES ('ude_o_ad', ?1, 'other.pdf')`, OTHER);
  run(sqlite, `INSERT INTO org_invitations (id, org_id, email, expires_at)
      VALUES ('oi_o_ad', ?1, 'other@example.test', '2030-01-01T00:00:00Z')`, B);
  run(sqlite, `INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
      VALUES ('coh_o_ad', 'invited', 'A4', 'O cohort', ?1)`, OTHER);
  run(sqlite, `INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
      VALUES ('inv_o_ad', 'coh_o_ad', 'other@example.test', 'Other Person', 'O Company',
              'buyer', 'sent', ?1)`, OTHER);
  run(sqlite, `INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, status)
      VALUES ('resp_o_ad', 'inv_o_ad', 'coh_o_ad', 'user_registration', ?1, 'active')`, OTHER);
  run(sqlite, `INSERT INTO interview_responses
      (id, respondent_id, guide_id, bank_version, status)
      VALUES ('ir_o_ad', 'resp_o_ad', 'A4', 'A4@1', 'in_progress')`);
  run(sqlite, `INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, source)
      VALUES ('ia_o_ad', 'ir_o_ad', 'A4.01', 1, 'answered', 'form')`);
  run(sqlite, `INSERT INTO interview_messages
      (id, response_id, seq, role, content)
      VALUES ('im_o_ad', 'ir_o_ad', 1, 'interviewer', 'hello')`);
  run(sqlite, `INSERT INTO interview_reviews (id, response_id, recorded_by)
      VALUES ('irv_o_ad', 'ir_o_ad', ?1)`, OTHER);
  run(sqlite, `INSERT INTO interview_verdicts
      (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
      VALUES ('iver_o_ad', 'ir_o_ad', 'H1', 'supports', 'evidence', ?1)`, OTHER);
  run(sqlite, `INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256)
      VALUES ('art_o_ad', 'resp_o_ad', 'ir_o_ad', 'r2/o/art', 'o.pdf', 'application/pdf', 10, 'sha_o_art')`);
  run(sqlite, `INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method)
      VALUES ('con_o_ad', 'resp_o_ad', 'consent@1', '["form"]', 'self')`);
}
