-- EBATT-324 diagnostic fixture: faithful minimal subset of the prod schema
-- around doc_register and its six committed FK children, seeded with the same
-- SHAPE as prod (parent rows + child rows that reference them). Used by
-- scripts/diag/d1-fk-rebuild-repro.sh to reproduce the D1 SQLITE_CONSTRAINT_
-- FOREIGNKEY (error 7500) that blocks migration 0068/0068a against populated
-- prod, WITHOUT touching any real database.
--
-- Column/FK definitions are copied from the real migrations:
--   doc_register                     migrations/0030_…:61-96
--   doc_versions                     migrations/0030_…:100-133
--   revision_events                  migrations/0030_…:137-168
--   expert_requests                  migrations/0038_…:75-94
--   project_document_uploads (SET NULL FK)  migrations/0051_…:15-17
--   design_package_items             migrations/0023_…:23-33
--   project_knowledge                migrations/0023_…:35-49

CREATE TABLE users (id TEXT PRIMARY KEY);
CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
CREATE TABLE tenants (id TEXT PRIMARY KEY);
CREATE TABLE threads (id TEXT PRIMARY KEY);
CREATE TABLE design_packages (id TEXT PRIMARY KEY);

CREATE TABLE project_document_uploads (
  id TEXT PRIMARY KEY,
  superseded_by_doc_register_id TEXT REFERENCES doc_register(id) ON DELETE SET NULL
);

CREATE TABLE doc_register (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'ebatt',
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK(doc_type IN (
    'IEEE485','H2VENT','HYBRID','FLOOR','SLD','CERT485','CERT50272',
    'INSTALL','MAINT','CONTAINER','LOGISTICS','PO','SDS','SHIP','HAZMAT'
  )),
  originator TEXT NOT NULL DEFAULT 'USER' CHECK(originator IN ('USER','SUPPLIER','STAFF','SYSTEM')),
  current_rev INTEGER NOT NULL DEFAULT 1,
  current_status TEXT NOT NULL DEFAULT 'S0' CHECK(current_status IN ('S0','S1','S2','S3','S4','S5')),
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(project_id, doc_number)
) STRICT;
CREATE INDEX idx_doc_register_tenant_project ON doc_register(tenant_id, project_id);

CREATE TABLE doc_versions (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'ebatt', doc_id TEXT NOT NULL,
  user_id TEXT NOT NULL, upload_id TEXT,
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id)
) STRICT;
CREATE TABLE revision_events (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, doc_id TEXT, version_id TEXT,
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;
CREATE TABLE expert_requests (
  id TEXT PRIMARY KEY, doc_register_id TEXT,
  FOREIGN KEY (doc_register_id) REFERENCES doc_register(id)
) STRICT;
CREATE TABLE design_package_items (
  id TEXT PRIMARY KEY, package_id TEXT NOT NULL, doc_id TEXT NOT NULL,
  FOREIGN KEY (package_id) REFERENCES design_packages(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id)
);
CREATE TABLE project_knowledge (
  id TEXT PRIMARY KEY, source_doc_id TEXT,
  FOREIGN KEY (source_doc_id) REFERENCES doc_register(id)
);

-- Seed parents + 3 doc_register rows + valid children (NO orphans — clean data).
INSERT INTO users VALUES ('u1');
INSERT INTO project_contexts VALUES ('p1');
INSERT INTO doc_register (id,project_id,doc_number,title,doc_type,user_id) VALUES
  ('d0','p1','DN0','t','IEEE485','u1'),
  ('d1','p1','DN1','t','H2VENT','u1'),
  ('d2','p1','DN2','t','FLOOR','u1');
INSERT INTO doc_versions (id,doc_id,user_id) VALUES ('v1','d0','u1'), ('v2','d1','u1');
INSERT INTO revision_events (id,project_id,doc_id) VALUES ('r1','p1','d0');
INSERT INTO expert_requests (id,doc_register_id) VALUES ('e1','d1');
INSERT INTO project_document_uploads (id,superseded_by_doc_register_id) VALUES ('pu1','d2');
