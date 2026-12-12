-- Migration 0058: doc_extractions table (EBATT-290, rebuild-with-reference of
-- EBATT-220 Sprint 5 migration 0036). Durable, queryable AI-extraction lifecycle
-- keyed on project_document_uploads(id) — RECONCILED from the branch's
-- doc_register/doc_versions keying, which does not apply to main's upload surface
-- (see EBATT-290 SPEC §2/§4). Additive: CREATE TABLE + indexes only, no DDL on
-- existing tables -> auto-applies via deployer Phase 2.7 (no HITL gate).
-- FK is documentation-only on D1 (PRAGMA foreign_keys OFF; cf. migration 0051).

CREATE TABLE doc_extractions (
  id                     TEXT PRIMARY KEY,
  upload_id              TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN ('pending','extracting','review','error')),
  project_type           TEXT,
  extracted_params       TEXT,
  extraction_confidence  REAL,
  routed_to              TEXT,
  error_message          TEXT,
  created_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  FOREIGN KEY (upload_id) REFERENCES project_document_uploads(id) ON DELETE CASCADE
);

CREATE INDEX idx_doc_extractions_upload ON doc_extractions(upload_id);
