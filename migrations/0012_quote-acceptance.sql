-- EBATT-047: Quote Acceptance & Purchase Order Generation
-- Adds accepted_response_id and accepted_at columns to quote_requests
-- for efficient lookup of which response was accepted.

ALTER TABLE quote_requests ADD COLUMN accepted_response_id TEXT REFERENCES quote_responses(id);
ALTER TABLE quote_requests ADD COLUMN accepted_at INTEGER;
