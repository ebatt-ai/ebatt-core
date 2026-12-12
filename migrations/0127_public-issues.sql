-- migrations/0127_public-issues.sql
-- EBATT-921 (programme features-page-2026-12, item F04): the public issue log's storage.
-- Additive only: three new tables and one index, no CHECK (the 0081 house rule), no DROP, no
-- rebuild, no backfill and no seed rows. Sources and terms are operator data.
-- Guard 2 (OD-54): public_issues never holds unredacted text. No column records a reporter's
-- email, user id, page address or issue URL. Vocabularies: src/lib/public-issues/types.ts.

CREATE TABLE public_issue_sources (
  source TEXT PRIMARY KEY,              -- row key; public_issues.source references it
  owner TEXT NOT NULL,                  -- GitHub owner, e.g. ebatt-ai
  repo TEXT NOT NULL,                   -- GitHub repository name
  prefix TEXT NOT NULL,                 -- ref prefix: E-123, F-123
  notice_live_at TEXT,                  -- guard 3: in-app rows opened before this keep detail NULL
  backlog_released INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  UNIQUE (owner, repo)                  -- F05/F08 find one source by owner + repo
) STRICT;

CREATE TABLE public_issues (
  ref TEXT PRIMARY KEY,                  -- <prefix>-<issue_number>, e.g. E-123
  source TEXT NOT NULL REFERENCES public_issue_sources(source),
  issue_number INTEGER NOT NULL,
  kind TEXT NOT NULL,                    -- PUBLIC_ISSUE_KINDS
  origin TEXT NOT NULL,                  -- PUBLIC_ISSUE_ORIGINS
  area TEXT,                             -- category:* label without the prefix; NULL when absent
  title_public TEXT NOT NULL,            -- redacted; never the GitHub title
  detail_public TEXT,                    -- redacted, <= PUBLIC_ISSUE_DETAIL_MAX; NULL pre-notice
  detail_shown INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,                   -- PUBLIC_ISSUE_STATES
  visibility TEXT NOT NULL,              -- PUBLIC_ISSUE_VISIBILITIES
  operator_override TEXT,               -- PUBLIC_ISSUE_OVERRIDES; survives every sync
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  synced_at TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  UNIQUE (source, issue_number)
) STRICT;
CREATE INDEX idx_public_issues_visibility ON public_issues(visibility, opened_at DESC);

CREATE TABLE redaction_terms (
  term TEXT PRIMARY KEY,
  kind TEXT NOT NULL                    -- REDACTION_TERM_KINDS: name | abuse
) STRICT;
