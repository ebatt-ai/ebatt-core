-- Migration 0021: RFIs / Technical Queries (EBATT-029B Sprint 2)

CREATE TABLE rfis (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  rfi_no TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK(status IN ('OPEN','ANSWERED','CLOSED','VOID')),
  raised_by_party_id TEXT NOT NULL,
  raised_at INTEGER NOT NULL DEFAULT (unixepoch()),
  due_at INTEGER,
  closed_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (thread_id) REFERENCES threads(id),
  UNIQUE(project_id, rfi_no)
) STRICT;

CREATE TABLE rfi_links (
  id TEXT PRIMARY KEY,
  rfi_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  link_type TEXT NOT NULL
    CHECK(link_type IN ('REFERENCE','AFFECTED','CLARIFIES')),
  FOREIGN KEY (rfi_id) REFERENCES rfis(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

CREATE TABLE rfi_responses (
  id TEXT PRIMARY KEY,
  rfi_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  responded_at INTEGER NOT NULL DEFAULT (unixepoch()),
  responded_by_party_id TEXT NOT NULL,
  response_status TEXT NOT NULL DEFAULT 'OFFICIAL'
    CHECK(response_status IN ('OFFICIAL','DRAFT','SUPERSEDED')),
  FOREIGN KEY (rfi_id) REFERENCES rfis(id),
  FOREIGN KEY (message_id) REFERENCES messages(id)
) STRICT;

CREATE INDEX idx_rfis_project ON rfis(project_id);
CREATE INDEX idx_rfi_links_rfi ON rfi_links(rfi_id);
CREATE INDEX idx_rfi_responses_rfi ON rfi_responses(rfi_id);
CREATE INDEX idx_rfi_responses_message ON rfi_responses(message_id);
