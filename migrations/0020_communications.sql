-- Migration 0020: Communications & Transmittals (EBATT-029B Sprint 1)

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  thread_type TEXT NOT NULL
    CHECK(thread_type IN ('GENERAL','RFI','TQ','TRANSMITTAL_DISCUSSION')),
  subject TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id)
) STRICT;

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  direction TEXT NOT NULL
    CHECK(direction IN ('INBOUND','OUTBOUND','INTERNAL')),
  channel TEXT NOT NULL
    CHECK(channel IN ('PORTAL','EMAIL','SYSTEM')),
  from_party_id TEXT NOT NULL,
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_by TEXT NOT NULL,
  in_reply_to_message_id TEXT,
  FOREIGN KEY (thread_id) REFERENCES threads(id),
  FOREIGN KEY (project_id) REFERENCES project_workflows(id)
) STRICT;

CREATE TABLE message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  attachment_role TEXT NOT NULL
    CHECK(attachment_role IN ('ATTACHMENT','REFERENCE','SUPERSEDED_BY')),
  FOREIGN KEY (message_id) REFERENCES messages(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

CREATE TABLE transmittals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  transmittal_no TEXT NOT NULL,
  subject TEXT NOT NULL,
  purpose_code TEXT NOT NULL
    CHECK(purpose_code IN ('IFI','IFR','IFA','IFC','AS_BUILT')),
  issued_at INTEGER NOT NULL DEFAULT (unixepoch()),
  issued_by TEXT NOT NULL,
  cover_message_id TEXT,
  due_ack_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES project_workflows(id),
  FOREIGN KEY (cover_message_id) REFERENCES messages(id),
  UNIQUE(project_id, transmittal_no)
) STRICT;

CREATE TABLE transmittal_items (
  id TEXT PRIMARY KEY,
  transmittal_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  required_action TEXT NOT NULL
    CHECK(required_action IN ('REVIEW','APPROVE','INFORMATION','QUOTATION')),
  FOREIGN KEY (transmittal_id) REFERENCES transmittals(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

CREATE TABLE transmittal_recipients (
  id TEXT PRIMARY KEY,
  transmittal_id TEXT NOT NULL,
  party_id TEXT NOT NULL,
  delivery_method TEXT NOT NULL
    CHECK(delivery_method IN ('PORTAL','EMAIL')),
  delivered_at INTEGER,
  FOREIGN KEY (transmittal_id) REFERENCES transmittals(id)
) STRICT;

CREATE TABLE transmittal_acks (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  ack_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(ack_status IN ('PENDING','ACKED','REJECTED','NO_RESPONSE')),
  acked_at INTEGER,
  acked_by TEXT,
  ack_notes TEXT,
  FOREIGN KEY (recipient_id) REFERENCES transmittal_recipients(id)
) STRICT;

CREATE INDEX idx_threads_project ON threads(project_id);
CREATE INDEX idx_messages_thread ON messages(thread_id);
CREATE INDEX idx_messages_project ON messages(project_id);
CREATE INDEX idx_msg_attachments_message ON message_attachments(message_id);
CREATE INDEX idx_transmittals_project ON transmittals(project_id);
CREATE INDEX idx_transmittal_items_transmittal ON transmittal_items(transmittal_id);
CREATE INDEX idx_transmittal_recipients_transmittal ON transmittal_recipients(transmittal_id);
CREATE INDEX idx_transmittal_acks_recipient ON transmittal_acks(recipient_id);
