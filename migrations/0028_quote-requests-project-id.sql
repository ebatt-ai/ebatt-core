-- 0028_quote-requests-project-id.sql
-- EBATT-213 Sprint 1: Attach quote_requests to projects (nullable, non-destructive).
-- Mirrors migration 0012 precedent (ALTER TABLE quote_requests ADD COLUMN ... REFERENCES).

ALTER TABLE quote_requests
  ADD COLUMN project_id TEXT REFERENCES project_contexts(id);

-- Partial index: only non-null project_ids participate.
-- Supports getQuotesByProject(project_id, user_id) query ordered by created_at DESC.
CREATE INDEX IF NOT EXISTS idx_quote_requests_project
  ON quote_requests(project_id, created_at DESC)
  WHERE project_id IS NOT NULL;
