-- Migration 0015: Project Document Uploads (EBATT-052 Sprint 1)
-- Stores metadata for user-uploaded project documents (PDF/DOCX/images)
-- with AI-extracted project parameters.

CREATE TABLE project_document_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workflow_id TEXT,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL
    CHECK(file_type IN ('pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp')),
  r2_key TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'extracting', 'review', 'confirmed', 'rejected', 'error')),
  project_type TEXT
    CHECK(project_type IS NULL OR project_type IN ('substation', 'data_center', 'telecom_ups', 'renewable', 'general')),
  extracted_params TEXT,
  extraction_confidence REAL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (workflow_id) REFERENCES project_workflows(id)
) STRICT;

CREATE INDEX idx_project_doc_uploads_user ON project_document_uploads(user_id);
CREATE INDEX idx_project_doc_uploads_status ON project_document_uploads(status);
CREATE INDEX idx_project_doc_uploads_workflow ON project_document_uploads(workflow_id);
