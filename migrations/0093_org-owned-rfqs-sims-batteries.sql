-- MT-P1B-S3 (EBATT-681): org_id on hybrid_simulations and user_batteries; quote_requests gap fill.
-- (ADR-049 rule 1; docs/multi-tenancy/02 I1.) Additive only: two nullable columns, two indexes,
-- four backfill UPDATEs, three triggers. No DROP, no rebuild (0043 lesson), no CHECK (0081).
-- quote_requests.org_id exists (0087:15) and is NOT re-added. Steps 3-4 touch only rows 0087 could
-- not see (NULL: drafts created since, createQuoteRequest wrote no org_id) and rows stamped with the
-- operator org (A2 of EBATT-673: operator staff act in their personal org; spec §2).
-- Operator amendment A1: an RFQ or simulation linked to a project takes the PROJECT's org first
-- (quote_requests.project_id / hybrid_simulations.project_context_id -> project_contexts.org_id),
-- then the owner's personal org: the doc_register/pdu pattern (0091 steps 1-3). Without it an
-- RFQ "attached to project" by quote-tools.ts would be hidden from the project's org.
-- Personal-org fallback (ADR-044 Risks; as 0087 and 0091): every row whose owner has a personal org
-- takes it; no site or organisation is excluded (EBATT-960).
-- Operator amendment A2: 'anonymous' simulations always stay NULL (creator rule, as today).
-- Every UPDATE skips rows whose new value would be NULL, so a re-run changes 0 rows.
-- user_batteries and quote_requests are STRICT; a nullable TEXT ... REFERENCES column is legal there.
-- WARNING (as 0086/0091): a users-table rebuild cascades organisations(personal).

ALTER TABLE hybrid_simulations ADD COLUMN org_id TEXT REFERENCES organisations(id);
ALTER TABLE user_batteries ADD COLUMN org_id TEXT REFERENCES organisations(id);
CREATE INDEX idx_hybrid_simulations_org ON hybrid_simulations(org_id, created_at DESC);
CREATE INDEX idx_user_batteries_org ON user_batteries(org_id);

-- 1. Simulations -> linked project's org, else personal org.
UPDATE hybrid_simulations SET org_id = COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = hybrid_simulations.project_context_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = hybrid_simulations.user_id))
 WHERE org_id IS NULL
   AND user_id <> 'anonymous'
   AND COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = hybrid_simulations.project_context_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = hybrid_simulations.user_id)) IS NOT NULL;

-- 2. User batteries (no project column) -> personal org.
UPDATE user_batteries
   SET org_id = (SELECT o.id FROM organisations o WHERE o.personal_user_id = user_batteries.user_id)
 WHERE org_id IS NULL
   AND EXISTS (SELECT 1 FROM organisations o WHERE o.personal_user_id = user_batteries.user_id);

-- 3. RFQs 0087 could not see -> linked project's org, else personal org.
UPDATE quote_requests SET org_id = COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = quote_requests.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = quote_requests.user_id))
 WHERE org_id IS NULL
   AND COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = quote_requests.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = quote_requests.user_id)) IS NOT NULL;

-- 4. RFQs stamped with the operator org at submit (submit/route.ts passed actor.org.id) ->
--    linked project's org, else the requester's personal org. Never re-set to org_ebatt; a row
--    with neither (no project org, no personal org) stays in org_ebatt.
UPDATE quote_requests SET org_id = COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = quote_requests.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = quote_requests.user_id))
 WHERE org_id = 'org_ebatt'
   AND COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = quote_requests.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = quote_requests.user_id)) IS NOT NULL
   AND COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = quote_requests.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = quote_requests.user_id)) <> 'org_ebatt';

-- 5. Writers that do not name org_id (AI tools, executeRfqStep, battery uploads, and every
--    createQuoteRequest/createSimulation call until Sprints 2/4 pass the acting org).
CREATE TRIGGER quote_requests_default_org AFTER INSERT ON quote_requests
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE quote_requests SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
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

CREATE TRIGGER user_batteries_default_org AFTER INSERT ON user_batteries
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE user_batteries
     SET org_id = (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id)
   WHERE id = NEW.id;
END;
