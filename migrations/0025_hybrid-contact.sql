-- Migration 0025: Add contact capture columns to hybrid_simulations
-- EBATT-104 Sprint 1: Lead pipeline integration for hybrid calculator

ALTER TABLE hybrid_simulations ADD COLUMN contact_email TEXT;
ALTER TABLE hybrid_simulations ADD COLUMN contact_name TEXT;
ALTER TABLE hybrid_simulations ADD COLUMN contact_company TEXT;
ALTER TABLE hybrid_simulations ADD COLUMN contact_phone TEXT;
ALTER TABLE hybrid_simulations ADD COLUMN request_discussion INTEGER DEFAULT 0;
ALTER TABLE hybrid_simulations ADD COLUMN request_quote INTEGER DEFAULT 0;
ALTER TABLE hybrid_simulations ADD COLUMN lead_captured INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_hybrid_simulations_contact
  ON hybrid_simulations (contact_email)
  WHERE contact_email IS NOT NULL;
