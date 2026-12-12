-- Migration 0071: rfq_schedule_documents — links technical-schedule documents
-- (doc_register rows, doc_type='TECH_SCHEDULE') to an RFQ and, for completed
-- returns, to the responding vendor. Applies AFTER 0070 (EBATT-330 DCSC column).
-- NOTE: EBATT-333 was authored assuming migration head 0069 and named this 0070,
-- but 0070_project-context-dc-system-result.sql (EBATT-330) landed first; this
-- table is renumbered to 0071. Body is otherwise verbatim from EBATT-333 §6.
-- direction='blank'     : buyer-attached template (manufacturer_id NULL, all vendors)
-- direction='completed' : vendor-returned file  (manufacturer_id = responding vendor)
CREATE TABLE rfq_schedule_documents (
  id TEXT PRIMARY KEY,
  quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
  manufacturer_id INTEGER REFERENCES manufacturers(id),
  doc_id TEXT NOT NULL REFERENCES doc_register(id),
  direction TEXT NOT NULL CHECK (direction IN ('blank', 'completed')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX idx_rfq_sched_rfq ON rfq_schedule_documents(quote_request_id);
CREATE INDEX idx_rfq_sched_vendor ON rfq_schedule_documents(quote_request_id, manufacturer_id);
