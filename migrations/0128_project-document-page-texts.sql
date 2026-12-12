-- migrations/0128_project-document-page-texts.sql
-- EBATT-925 (programme assistant-wave1-2026-12, item W1_4): per-page text captured at upload.
-- Additive only: one new table and one index. No CHECK (0081 house rule), no DROP, no rebuild,
-- no backfill and no seed row. tenant_id + org_id are stored per ADR-049 rule 1; org_id is copied
-- from the upload row's trigger-maintained value, never inferred here.
-- FK is documentation-only on D1 (PRAGMA foreign_keys OFF; cf. 0051, 0058).

CREATE TABLE project_document_page_texts (
  upload_id      TEXT NOT NULL,
  page           INTEGER NOT NULL,
  tenant_id      TEXT NOT NULL,
  org_id         TEXT REFERENCES organisations(id),
  text           TEXT NOT NULL,
  has_text_layer INTEGER NOT NULL,
  char_count     INTEGER NOT NULL,
  created_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (upload_id, page)
) STRICT;

CREATE INDEX idx_pdpt_upload ON project_document_page_texts(upload_id);
