-- Migration 0034: Add sealed_externally column to doc_versions (EBATT-218 Sprint 1)
--
-- Replaces EBATT-217 Sprint 2's magic-token marker (change_reason='sealedExternally=true')
-- with a dedicated integer column. Backfills any existing magic-token rows.

ALTER TABLE doc_versions
  ADD COLUMN sealed_externally INTEGER NOT NULL DEFAULT 0
  CHECK (sealed_externally IN (0, 1));

-- Backfill: promote magic-token rows and clear the overloaded change_reason.
UPDATE doc_versions
   SET sealed_externally = 1,
       change_reason = NULL
 WHERE change_reason = 'sealedExternally=true';
