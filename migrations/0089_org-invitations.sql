-- MT-P1B-S1 (EBATT-669): organisation invitations and the per-session acting org (ADR-044;
-- docs/multi-tenancy/03 §2 "stored per session"). Additive only: one new table, two indexes, one
-- nullable column. No DROP, no rebuild (0043 lesson). No CHECK (house rule, 0081):
-- src/lib/orgs/types.ts owns every vocabulary named below.
-- WARNING (as 0086): a users-table rebuild fires ON DELETE SET NULL on invited_by/accepted_by.

CREATE TABLE org_invitations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,                          -- lower-cased at write
  role TEXT NOT NULL DEFAULT 'member',          -- MEMBERSHIP_ROLES
  project_access TEXT NOT NULL DEFAULT 'own',   -- PROJECT_ACCESS_LEVELS
  status TEXT NOT NULL DEFAULT 'pending',       -- INVITATION_STATUSES: pending | accepted | revoked
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  accepted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,                     -- datetime('now', '+14 days') format
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- At most one pending invitation per org and address; a re-invite revokes the old one first.
CREATE UNIQUE INDEX idx_org_invitations_pending ON org_invitations(org_id, email) WHERE status = 'pending';
CREATE INDEX idx_org_invitations_email ON org_invitations(email, status);

-- The org chosen with the switcher. No FK: it is re-validated against memberships on every
-- request (02 I2), so a stale id selects nothing.
ALTER TABLE user_sessions ADD COLUMN acting_org_id TEXT;
