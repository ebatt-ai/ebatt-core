-- migrations/0076_project-document-uploads-project-id.sql
-- EBATT-539 Sprint 2 (programme zero-reentry-2026-09, item P03; PRD decision D3).
-- The project an upload is filed to. Written only by fileUploadToProject
-- (src/lib/doc-register/file-upload.ts), in the batch that files the document,
-- so it is non-NULL exactly when the upload is filed. Additive and nullable,
-- no default, no backfill: legacy rows keep NULL (their only link is
-- workflow_id). REFERENCES … ON DELETE SET NULL mirrors 0051 on this table.
ALTER TABLE project_document_uploads
  ADD COLUMN project_id TEXT REFERENCES project_contexts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_pdu_project
  ON project_document_uploads(project_id)
  WHERE project_id IS NOT NULL;
