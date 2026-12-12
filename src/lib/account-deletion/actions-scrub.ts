// EBATT-898 AD_S2 (Sprint 2) — the scrub-side statements of execute (plan step 7).
// Every `sql` is one static string literal with numbered binds; the target-org predicate
// (TGT) and the buyer predicate (BUYER) are written inline so scripts/org-scope-guard.ts
// reads them, and no account email is bound (it is read back by id where needed).
import type { ActionSpec } from "./types";

/** Step 7, in spec §4.5 order. Each statement binds the prefix of `[U, P, S, W, L, D]` it references. */
export const SCRUB_ACTIONS: readonly ActionSpec[] = [
  {
    table: "atlas_promotions", step: 7,
    sql: `UPDATE atlas_promotions
   SET promoted_by_email = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE promoted_by = ?1`,
  },
  {
    table: "atlas_review_decisions", step: 7,
    sql: `UPDATE atlas_review_decisions
   SET reviewer_email = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE reviewer_user_id = ?1`,
  },
  {
    table: "expert_requests", step: 7,
    sql: `UPDATE expert_requests
   SET question_body = '[removed]'
 WHERE user_id = ?1`,
  },
  {
    table: "hybrid_simulations", step: 7,
    sql: `UPDATE hybrid_simulations
   SET contact_email = NULL, contact_name = NULL, contact_company = NULL, contact_phone = NULL
 WHERE hybrid_simulations.user_id = ?1
   AND (hybrid_simulations.org_id = ?2 OR hybrid_simulations.org_id IS NULL
        OR hybrid_simulations.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))`,
  },
  {
    table: "lead_releases", step: 7,
    sql: `UPDATE lead_releases
   SET buyer_name = 'Deleted account', buyer_company = 'Deleted account',
       buyer_email = 'deleted-' || ?6 || '@deleted.invalid',
       buyer_address = NULL, buyer_phone = NULL
 WHERE quote_id IN (SELECT qr.id FROM quote_requests qr
                     WHERE qr.user_id = ?1
                       AND (qr.org_id = ?2 OR qr.org_id IS NULL
                            OR qr.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1)))
    OR quote_id IN (SELECT q.id FROM quotes q
                     WHERE q.buyer_org_id = ?2
                        OR q.rfq_id IN (SELECT qr2.id FROM quote_requests qr2
                                         WHERE qr2.user_id = ?1
                                           AND (qr2.org_id = ?2 OR qr2.org_id IS NULL
                                                OR qr2.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))))`,
  },
  {
    table: "quote_letters", step: 7,
    sql: `UPDATE quote_letters
   SET buyer_name = 'Deleted account', buyer_company = 'Deleted account',
       signatory_name = 'Deleted account',
       buyer_email = 'deleted-' || ?6 || '@deleted.invalid',
       buyer_address = NULL, buyer_phone = NULL
 WHERE quote_id IN (SELECT qr.id FROM quote_requests qr
                     WHERE qr.user_id = ?1
                       AND (qr.org_id = ?2 OR qr.org_id IS NULL
                            OR qr.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1)))
    OR quote_id IN (SELECT q.id FROM quotes q
                     WHERE q.buyer_org_id = ?2
                        OR q.rfq_id IN (SELECT qr2.id FROM quote_requests qr2
                                         WHERE qr2.user_id = ?1
                                           AND (qr2.org_id = ?2 OR qr2.org_id IS NULL
                                                OR qr2.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))))`,
  },
  {
    table: "quote_requests", step: 7,
    sql: `UPDATE quote_requests
   SET buyer_name = 'Deleted account', buyer_company = 'Deleted account'
 WHERE quote_requests.user_id = ?1
   AND (quote_requests.org_id = ?2 OR quote_requests.org_id IS NULL
        OR quote_requests.org_id IN (SELECT mem.org_id FROM memberships mem WHERE mem.user_id = ?1))`,
  },
  {
    table: "project_contexts", step: 7,
    sql: `UPDATE project_contexts
   SET name = 'Deleted project',
       location_json = '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}'
 WHERE (project_contexts.org_id = ?2
        OR (project_contexts.org_id IS NULL AND project_contexts.user_id = ?1))
   AND project_contexts.id NOT IN (SELECT value FROM json_each(?3))`,
  },
  {
    table: "messages", step: 7,
    sql: `UPDATE messages
   SET from_party_id = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(from_party_id) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "revision_events", step: 7,
    sql: `UPDATE revision_events
   SET actor_id = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(actor_id) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "rfi_responses", step: 7,
    sql: `UPDATE rfi_responses
   SET responded_by_party_id = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(responded_by_party_id) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "rfis", step: 7,
    sql: `UPDATE rfis
   SET raised_by_party_id = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(raised_by_party_id) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "transmittal_acks", step: 7,
    sql: `UPDATE transmittal_acks
   SET acked_by = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(acked_by) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "transmittal_recipients", step: 7,
    sql: `UPDATE transmittal_recipients
   SET party_id = 'deleted-' || ?6 || '@deleted.invalid'
 WHERE lower(party_id) = lower((SELECT email FROM users WHERE id = ?1))`,
  },
  {
    table: "statement_line_verdicts", step: 7,
    sql: `UPDATE statement_line_verdicts
   SET decided_by = 'deleted:' || ?6
 WHERE decided_by = ?1`,
  },
  {
    table: "statement_line_verdict_history", step: 7,
    sql: `UPDATE statement_line_verdict_history
   SET decided_by = 'deleted:' || ?6
 WHERE decided_by = ?1`,
  },
  {
    table: "vendor_leads", step: 7,
    sql: `UPDATE vendor_leads
   SET contact_details_json = NULL
 WHERE user_id = ?1`,
  },
  {
    table: "usage_events", step: 7,
    sql: `UPDATE usage_events
   SET user_id = NULL, org_id = CASE WHEN org_id = ?2 THEN NULL ELSE org_id END
 WHERE user_id = ?1`,
  },
  {
    table: "engineering_charges", step: 7,
    sql: `UPDATE engineering_charges
   SET buyer_contact_email = NULL, buyer_note = NULL
 WHERE buyer_user_id = ?1`,
  },
];
