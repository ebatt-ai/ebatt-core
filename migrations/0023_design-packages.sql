-- Migration 0023: Design packages + project knowledge
-- EBATT-061 Sprint 1
-- Tables: design_packages, design_package_items, project_knowledge
-- Indexes: 4 regular + 2 UNIQUE

CREATE TABLE IF NOT EXISTS design_packages (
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

CREATE TABLE IF NOT EXISTS design_package_items (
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

CREATE TABLE IF NOT EXISTS project_knowledge (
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

CREATE INDEX idx_design_packages_project ON design_packages(project_id);
CREATE INDEX idx_design_packages_workflow ON design_packages(workflow_id);
CREATE INDEX idx_design_package_items_package ON design_package_items(package_id);
CREATE UNIQUE INDEX idx_design_package_items_idempotency ON design_package_items(idempotency_key);
CREATE INDEX idx_project_knowledge_project ON project_knowledge(project_id);
CREATE UNIQUE INDEX idx_project_knowledge_key ON project_knowledge(project_id, key, scope);
