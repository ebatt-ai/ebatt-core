-- Migration 0101: interview capture, AI transcript and uploaded artefacts (EBATT-701, IC_S1 Sprint 2).
-- PRD docs/prds/EBATT-INTERVIEW-CAPTURE-PRD-2026-11-14.md §7.2, §7.8, §7.10. ADR: as migration 0100.
-- Additive only: two CREATE TABLE and their indexes. No DROP, no rebuild, no CHECK (0081:4): vocabularies
-- in src/lib/interviews/vocab.ts. User columns are plain TEXT with no FK (0099_offers.sql:38).
-- r2_key is always interview-artefacts/<respondentId>/<artefactId> in the PROJECT_DOCS bucket, never the
-- content-addressed objects/<sha256> key, so a withdrawal can delete it (PRD §7.10).

CREATE TABLE interview_messages (
  id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL REFERENCES interview_responses(id),
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,                                -- INTERVIEW_MESSAGE_ROLES
  content TEXT NOT NULL,                             -- stored word for word
  model_id TEXT,
  tool_calls_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_messages_response_seq ON interview_messages(response_id, seq);

CREATE TABLE interview_artefacts (
  id TEXT PRIMARY KEY,
  respondent_id TEXT NOT NULL REFERENCES interview_respondents(id),
  response_id TEXT REFERENCES interview_responses(id),
  question_id TEXT,
  r2_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  description TEXT,
  uploaded_by TEXT,                                  -- users.id; no FK
  status TEXT NOT NULL DEFAULT 'stored',             -- INTERVIEW_ARTEFACT_STATUSES
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_artefacts_r2_key ON interview_artefacts(r2_key);
CREATE INDEX idx_interview_artefacts_respondent ON interview_artefacts(respondent_id);
CREATE INDEX idx_interview_artefacts_response ON interview_artefacts(response_id);
