-- Migration 0022: Package Jobs (EBATT-029C Sprint 2)
-- Async job tracking for large package assembly operations.

CREATE TABLE package_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  package_type TEXT NOT NULL
    CHECK(package_type IN ('SINGLE_DOC','CATEGORY_BUNDLE','CUSTOM_SELECTION','FULL_PROJECT')),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(status IN ('PENDING','PROCESSING','COMPLETE','FAILED')),
  total_files INTEGER NOT NULL DEFAULT 0,
  processed_files INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  error_message TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) STRICT;

CREATE INDEX idx_package_jobs_project ON package_jobs(project_id);
CREATE INDEX idx_package_jobs_status ON package_jobs(status);
