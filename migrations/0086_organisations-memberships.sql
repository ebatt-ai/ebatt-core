-- MT-P1A-S1 (EBATT-651): organisations, memberships, capability grants (ADR-044, ADR-045).
-- Additive only: three new tables, two nullable link columns, a backfill. No DROP and no
-- table rebuild (the 0043 lesson). No CHECK (house rule, 0081): organisations is an FK
-- target and widening a CHECK would need a rebuild. src/lib/orgs/types.ts owns every
-- vocabulary named in the comments below.
-- ADD COLUMN ... REFERENCES precedents (NULL default): 0012:5 and 0028:6.
-- WARNING: a future users-table rebuild (DROP TABLE users, the 0038a pattern) fires ON DELETE CASCADE and erases organisations(personal) and memberships. Any such rebuild must copy and restore both.

CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,                         -- ORG_KINDS: business | personal | operator
  name TEXT NOT NULL,
  country TEXT,                               -- as the source row states it; NULL until known
  business_number TEXT,                       -- NZBN / ABN; NULL until stated
  status TEXT NOT NULL DEFAULT 'active',      -- ORG_STATUSES: active | suspended
  personal_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE, -- kind 'personal' only
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',        -- MEMBERSHIP_ROLES: owner | admin | member | viewer
  project_access TEXT NOT NULL DEFAULT 'own', -- PROJECT_ACCESS_LEVELS: own | team | all
  can_see_cost INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,                       -- MEMBERSHIP_SOURCES: backfill | signup | vendor_join | operator
  created_by TEXT,                            -- users.id of the operator who made the change; NULL = system
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, org_id)
);
CREATE INDEX idx_memberships_org ON memberships(org_id);

CREATE TABLE capability_grants (
  org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,                   -- CAPABILITIES: C1 … C8 (ADR-045)
  status TEXT NOT NULL DEFAULT 'pending',     -- GRANT_STATUSES: pending | active | suspended
  granted_by TEXT,                            -- users.id, or 'migration:0086'
  evidence_doc_id TEXT,                       -- doc_register id; no FK until evidence lands (ADR-045 rule 4)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, capability)
);

ALTER TABLE tenants ADD COLUMN owner_org_id TEXT REFERENCES organisations(id);
ALTER TABLE manufacturers ADD COLUMN org_id TEXT REFERENCES organisations(id);

-- 1. The operator org (owns ebatt.ai); names as the tenant rows state them (0004). ethospower
--    keeps owner_org_id NULL: no org is invented for it. Every other site-owner organisation,
--    its grants and its staff rows are operator data (scripts/ops/tenants/, never a migration).
INSERT INTO organisations (id, slug, kind, name) VALUES
  ('org_ebatt', 'ebatt', 'operator', 'eBatt.ai');
UPDATE tenants SET owner_org_id = 'org_ebatt' WHERE id = 'ebatt';

-- 2. One personal org per user with an owner membership (OD-19, 02 I4). The name is a
--    constant, so no personal data is copied into another table.
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
SELECT 'org_u_' || id, 'u-' || id, 'personal', 'Personal workspace', id FROM users;
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
SELECT id, 'org_u_' || id, 'owner', 'all', 1, 'backfill' FROM users;

-- 3. Operator staff = exactly who holds platform rights today (EBATT-647 interim rule:
--    home tenant 'ebatt' AND role admin|super_admin).
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
SELECT id, 'org_ebatt', CASE role WHEN 'super_admin' THEN 'owner' ELSE 'admin' END, 'all', 1, 'backfill'
  FROM users WHERE tenant_id = 'ebatt' AND role IN ('admin', 'super_admin');

-- 4. One org per approved vendor (manufacturer_profiles.profile_status 'active'), linked
--    through manufacturers.org_id. Vendor users join on main-app sign-in (MT_P1A_S1B).
INSERT INTO organisations (id, slug, kind, name, country)
SELECT 'org_m_' || m.id, 'm-' || m.id, 'business', m.name, m.country
  FROM manufacturers m JOIN manufacturer_profiles p ON p.manufacturer_id = m.id
 WHERE p.profile_status = 'active';
UPDATE manufacturers SET org_id = 'org_m_' || id
 WHERE id IN (SELECT manufacturer_id FROM manufacturer_profiles WHERE profile_status = 'active');
