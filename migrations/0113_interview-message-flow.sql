-- Migration 0113: interview message flow columns (EBATT-853, programme ai-interviewer-redesign-s2,
-- item AIR_S3, SPEC §4.4/§6). PRD §7.3: the cursor is read on every turn, so it is a named column,
-- never a key inside tool_calls_json (that column is interviewer-row-only in practice and holds tool
-- state, not flow state). Additive only: two nullable columns on interview_messages, no rebuild, no
-- backfill, no index (the existing unique (response_id, seq) index serves the cursor read), no CHECK
-- (migrations/0081:4 house rule). A row written before 0113 reads question_id = NULL and kind = NULL.
ALTER TABLE interview_messages ADD COLUMN question_id TEXT;
ALTER TABLE interview_messages ADD COLUMN kind TEXT;
