-- MT-P1B-S2 (EBATT-673): org_id on project_contexts, doc_register, project_document_uploads
-- (ADR-049 rule 1; docs/multi-tenancy/02 I1; 03 §6 M4). Additive only: three nullable columns,
-- three indexes, a backfill, four triggers. No DROP, no rebuild (0043 lesson), no CHECK (0081).
-- Backfill to the owner's PERSONAL org (ADR-044 Risks; as 0087): every project with an owner who has
-- a personal org takes it — no site or organisation is excluded (EBATT-960). Every backfill UPDATE
-- skips rows whose new value would be NULL, so a re-run changes 0 rows.
-- ADD COLUMN ... REFERENCES precedents: 0086:46-47, 0087:15. doc_register and
-- project_document_uploads are STRICT; a nullable TEXT ... REFERENCES column is legal on STRICT tables.
-- WARNING (as 0086): a users-table rebuild cascades organisations(personal); these columns would
-- then reference deleted orgs. Any such rebuild must copy and restore organisations first.

ALTER TABLE project_contexts ADD COLUMN org_id TEXT REFERENCES organisations(id);
ALTER TABLE doc_register ADD COLUMN org_id TEXT REFERENCES organisations(id);
ALTER TABLE project_document_uploads ADD COLUMN org_id TEXT REFERENCES organisations(id);
CREATE INDEX idx_project_contexts_org ON project_contexts(org_id, updated_at DESC);
CREATE INDEX idx_doc_register_org ON doc_register(org_id);
CREATE INDEX idx_pdu_org ON project_document_uploads(org_id);

-- 1. Projects → owner's personal org, including a project created on a branded tenant's site.
--    The EXISTS clause is the "new value IS NOT NULL" test for this UPDATE, written without
--    repeating the scalar subquery; equivalent because personal_user_id is UNIQUE (0086:17).
UPDATE project_contexts
   SET org_id = (SELECT o.id FROM organisations o WHERE o.personal_user_id = project_contexts.user_id)
 WHERE org_id IS NULL
   AND EXISTS (SELECT 1 FROM organisations o WHERE o.personal_user_id = project_contexts.user_id);

-- 2. Documents follow their project (a project with a NULL org leaves the document NULL); a document
--    whose project_id names no project_contexts row takes the owner's personal org.
UPDATE doc_register SET org_id = CASE
    WHEN EXISTS (SELECT 1 FROM project_contexts pc WHERE pc.id = doc_register.project_id)
      THEN (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = doc_register.project_id)
    ELSE (SELECT o.id FROM organisations o WHERE o.personal_user_id = doc_register.user_id) END
 WHERE org_id IS NULL
   AND (CASE
    WHEN EXISTS (SELECT 1 FROM project_contexts pc WHERE pc.id = doc_register.project_id)
      THEN (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = doc_register.project_id)
    ELSE (SELECT o.id FROM organisations o WHERE o.personal_user_id = doc_register.user_id) END) IS NOT NULL;

-- 3. Uploads → the filed project's org, else the uploader's personal org.
UPDATE project_document_uploads SET org_id = COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = project_document_uploads.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = project_document_uploads.user_id))
 WHERE org_id IS NULL
   AND COALESCE(
    (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = project_document_uploads.project_id),
    (SELECT o.id FROM organisations o WHERE o.personal_user_id = project_document_uploads.user_id)) IS NOT NULL;

-- 4. Writers that do not name org_id get the same rule: seeds, document filing, uploads, and every
--    createProjectContext call that has no org scope (ensureDefaultProject, ensure-default.ts:67,
--    and all string callers until Sprint 2/3 pass a scope).
CREATE TRIGGER project_contexts_default_org AFTER INSERT ON project_contexts
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE project_contexts
     SET org_id = (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id)
   WHERE id = NEW.id;
END;

CREATE TRIGGER doc_register_default_org AFTER INSERT ON doc_register
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE doc_register SET org_id = CASE
      WHEN EXISTS (SELECT 1 FROM project_contexts pc WHERE pc.id = NEW.project_id)
        THEN (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id)
      ELSE (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id) END
   WHERE id = NEW.id;
END;

CREATE TRIGGER pdu_default_org AFTER INSERT ON project_document_uploads
WHEN NEW.org_id IS NULL
BEGIN
  UPDATE project_document_uploads SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;

-- An upload is filed after it is created (file-upload.ts sets project_id; 0076 header): it then
-- belongs to the project's org, or the uploader's personal org when that project's org is NULL (A6).
CREATE TRIGGER pdu_filed_org AFTER UPDATE OF project_id ON project_document_uploads
WHEN NEW.project_id IS NOT NULL
BEGIN
  UPDATE project_document_uploads SET org_id = COALESCE(
      (SELECT pc.org_id FROM project_contexts pc WHERE pc.id = NEW.project_id),
      (SELECT o.id FROM organisations o WHERE o.personal_user_id = NEW.user_id))
   WHERE id = NEW.id;
END;
