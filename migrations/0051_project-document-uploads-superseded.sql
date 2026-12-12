-- Migration 0051: Add superseded_by_doc_register_id column to project_document_uploads (EBATT-219 Sprint 3, PRD §13.1 Spec 6 + §12.1 R1)
--
-- Tracks legacy EBATT-052 rows that have been migrated into the canonical
-- EBATT-029A doc_register/doc_versions lifecycle. Migrated rows remain
-- readable from the legacy table (read consumers in src/lib/ai/project-context.ts
-- and src/lib/ai/tools/user-battery-tools.ts tolerate both states).
-- A future spec may DROP this table once usage telemetry confirms zero reads.
--
-- Non-destructive: ADD COLUMN with no NOT NULL is metadata-only on SQLite/D1 (O(1)).
-- The REFERENCES clause is documentation-only (D1 executes with PRAGMA foreign_keys
-- OFF by default). Forward-only; rollback = re-deploy pre-219 worker (the new column
-- is tolerated by old SELECT * reads, mapped through mapRow in queries.ts which only
-- reads named fields).

ALTER TABLE project_document_uploads
  ADD COLUMN superseded_by_doc_register_id TEXT
  REFERENCES doc_register(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_pdu_superseded
  ON project_document_uploads(superseded_by_doc_register_id)
  WHERE superseded_by_doc_register_id IS NOT NULL;
