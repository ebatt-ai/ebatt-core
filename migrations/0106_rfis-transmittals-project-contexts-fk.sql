-- Migration 0106: rfis.project_id and transmittals.project_id -> project_contexts(id)
-- (EBATT-781, programme walkthrough-fixes-2026-11 P07, PRD Q7 / OD-3, rev-1 Decision point 1 (a)).
--
-- WHY. Both FKs point at project_workflows (0021:15, 0020:52), a vestigial table (0055:21), so the
-- owner of every project made through "New project" (a project_contexts row) is refused. SQLite
-- cannot ALTER a FK, so both tables are rebuilt with the FK repointed. Everything else is carried
-- verbatim: columns (incl. 0057 superseded_at), defaults, CHECKs, UNIQUEs, the thread_id and
-- cover_message_id FKs, STRICT, and every index (0021:42, 0020:92, 0057:14-16).
--
-- PRECONDITION: ZERO ROWS. Valid only when rfis, rfi_links, rfi_responses, transmittals,
-- transmittal_items, transmittal_recipients and transmittal_acks are all empty. Production read
-- 2026-11-23: all seven comms tables held 0 rows, and project_workflows held 0 rows. The count is
-- taken again, read-only, at the migration gate, before apply. Existing rows would hold
-- project_workflows ids that the new FK rejects. The zero-row guard below enforces this.
--
-- HOW IT IS APPLIED. `npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc`, never
-- `wrangler d1 execute --file`. wrangler 4.159.0 sends the file as one transaction: a populated
-- table makes the zero-row guard fail, so the whole file rolls back. If the file is ever split
-- into separate statements, as 0033a records, the guard still stops it before any _new table
-- exists. The PRAGMA is kept (as in 0037/0055) for a session that runs the file as one transaction.
--
-- STATEMENT ORDER. create <t>_new, then DROP <t>, then RENAME <t>_new TO <t>. Do not change it:
-- D1 rewrites child foreign keys on rename, so renaming the old table away first would point the
-- children (rfi_links, rfi_responses, transmittal_items, transmittal_recipients) at the backup.
--
-- ROLLBACK (mid-file failure), for each <t> in rfis, transmittals: if <t> is missing and <t>_new
-- exists, ALTER TABLE <t>_new RENAME TO <t>. Otherwise DROP TABLE IF EXISTS <t>_new. In either case
-- also DROP TABLE IF EXISTS _ebatt781_zero_rows, which a split-statement failure at the guard
-- leaves behind.
-- REVERSE (zero rows only): rebuild both with `REFERENCES project_workflows(id)`.

CREATE TABLE _ebatt781_zero_rows (n INTEGER NOT NULL CHECK (n = 0));
INSERT INTO _ebatt781_zero_rows (n) SELECT
    (SELECT COUNT(*) FROM rfis)
  + (SELECT COUNT(*) FROM rfi_links)
  + (SELECT COUNT(*) FROM rfi_responses)
  + (SELECT COUNT(*) FROM transmittals)
  + (SELECT COUNT(*) FROM transmittal_items)
  + (SELECT COUNT(*) FROM transmittal_recipients)
  + (SELECT COUNT(*) FROM transmittal_acks);
DROP TABLE _ebatt781_zero_rows;

PRAGMA defer_foreign_keys = TRUE;

CREATE TABLE rfis_new (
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
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (thread_id) REFERENCES threads(id),
  UNIQUE(project_id, rfi_no)
) STRICT;

INSERT INTO rfis_new
  (id, project_id, rfi_no, thread_id, title, status, raised_by_party_id, raised_at, due_at, closed_at)
SELECT
   id, project_id, rfi_no, thread_id, title, status, raised_by_party_id, raised_at, due_at, closed_at
  FROM rfis;

DROP TABLE rfis;
ALTER TABLE rfis_new RENAME TO rfis;

CREATE INDEX idx_rfis_project ON rfis(project_id);

CREATE TABLE transmittals_new (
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
  superseded_at INTEGER NULL,
  FOREIGN KEY (project_id) REFERENCES project_contexts(id),
  FOREIGN KEY (cover_message_id) REFERENCES messages(id),
  UNIQUE(project_id, transmittal_no)
) STRICT;

INSERT INTO transmittals_new
  (id, project_id, transmittal_no, subject, purpose_code, issued_at, issued_by,
   cover_message_id, due_ack_at, superseded_at)
SELECT
   id, project_id, transmittal_no, subject, purpose_code, issued_at, issued_by,
   cover_message_id, due_ack_at, superseded_at
  FROM transmittals;

DROP TABLE transmittals;
ALTER TABLE transmittals_new RENAME TO transmittals;

CREATE INDEX idx_transmittals_project ON transmittals(project_id);
CREATE INDEX idx_transmittals_pending_response
  ON transmittals(issued_at)
  WHERE superseded_at IS NULL;
