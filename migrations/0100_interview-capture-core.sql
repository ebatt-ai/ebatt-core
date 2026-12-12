-- Migration 0100: interview capture, the core store (EBATT-701, programme interview-capture IC_S1 Sprint 1).
-- PRD docs/prds/EBATT-INTERVIEW-CAPTURE-PRD-2026-11-14.md §7.2. ADR: the interview-capture ADR, drafted at
-- docs/prds/EBATT-INTERVIEW-CAPTURE-ADR-DRAFT-2026-11-14.md and numbered by EBATT-701's Docs stage.
-- Additive only: nine CREATE TABLE and their indexes. No DROP, no table rebuild (0043 lesson), no CHECK
-- (0081:4 house rule): src/lib/interviews/vocab.ts owns every vocabulary named below.
-- A column naming a user is plain TEXT with no foreign key (0099_offers.sql:38; 0089:5 records what a
-- users FK costs). Foreign keys run only between interview_ tables, none with ON DELETE: withdrawal
-- (IC_S7) deletes children before parents.
-- interview_invitations has no token column: the respondent is the signed-in session user whose verified
-- email matches a sent invitation (PRD §7.5, owner decision S-8).

CREATE TABLE interview_cohorts (
  id TEXT PRIMARY KEY,                               -- 'icoh_' || uuid
  kind TEXT NOT NULL,                                -- INTERVIEW_COHORT_KINDS
  guide_id TEXT NOT NULL,                            -- INTERVIEW_GUIDE_IDS; NS for registration kinds
  name TEXT NOT NULL,
  ai_enabled INTEGER NOT NULL DEFAULT 0,             -- 0 | 1
  status TEXT NOT NULL DEFAULT 'open',               -- INTERVIEW_COHORT_STATUSES
  notes TEXT,
  created_by TEXT NOT NULL,                          -- users.id; no FK
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_interview_cohorts_guide ON interview_cohorts(guide_id);

-- Append-only: a revocation sets revoked_*; no row is deleted (IC_S2).
CREATE TABLE interview_gate_confirmations (
  id TEXT PRIMARY KEY,
  cohort_id TEXT NOT NULL REFERENCES interview_cohorts(id),
  checklist_version TEXT NOT NULL,
  consent_text_version TEXT NOT NULL,
  items_json TEXT NOT NULL,                          -- JSON array of ticked item ids
  confirmed_by TEXT NOT NULL,                        -- users.id; no FK
  confirmed_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  revoked_by TEXT,                                   -- users.id; no FK
  revoke_reason TEXT
);
CREATE INDEX idx_interview_gate_confirmations_cohort ON interview_gate_confirmations(cohort_id, revoked_at);

CREATE TABLE interview_invitations (
  id TEXT PRIMARY KEY,
  cohort_id TEXT NOT NULL REFERENCES interview_cohorts(id),
  email TEXT,                                        -- lower-cased at write; NULL only after erase-contact (IC_S7)
  person_name TEXT,
  organisation_name TEXT,
  channel_role TEXT NOT NULL,                        -- INTERVIEW_CHANNEL_ROLES
  status TEXT NOT NULL DEFAULT 'draft',              -- INTERVIEW_INVITATION_STATUSES
  gate_confirmation_id TEXT REFERENCES interview_gate_confirmations(id), -- set by the claim (IC_S3)
  send_attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  sent_at TEXT,
  sent_by TEXT,                                      -- users.id; no FK
  first_opened_at TEXT,
  created_by TEXT NOT NULL,                          -- users.id; no FK
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- One live invitation per address (PRD §7.2). A withdrawn row keeps its email as a do-not-recontact marker.
CREATE UNIQUE INDEX idx_interview_invitations_live ON interview_invitations(email) WHERE status <> 'revoked';
CREATE INDEX idx_interview_invitations_cohort ON interview_invitations(cohort_id);
-- A3 (EBATT-701 operator amendment): the partial unique index cannot serve an email+status lookup
-- (0089_org-invitations.sql:21-22 pairs its partial index with a plain one the same way).
CREATE INDEX idx_interview_invitations_email ON interview_invitations(email, status);

CREATE TABLE interview_respondents (
  id TEXT PRIMARY KEY,
  invitation_id TEXT REFERENCES interview_invitations(id), -- NULL for registration and operator entry
  cohort_id TEXT NOT NULL REFERENCES interview_cohorts(id),
  source TEXT NOT NULL,                              -- INTERVIEW_RESPONDENT_SOURCES
  user_id TEXT,                                      -- users.id; no FK
  manufacturer_user_id TEXT,                         -- vendor identity; no FK
  email TEXT,
  person_name TEXT,
  organisation_name TEXT,
  role_title TEXT,
  channel_role TEXT,                                 -- INTERVIEW_CHANNEL_ROLES
  country TEXT,
  sectors_json TEXT,                                 -- JSON array of INTERVIEW_SECTORS
  sector_other TEXT,
  status TEXT NOT NULL DEFAULT 'active',             -- INTERVIEW_RESPONDENT_STATUSES
  withdrawn_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_respondents_invitation ON interview_respondents(invitation_id) WHERE invitation_id IS NOT NULL;
CREATE INDEX idx_interview_respondents_user ON interview_respondents(user_id);
CREATE INDEX idx_interview_respondents_vendor ON interview_respondents(manufacturer_user_id);

-- Append-only: a new consent-text version sets superseded_at on the old row.
CREATE TABLE interview_consents (
  id TEXT PRIMARY KEY,
  respondent_id TEXT NOT NULL REFERENCES interview_respondents(id),
  consent_text_version TEXT NOT NULL,
  modes_json TEXT NOT NULL,                          -- JSON array of INTERVIEW_CONSENT_MODES
  method TEXT NOT NULL,                              -- INTERVIEW_CONSENT_METHODS
  recorded_by TEXT,                                  -- users.id for operator_attested; no FK
  accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
  superseded_at TEXT
);
CREATE INDEX idx_interview_consents_respondent ON interview_consents(respondent_id, accepted_at);

CREATE TABLE interview_responses (
  id TEXT PRIMARY KEY,
  respondent_id TEXT NOT NULL REFERENCES interview_respondents(id),
  kind TEXT NOT NULL DEFAULT 'interview',            -- INTERVIEW_RESPONSE_KINDS
  guide_id TEXT NOT NULL,                            -- INTERVIEW_GUIDE_IDS
  bank_version TEXT NOT NULL,                        -- '<guide>@<n>', pinned at start
  mode TEXT NOT NULL DEFAULT 'form',                 -- INTERVIEW_ANSWER_SOURCES
  status TEXT NOT NULL DEFAULT 'in_progress',        -- INTERVIEW_RESPONSE_STATUSES
  completion_basis TEXT,                             -- INTERVIEW_COMPLETION_BASES
  entered_by TEXT,                                   -- users.id for operator entry; no FK
  live_meta_json TEXT,                               -- InterviewLiveMeta (IC_S9)
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_responses_respondent_guide ON interview_responses(respondent_id, guide_id);
CREATE INDEX idx_interview_responses_guide ON interview_responses(guide_id, status);

CREATE TABLE interview_answers (
  id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL REFERENCES interview_responses(id),
  question_id TEXT NOT NULL,                         -- '<guide>.<nn>' | 'CC.01' | 'NS.<nn>'
  question_rev INTEGER NOT NULL,
  disposition TEXT NOT NULL,                         -- INTERVIEW_ANSWER_DISPOSITIONS
  answer_text TEXT,                                  -- the respondent's own words
  structured_json TEXT,
  source TEXT NOT NULL,                              -- INTERVIEW_ANSWER_SOURCES
  source_message_seqs_json TEXT,                     -- JSON array of interview_messages.seq (IC_S14)
  ai_summary TEXT,                                   -- never shown as the respondent's words
  ai_summary_model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_answers_response_question ON interview_answers(response_id, question_id);

-- Mirrors the record sheet of docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5.
CREATE TABLE interview_reviews (
  id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL REFERENCES interview_responses(id),
  call_held_at TEXT,
  call_held_by TEXT,                                 -- users.id; no FK
  call_medium TEXT,                                  -- INTERVIEW_CALL_MEDIA
  call_notes TEXT,
  closing_payment_form TEXT,                         -- INTERVIEW_PAYMENT_FORMS
  closing_no_number TEXT,
  surprised_text TEXT,
  model_change_occurred INTEGER,                     -- 0 | 1 | NULL
  model_change_note TEXT,
  recorded_by TEXT NOT NULL,                         -- users.id; no FK
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_reviews_response ON interview_reviews(response_id);

CREATE TABLE interview_verdicts (
  id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL REFERENCES interview_responses(id),
  hypothesis_id TEXT NOT NULL,                       -- an H-id from the guide's goal line
  verdict TEXT NOT NULL,                             -- INTERVIEW_VERDICT_VALUES
  evidence_text TEXT NOT NULL,
  evidence_answer_id TEXT,                           -- interview_answers.id; checked in code (IC_S8)
  evidence_artefact_id TEXT,                         -- interview_artefacts.id (migration 0101); checked in code
  recorded_by TEXT NOT NULL,                         -- users.id; no FK
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_interview_verdicts_response_hypothesis ON interview_verdicts(response_id, hypothesis_id);
