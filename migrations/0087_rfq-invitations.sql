-- EBATT-659 (MT-P1A-S2): site-owner RFQ routing (ADR-047 rule 4; 05-ROADMAP Phase 1A row 76).
-- Additive only: two nullable columns on quote_requests, one new table, two indexes.
-- No DROP and no table rebuild (the 0043 lesson). No CHECK (house rule, 0081): the
-- vocabularies live in src/lib/quotes/routing.ts, and rfq_invitations may become an FK
-- target in MT-P1A-S3/S4.
-- ADD COLUMN ... REFERENCES precedents: 0012:5, 0028:6, 0086:46.
-- WARNING (A6): rfq_invitations.rfq_id is NO ACTION, not CASCADE. A future
-- quote_requests rebuild (DROP TABLE / RENAME, the 0072 pattern) FAILS while any
-- invitation references it — verified under PRAGMA defer_foreign_keys = TRUE — so such
-- a rebuild must copy and restore the invitations and re-point the FK deliberately.
-- A2 (ADR-044 Risks: backfill mistakes): every requester with a personal org is assigned it; no
-- site or organisation is excluded (EBATT-960 removed the branded-tenant filter).
-- 'org_u_' is the id scheme of both writers of personal orgs (0086:56-61, ensurePersonalOrg).

ALTER TABLE quote_requests ADD COLUMN org_id TEXT REFERENCES organisations(id);
ALTER TABLE quote_requests ADD COLUMN site_id TEXT REFERENCES tenants(id);
CREATE INDEX idx_quote_requests_org ON quote_requests(org_id);

CREATE TABLE rfq_invitations (
  id TEXT PRIMARY KEY,
  rfq_id TEXT NOT NULL REFERENCES quote_requests(id),   -- A6: NO ACTION, never CASCADE
  invitee_org_id TEXT NOT NULL REFERENCES organisations(id),
  role TEXT NOT NULL DEFAULT 'prime',       -- INVITATION_ROLES: prime | supplier
  reason TEXT NOT NULL,                     -- INVITATION_REASONS: site_owner (Phase 1A)
  status TEXT NOT NULL DEFAULT 'pending',   -- INVITATION_STATUSES: pending | sent | viewed | accepted | declined | expired
  sla_deadline INTEGER,                     -- unix seconds; Phase 1A = the RFQ's expires_at
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (rfq_id, invitee_org_id)
) STRICT;
CREATE INDEX idx_rfq_invitations_org ON rfq_invitations(invitee_org_id, status);

-- Backfill the buyer org from the requester's personal org (03-TARGET-ARCHITECTURE §9 M2).
-- site_id stays NULL for pre-0087 rows: their origin site was never recorded, and guessing
-- 'ebatt' would misattribute a branded site's RFQs. They are not retro-routed.
-- WHERE org_id IS NULL makes a re-run (or a batched manual re-run) idempotent.
UPDATE quote_requests
   SET org_id = 'org_u_' || user_id
 WHERE org_id IS NULL
   AND user_id IN (SELECT personal_user_id FROM organisations
                    WHERE kind = 'personal' AND personal_user_id IS NOT NULL
                      AND id = 'org_u_' || personal_user_id);
