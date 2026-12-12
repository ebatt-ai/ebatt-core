-- Migration 0110: the five comms child tables get their eight declared foreign keys
-- (EBATT-795, programme owner-rulings-2026-11 item F1, owner ruling OD-4, issue #2456 partial).
--
-- Tables rebuilt in place: rfi_links (rfi_id -> rfis, version_id -> doc_versions),
-- rfi_responses (rfi_id -> rfis, message_id -> messages), transmittal_items (transmittal_id ->
-- transmittals, version_id -> doc_versions), transmittal_recipients (transmittal_id -> transmittals)
-- and transmittal_acks (recipient_id -> transmittal_recipients) — eight keys in total.
--
-- WHY. 0020_communications.sql and 0021_rfis.sql create all five child tables WITH these
-- FOREIGN KEY clauses, but production's stored schema carries none of them: the tables were
-- created before D1 enforced the declared keys and the drift was never repaired. SQLite cannot
-- ALTER a FK, so each table is rebuilt in place with its keys, its verbatim columns, CHECKs,
-- defaults, STRICT flag and its indexes. All five tables are empty (the operator's read, below),
-- which is the only safe window for a rebuild.
--
-- PRECONDITION: ZERO ROWS. The five tables must hold 0 rows in total. The operator read them on
-- 2026-11-24T00:10Z and found 0 rows in each; that is the operator's read, not one the pipeline
-- made (the pipeline cannot read production). The operator recounts, read-only, immediately before
-- the apply, and the zero-row guard below enforces the same condition at apply time. Existing rows
-- could carry parent ids the new keys reject, which is why a populated apply must roll back.
--
-- HOW IT IS APPLIED. `npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc`, never
-- `wrangler d1 execute --file`. wrangler 4.159.0 sends the file as one transaction, so a populated
-- table makes the zero-row guard fail and the whole file rolls back. If the file is ever split into
-- separate statements, as 0033a records, the guard still stops it before any _new table exists.
--
-- STATEMENT ORDER. create <t>_new, then DROP <t>, then RENAME <t>_new TO <t>, then recreate the
-- table's indexes. Do not change it: D1 rewrites child foreign keys on rename, so renaming the old
-- table away first would point children at the backup (the rule 0106:22-24 states). Rebuild parents
-- before children: rfi_links, rfi_responses, transmittal_items, transmittal_recipients, then
-- transmittal_acks, because transmittal_acks.recipient_id references transmittal_recipients. With
-- zero rows the DROP...RENAME window has nothing to check; by the time transmittal_acks is rebuilt
-- its parent already owns the name.
--
-- ROLLBACK (mid-file failure), for each <t> in rfi_links, rfi_responses, transmittal_items,
-- transmittal_recipients, transmittal_acks: if <t> is missing and <t>_new exists, ALTER TABLE
-- <t>_new RENAME TO <t>. Otherwise DROP TABLE IF EXISTS <t>_new. In either case also
-- DROP TABLE IF EXISTS _ebatt795_zero_rows, which a split-statement failure at the guard leaves
-- behind.
-- REVERSE (zero rows only): rebuild the five tables with the same column shapes and no REFERENCES
-- clauses, recreating the six indexes (idx_rfi_links_rfi, idx_rfi_responses_rfi,
-- idx_rfi_responses_message, idx_transmittal_items_transmittal,
-- idx_transmittal_recipients_transmittal, idx_transmittal_acks_recipient).
--
-- This file never uses PRAGMA foreign_keys = OFF. D1's remote API ignores it
-- (migrations/0043_battery-tenant-scoping.sql:5-19), so a rebuild that depends on switching
-- enforcement off hard-fails on remote D1. PRAGMA defer_foreign_keys, unlike foreign_keys, is
-- meaningful inside the one transaction wrangler sends.

CREATE TABLE _ebatt795_zero_rows (n INTEGER NOT NULL CHECK (n = 0));
INSERT INTO _ebatt795_zero_rows (n) SELECT
    (SELECT COUNT(*) FROM rfi_links)
  + (SELECT COUNT(*) FROM rfi_responses)
  + (SELECT COUNT(*) FROM transmittal_items)
  + (SELECT COUNT(*) FROM transmittal_recipients)
  + (SELECT COUNT(*) FROM transmittal_acks);
DROP TABLE _ebatt795_zero_rows;

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE rfi_links_new (
  id TEXT PRIMARY KEY,
  rfi_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  link_type TEXT NOT NULL
    CHECK(link_type IN ('REFERENCE','AFFECTED','CLARIFIES')),
  FOREIGN KEY (rfi_id) REFERENCES rfis(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

INSERT INTO rfi_links_new (id, rfi_id, version_id, link_type)
SELECT id, rfi_id, version_id, link_type FROM rfi_links;

DROP TABLE rfi_links;
ALTER TABLE rfi_links_new RENAME TO rfi_links;
CREATE INDEX idx_rfi_links_rfi ON rfi_links(rfi_id);

CREATE TABLE rfi_responses_new (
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

INSERT INTO rfi_responses_new
  (id, rfi_id, message_id, responded_at, responded_by_party_id, response_status)
SELECT id, rfi_id, message_id, responded_at, responded_by_party_id, response_status FROM rfi_responses;

DROP TABLE rfi_responses;
ALTER TABLE rfi_responses_new RENAME TO rfi_responses;
CREATE INDEX idx_rfi_responses_rfi ON rfi_responses(rfi_id);
CREATE INDEX idx_rfi_responses_message ON rfi_responses(message_id);

CREATE TABLE transmittal_items_new (
  id TEXT PRIMARY KEY,
  transmittal_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  required_action TEXT NOT NULL
    CHECK(required_action IN ('REVIEW','APPROVE','INFORMATION','QUOTATION')),
  FOREIGN KEY (transmittal_id) REFERENCES transmittals(id),
  FOREIGN KEY (version_id) REFERENCES doc_versions(id)
) STRICT;

INSERT INTO transmittal_items_new (id, transmittal_id, version_id, required_action)
SELECT id, transmittal_id, version_id, required_action FROM transmittal_items;

DROP TABLE transmittal_items;
ALTER TABLE transmittal_items_new RENAME TO transmittal_items;
CREATE INDEX idx_transmittal_items_transmittal ON transmittal_items(transmittal_id);

CREATE TABLE transmittal_recipients_new (
  id TEXT PRIMARY KEY,
  transmittal_id TEXT NOT NULL,
  party_id TEXT NOT NULL,
  delivery_method TEXT NOT NULL
    CHECK(delivery_method IN ('PORTAL','EMAIL')),
  delivered_at INTEGER,
  email_provider_message_id TEXT,
  FOREIGN KEY (transmittal_id) REFERENCES transmittals(id)
) STRICT;

INSERT INTO transmittal_recipients_new
  (id, transmittal_id, party_id, delivery_method, delivered_at, email_provider_message_id)
SELECT id, transmittal_id, party_id, delivery_method, delivered_at, email_provider_message_id
  FROM transmittal_recipients;

DROP TABLE transmittal_recipients;
ALTER TABLE transmittal_recipients_new RENAME TO transmittal_recipients;
CREATE INDEX idx_transmittal_recipients_transmittal ON transmittal_recipients(transmittal_id);

CREATE TABLE transmittal_acks_new (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  ack_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(ack_status IN ('PENDING','ACKED','REJECTED','NO_RESPONSE')),
  acked_at INTEGER,
  acked_by TEXT,
  ack_notes TEXT,
  FOREIGN KEY (recipient_id) REFERENCES transmittal_recipients(id)
) STRICT;

INSERT INTO transmittal_acks_new (id, recipient_id, ack_status, acked_at, acked_by, ack_notes)
SELECT id, recipient_id, ack_status, acked_at, acked_by, ack_notes FROM transmittal_acks;

DROP TABLE transmittal_acks;
ALTER TABLE transmittal_acks_new RENAME TO transmittal_acks;
CREATE INDEX idx_transmittal_acks_recipient ON transmittal_acks(recipient_id);
