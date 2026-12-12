-- Migration 0019: Document Register & Lifecycle Management (EBATT-029A)
-- 3 tables: doc_register, doc_versions, revision_events
-- ISO 19650-aligned status lifecycle (S0 Draft → S5 Archived)

CREATE TABLE doc_register (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  doc_number TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK(doc_type IN ('CALCULATION','SPECIFICATION','RFQ','QUOTATION','EVALUATION','TEST_CERTIFICATE','COMPLIANCE','DRAWING','DATASHEET','INSTALLATION','MAINTENANCE','SHIPPING','OTHER')),
  originator TEXT NOT NULL DEFAULT 'USER' CHECK(originator IN ('USER','SUPPLIER','STAFF','SYSTEM')),
  current_rev INTEGER NOT NULL DEFAULT 1,
  current_status TEXT NOT NULL DEFAULT 'S0' CHECK(current_status IN ('S0','S1','S2','S3','S4','S5')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  UNIQUE(project_id, doc_number)
) STRICT;

CREATE TABLE doc_versions (
  id TEXT PRIMARY KEY,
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
  created_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  upload_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id),
  UNIQUE(doc_id, rev_number)
) STRICT;

CREATE TABLE revision_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  doc_id TEXT,
  version_id TEXT,
  event_type TEXT NOT NULL CHECK(event_type IN ('DOC_CREATED','VERSION_CREATED','STATUS_CHANGED','DOC_APPROVED','DOC_SUPERSEDED')),
  payload TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  prev_event_hash TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (doc_id) REFERENCES doc_register(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

CREATE INDEX idx_doc_register_project ON doc_register(project_id);
CREATE INDEX idx_doc_versions_doc ON doc_versions(doc_id);
CREATE INDEX idx_revision_events_project ON revision_events(project_id);
CREATE INDEX idx_revision_events_doc ON revision_events(doc_id);
