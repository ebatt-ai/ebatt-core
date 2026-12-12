-- EBATT-040 Sprint 6: Add magic link token columns to manufacturer_users
-- Required for manufacturer auth magic link flow

ALTER TABLE manufacturer_users ADD COLUMN verification_token TEXT;
ALTER TABLE manufacturer_users ADD COLUMN verification_expires INTEGER;
