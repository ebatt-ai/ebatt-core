/**
 * EBATT-898 Sprint 2 — the scrub/keep seed of the migrations-built deletion fixture.
 * Every row here feeds one §4.5 statement and its §5 Sprint 2 assertion. Foreign keys
 * are on, so parents come first. P never owns a product or brand: `orgHasRegistryPresence`
 * would otherwise refuse Sprint 3's clean preview with `personal_org_in_trade`; the
 * product and manufacturer rows belong to VENDOR.
 */
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { run } from "./schema";
import { B, BUSINESS_PROJECT, O_PERSONAL, OTHER, P, TARGET, VENDOR } from "./fixture-support";

/** Seeds the Sprint 2 scrub/keep rows and the O-side controls. */
export function seedScrubKeep(sqlite: SqliteDb): void {
  // Registry parents, owned by VENDOR (never P).
  run(sqlite, `INSERT INTO atlas_manufacturers
      (manufacturer_id, name, crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at)
      VALUES ('amfr_ad', 'AD Manufacturer', 'active', 'published', 1,
              '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`);
  run(sqlite, `INSERT INTO manufacturers (id, name, country, vendor_type, org_id)
      VALUES (7701, 'AD Manufacturer', 'NZ', 'battery', ?1)`, VENDOR);
  run(sqlite, `INSERT INTO products
      (id, category, name, visibility, owner_org_id, trust_tier)
      VALUES ('prod_ad', 'battery', 'AD Product', 'public', ?1, 'T0')`, VENDOR);

  // atlas promotions / review decisions: email columns scrubbed.
  run(sqlite, `INSERT INTO atlas_promotions
      (id, atlas_product_id, atlas_manufacturer_id, promoted_by, promoted_by_email,
       promoted_at, chemistry_mapped)
      VALUES ('ap_ad', 'aprod_ad', 'amfr_ad', ?1, 'Target@Example.test',
              '2026-01-01T00:00:00Z', 'VRLA')`, TARGET);
  run(sqlite, `INSERT INTO atlas_promotions
      (id, atlas_product_id, atlas_manufacturer_id, promoted_by, promoted_by_email,
       promoted_at, chemistry_mapped)
      VALUES ('ap_o_ad', 'aprod_o_ad', 'amfr_ad', ?1, 'other@example.test',
              '2026-01-01T00:00:00Z', 'VRLA')`, OTHER);
  run(sqlite, `INSERT INTO atlas_review_decisions
      (decision_id, manufacturer_id, reviewer_user_id, reviewer_email, decision,
       source_balance_at_decision, decided_at)
      VALUES ('ard_ad', 'amfr_ad', ?1, 'Target@Example.test', 'approve', 1,
              '2026-01-01T00:00:00Z')`, TARGET);
  run(sqlite, `INSERT INTO atlas_review_decisions
      (decision_id, manufacturer_id, reviewer_user_id, reviewer_email, decision,
       source_balance_at_decision, decided_at)
      VALUES ('ard_o_ad', 'amfr_ad', ?1, 'other@example.test', 'reject', 1,
              '2026-01-01T00:00:00Z')`, OTHER);

  // Expert request body scrubbed.
  run(sqlite, `INSERT INTO expert_requests
      (id, tenant_id, user_id, project_context_id, question_body)
      VALUES ('er_ad', 'ebatt', ?1, ?2, 'Target question')`, TARGET, BUSINESS_PROJECT);
  run(sqlite, `INSERT INTO expert_requests
      (id, tenant_id, user_id, project_context_id, question_body)
      VALUES ('er_o_ad', 'ebatt', ?1, ?2, 'Other question')`, OTHER, "pc_o_ad");

  // Business simulation gains the four contact columns to be nulled.
  run(sqlite, `UPDATE hybrid_simulations
      SET contact_email = 'Target@Example.test', contact_name = 'Target Person',
          contact_company = 'Company', contact_phone = '+100'
    WHERE id = 'hs_ad_kept'`);

  // Buyer name/company on the kept RFQ; address/phone on the buyer-side letter and release.
  run(sqlite, `UPDATE quote_requests
      SET buyer_name = 'Target Person', buyer_company = 'Company'
    WHERE id = 'qr_ad_business'`);
  run(sqlite, `UPDATE quote_requests
      SET buyer_name = 'Other Person', buyer_company = 'O Company'
    WHERE id = 'qr_o_ad'`);
  run(sqlite, `UPDATE quote_letters SET buyer_address = '1 Target St', buyer_phone = '+111'
    WHERE id = 'ql_ad'`);
  run(sqlite, `UPDATE lead_releases SET buyer_address = '1 Target St', buyer_phone = '+111'
    WHERE id = 'lr_ad'`);

  // Seller-side letter and lead release (created by U, buyer O): the BUYER regression.
  run(sqlite, `INSERT INTO quote_letters
      (id, quote_id, template_version, body_text, body_sha256, signatory_name, signatory_title,
       consent_text_version, authorised_at, buyer_name, buyer_company, buyer_email,
       buyer_address, buyer_phone)
      VALUES ('ql_ad_seller', 'q_ad_seller', 'v1', 'body', 'sha_body', 'Seller Name', 'Director',
              'consent@1', '2026-02-01T00:00:00Z', 'Other Person', 'O Company',
              'other@example.test', '2 Other St', '+222')`);
  run(sqlite, `INSERT INTO lead_releases
      (id, quote_id, vendor_kind, vendor_ref, buyer_name, buyer_company, buyer_email,
       buyer_address, buyer_phone, consent_text_version, agreed_by_name, agreed_by_title, agreed_at)
      VALUES ('lr_ad_seller', 'q_ad_seller', 'marketplace', 'vendor-ad', 'Other Person',
              'O Company', 'other@example.test', '2 Other St', '+222', 'consent@1',
              'Other Person', 'Buyer', '2026-02-01T00:00:00Z')`);

  // Exposed personal project: a non-default location_json to prove the scrub writes the default.
  run(sqlite, `UPDATE project_contexts
      SET location_json = '{"country":"NZ","region":"Auckland","lat":-36.8,"lng":174.7,"altitudeM":10,"seismicZone":"Z1"}'
    WHERE id = 'pc_ad_exposed'`);

  // Threads/messages, RFIs, transmittals: party email columns scrubbed.
  run(sqlite, `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
      VALUES ('th_ad_business', ?1, 'GENERAL', 'Business thread', ?2)`, BUSINESS_PROJECT, TARGET);
  run(sqlite, `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
      VALUES ('th_o_ad', 'pc_o_ad', 'GENERAL', 'O thread', ?1)`, OTHER);
  run(sqlite, `INSERT INTO messages
      (id, thread_id, project_id, direction, channel, from_party_id, body, created_by)
      VALUES ('msg_ad_business', 'th_ad_business', ?1, 'OUTBOUND', 'PORTAL',
              'Target@Example.test', 'hello', ?2)`, BUSINESS_PROJECT, TARGET);
  run(sqlite, `INSERT INTO messages
      (id, thread_id, project_id, direction, channel, from_party_id, body, created_by)
      VALUES ('msg_o_business', 'th_o_ad', 'pc_o_ad', 'INBOUND', 'PORTAL',
              'other@example.test', 'hi', ?1)`, OTHER);
  run(sqlite, `INSERT INTO rfis
      (id, project_id, rfi_no, thread_id, title, raised_by_party_id)
      VALUES ('rfi_ad', ?1, 'AD-RFI-1', 'th_ad_business', 'Target RFI', 'Target@Example.test')`,
  BUSINESS_PROJECT);
  run(sqlite, `INSERT INTO rfis
      (id, project_id, rfi_no, thread_id, title, raised_by_party_id)
      VALUES ('rfi_o_ad', 'pc_o_ad', 'O-RFI-1', 'th_o_ad', 'O RFI', 'other@example.test')`);
  run(sqlite, `INSERT INTO rfi_responses
      (id, rfi_id, message_id, responded_by_party_id)
      VALUES ('rr_ad', 'rfi_ad', 'msg_ad_business', 'Target@Example.test')`);
  run(sqlite, `INSERT INTO rfi_responses
      (id, rfi_id, message_id, responded_by_party_id)
      VALUES ('rr_o_ad', 'rfi_o_ad', 'msg_o_business', 'other@example.test')`);
  run(sqlite, `INSERT INTO transmittals
      (id, project_id, transmittal_no, subject, purpose_code, issued_by)
      VALUES ('tr_ad', ?1, 'AD-TR-1', 'Target transmittal', 'IFI', ?2)`, BUSINESS_PROJECT, TARGET);
  run(sqlite, `INSERT INTO transmittals
      (id, project_id, transmittal_no, subject, purpose_code, issued_by)
      VALUES ('tr_o_ad', 'pc_o_ad', 'O-TR-1', 'O transmittal', 'IFI', ?1)`, OTHER);
  run(sqlite, `INSERT INTO transmittal_recipients
      (id, transmittal_id, party_id, delivery_method)
      VALUES ('trr_ad', 'tr_ad', 'Target@Example.test', 'EMAIL')`);
  run(sqlite, `INSERT INTO transmittal_recipients
      (id, transmittal_id, party_id, delivery_method)
      VALUES ('trr_o_ad', 'tr_o_ad', 'other@example.test', 'EMAIL')`);
  run(sqlite, `INSERT INTO transmittal_acks
      (id, recipient_id, ack_status, acked_by)
      VALUES ('tra_ad', 'trr_ad', 'ACKED', 'Target@Example.test')`);
  run(sqlite, `INSERT INTO transmittal_acks
      (id, recipient_id, ack_status, acked_by)
      VALUES ('tra_o_ad', 'trr_o_ad', 'ACKED', 'other@example.test')`);

  // Statement verdicts and their history: decided_by scrubbed.
  run(sqlite, `INSERT INTO statement_line_verdicts
      (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period, verdict,
       currency, decided_by, decided_at)
      VALUES ('slv_ad', 'generic', 'q_ad_buyer', 'org', ?1, ?1, '2026-01', 'confirmed',
              'USD', ?2, '2026-01-01T00:00:00Z')`, VENDOR, TARGET);
  run(sqlite, `INSERT INTO statement_line_verdicts
      (id, quote_kind, quote_ref, vendor_kind, vendor_ref, vendor_org_id, period, verdict,
       currency, decided_by, decided_at)
      VALUES ('slv_o_ad', 'generic', 'q_ad_seller', 'org', ?1, ?1, '2026-01', 'confirmed',
              'USD', ?2, '2026-01-01T00:00:00Z')`, VENDOR, OTHER);
  run(sqlite, `INSERT INTO statement_line_verdict_history
      (id, verdict_id, quote_kind, quote_ref, vendor_kind, vendor_ref, period, verdict,
       currency, decided_by, decided_at)
      VALUES ('slh_ad', 'slv_ad', 'generic', 'q_ad_buyer', 'org', ?1, '2026-01', 'confirmed',
              'USD', ?2, '2026-01-01T00:00:00Z')`, VENDOR, TARGET);
  run(sqlite, `INSERT INTO statement_line_verdict_history
      (id, verdict_id, quote_kind, quote_ref, vendor_kind, vendor_ref, period, verdict,
       currency, decided_by, decided_at)
      VALUES ('slh_o_ad', 'slv_o_ad', 'generic', 'q_ad_seller', 'org', ?1, '2026-01', 'confirmed',
              'USD', ?2, '2026-01-01T00:00:00Z')`, VENDOR, OTHER);

  // Vendor leads: contact details nulled.
  run(sqlite, `INSERT INTO vendor_leads
      (id, vendor_id, user_id, trigger_type, system_spec_json, location_summary_json,
       contact_details_json)
      VALUES ('vl_ad', 7701, ?1, 'calculator_match', '{}', '{}',
              '{"email":"Target@Example.test"}')`, TARGET);
  run(sqlite, `INSERT INTO vendor_leads
      (id, vendor_id, user_id, trigger_type, system_spec_json, location_summary_json,
       contact_details_json)
      VALUES ('vl_o_ad', 7701, ?1, 'calculator_match', '{}', '{}',
              '{"email":"other@example.test"}')`, OTHER);

  // Usage events: the P org id is nulled; a business org id stays.
  run(sqlite, `INSERT INTO usage_events (id, kind, tenant_id, org_id, user_id, segment)
      VALUES ('ue_ad_p', 'test', 'ebatt', ?1, ?2, 'test')`, P, TARGET);
  run(sqlite, `INSERT INTO usage_events (id, kind, tenant_id, org_id, user_id, segment)
      VALUES ('ue_ad_b', 'test', 'ebatt', ?1, ?2, 'test')`, B, TARGET);
  run(sqlite, `INSERT INTO usage_events (id, kind, tenant_id, org_id, user_id, segment)
      VALUES ('ue_o_ad', 'test', 'ebatt', ?1, ?2, 'test')`, O_PERSONAL, OTHER);

  // Engineering charges (migration 0126): buyer columns scrubbed, the rest kept.
  run(sqlite, `INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status, buyer_note,
       amount_minor, currency, vendor_terms, waiver_note, accepted_amount_minor,
       accepted_currency, accepted_wording_version, accepted_at, buyer_contact_email, closed_note)
      VALUES ('ec_ad', 'qr_ad_business', 'ebatt', ?1, ?2, ?3, 'accepted', 'Target note',
              1000, 'USD', 'vendor terms', 'waiver note', 1000, 'USD', 'v1',
              '2026-01-01T00:00:00Z', 'Target@Example.test', 'closed note')`,
  VENDOR, B, TARGET);
  run(sqlite, `INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status, buyer_note,
       amount_minor, currency, vendor_terms, waiver_note, accepted_amount_minor,
       accepted_currency, accepted_wording_version, accepted_at, buyer_contact_email, closed_note)
      VALUES ('ec_o_ad', 'qr_o_ad', 'ebatt', ?1, ?2, ?3, 'accepted', 'Other note',
              2000, 'USD', 'vendor terms', 'waiver note', 2000, 'USD', 'v1',
              '2026-01-01T00:00:00Z', 'other@example.test', 'closed note')`,
  VENDOR, O_PERSONAL, OTHER);
  run(sqlite, `INSERT INTO engineering_charge_events
      (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, at)
      VALUES ('ece_ad', 'ec_ad', 'accept', 'buyer', ?1, 1000, 'USD', '2026-01-01T00:00:00Z')`,
  TARGET);
  run(sqlite, `INSERT INTO engineering_charge_events
      (id, charge_id, event, actor_side, actor_user_id, amount_minor, currency, at)
      VALUES ('ece_o_ad', 'ec_o_ad', 'accept', 'buyer', ?1, 2000, 'USD', '2026-01-01T00:00:00Z')`,
  OTHER);
  run(sqlite, `INSERT INTO engineering_charge_defaults
      (site_id, vendor_org_id, amount_minor, currency, vendor_terms, updated_by, updated_at)
      VALUES ('ebatt', ?1, 1000, 'USD', 'default terms', ?2, '2026-01-01T00:00:00Z')`,
  VENDOR, TARGET);

  // Downloads and design-review orders: agent/IP columns nulled; order status is terminal.
  run(sqlite, `INSERT INTO pdf_downloads
      (id, user_id, calculator_type, pdf_tier, calculation_hash, user_agent, download_ip)
      VALUES (9801, ?1, 'ieee485', 'submission', 'hash_ad', 'UA-target', '203.0.113.20')`, TARGET);
  run(sqlite, `INSERT INTO pdf_downloads
      (id, user_id, calculator_type, pdf_tier, calculation_hash, user_agent, download_ip)
      VALUES (9802, ?1, 'ieee485', 'submission', 'hash_o', 'UA-other', '203.0.113.21')`, OTHER);
  run(sqlite, `INSERT INTO design_review_orders
      (id, user_id, org_id, project_context_id, scope, currency, status, terms_version,
       terms_accepted_at, notes)
      VALUES ('dro_ad', ?1, ?2, ?3, 'single_system', 'USD', 'delivered', 'v1',
              '2026-01-01T00:00:00Z', 'Target note')`, TARGET, B, BUSINESS_PROJECT);
  run(sqlite, `INSERT INTO design_review_orders
      (id, user_id, org_id, project_context_id, scope, currency, status, terms_version,
       terms_accepted_at, notes)
      VALUES ('dro_o_ad', ?1, ?2, 'pc_o_ad', 'single_system', 'USD', 'delivered', 'v1',
              '2026-01-01T00:00:00Z', 'Other note')`, OTHER, O_PERSONAL);

  // Personal org business fields (name/status are asserted in the batch suite).
  run(sqlite, `UPDATE organisations SET business_number = 'NZBN123', country = 'NZ'
    WHERE id = ?1`, P);

  // Offers: P's is withdrawn; a business-org offer is the untouched control.
  run(sqlite, `INSERT INTO offers (id, org_id, product_id, currency, status)
      VALUES ('ofr_ad', ?1, 'prod_ad', 'USD', 'active')`, P);
  run(sqlite, `INSERT INTO offers (id, org_id, product_id, currency, status)
      VALUES ('ofr_o_ad', ?1, 'prod_ad', 'USD', 'active')`, B);
}
