// EBATT-900 AD_S3 (Sprint 1) — step 1 of the execute batch. Each spec queues the R2 keys
// and prefixes of rows the same batch deletes; the INSERTs run before every delete, so a
// key is never lost. INSERT OR IGNORE dedupes shared content keys.
// EBATT-908 AD_S1 (Sprint 1) — each spec is now one SELECT, and both the execute INSERT and
// the preview's read-only SELECT are built from it (spec §4.2), so the two cannot drift.
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { DeletionScope } from "./types";

/**
 * One lane: the SELECT that reaches the rows, and the pending-id prefix.
 * The shipped WHERE clauses and expressions are unchanged; only the projection was
 * reordered and `source_id` added.
 */
export interface R2CollectSpec {
  label: string;
  /** Outer id prefix: the insert builds `?6 || idPrefix || lane.source_id`. */
  idPrefix: string;
  /** SELECT source_id, bucket, r2_key, kind for the rows this lane queues. Binds ?1..?5. */
  select: string;
}

export const R2_COLLECT_SPECS: readonly R2CollectSpec[] = [
  {
    label: "doc_versions",
    idPrefix: ":dv:",
    select: `SELECT dv.id AS source_id, 'PROJECT_DOCS' AS bucket, dv.r2_key AS r2_key,
           CASE WHEN dv.r2_key GLOB 'objects/*' THEN 'content' ELSE 'key' END AS kind
      FROM doc_versions dv
     WHERE dv.doc_id IN (SELECT dr.id FROM doc_register dr
                          WHERE dr.project_id IN (SELECT value FROM json_each(?3))
                            AND (dr.org_id = ?2 OR dr.org_id IS NULL))
       AND ((length(dv.r2_key) = 72 AND dv.r2_key GLOB 'objects/*'
             AND substr(dv.r2_key, 9) NOT GLOB '*[^0-9a-f]*')
            OR substr(dv.r2_key, 1, length('project-docs/' || ?1 || '/')) = 'project-docs/' || ?1 || '/')`,
  },
  {
    label: "doc_register_staging",
    idPrefix: ":stg:",
    select: `SELECT dr.id AS source_id, 'PROJECT_DOCS' AS bucket,
           'staging/' || dr.id || '/' AS r2_key, 'prefix' AS kind
      FROM doc_register dr
     WHERE dr.project_id IN (SELECT value FROM json_each(?3))
       AND (dr.org_id = ?2 OR dr.org_id IS NULL)`,
  },
  {
    label: "project_document_uploads",
    idPrefix: ":pdu:",
    select: `SELECT pdu.id AS source_id, 'PROJECT_DOCS' AS bucket, pdu.r2_key AS r2_key, 'key' AS kind
      FROM project_document_uploads pdu
     WHERE pdu.user_id = ?1
       AND (COALESCE(pdu.project_id IN (SELECT value FROM json_each(?3)), 0)
            OR (pdu.project_id IS NULL AND (pdu.org_id = ?2 OR pdu.org_id IS NULL)))
       AND NOT EXISTS (SELECT 1 FROM doc_versions dv2
                        WHERE dv2.r2_key = pdu.r2_key
                          AND dv2.doc_id NOT IN (SELECT dr2.id FROM doc_register dr2
                               WHERE dr2.project_id IN (SELECT value FROM json_each(?3))
                                 AND (dr2.org_id = ?2 OR dr2.org_id IS NULL)))`,
  },
  {
    label: "sealed_packages",
    idPrefix: ":spk:",
    select: `SELECT pc.id AS source_id, 'PROJECT_DOCS' AS bucket,
           'packages/' || pc.id || '/' AS r2_key, 'prefix' AS kind
      FROM project_contexts pc
     WHERE pc.id IN (SELECT value FROM json_each(?3))
       AND (pc.org_id = ?2 OR pc.org_id IS NULL)`,
  },
  {
    label: "sealed_drawing_inputs",
    idPrefix: ":sdr:",
    select: `SELECT pc.id AS source_id, 'PROJECT_DOCS' AS bucket,
           'drawing-inputs/' || pc.id || '/' AS r2_key, 'prefix' AS kind
      FROM project_contexts pc
     WHERE pc.id IN (SELECT value FROM json_each(?3))
       AND (pc.org_id = ?2 OR pc.org_id IS NULL)`,
  },
  {
    label: "legacy_packages",
    idPrefix: ":wpk:",
    select: `SELECT pw.id AS source_id, 'PROJECT_DOCS' AS bucket,
           'packages/' || pw.id || '/' AS r2_key, 'prefix' AS kind
      FROM project_workflows pw
     WHERE pw.id IN (SELECT value FROM json_each(?4))`,
  },
  {
    label: "legacy_workflow_outputs",
    idPrefix: ":wfo:",
    select: `SELECT pw.id AS source_id, 'WORKFLOW_OUTPUTS' AS bucket,
           'workflow-outputs/' || pw.id || '/' AS r2_key, 'prefix' AS kind
      FROM project_workflows pw
     WHERE pw.id IN (SELECT value FROM json_each(?4))`,
  },
  {
    label: "package_jobs",
    idPrefix: ":pjob:",
    select: `SELECT pj.id AS source_id, 'PROJECT_DOCS' AS bucket, pj.r2_key AS r2_key, 'key' AS kind
      FROM package_jobs pj
     WHERE pj.project_id IN (SELECT value FROM json_each(?4))
       AND pj.r2_key IS NOT NULL`,
  },
  {
    label: "interview_artefacts",
    idPrefix: ":ia:",
    select: `SELECT ia.id AS source_id, 'PROJECT_DOCS' AS bucket, ia.r2_key AS r2_key, 'key' AS kind
      FROM interview_artefacts ia
     WHERE ia.respondent_id IN (
       SELECT id FROM interview_respondents WHERE user_id = ?1)`,
  },
  {
    label: "user_batteries",
    idPrefix: ":ub:",
    select: `SELECT ub.id AS source_id, 'DATASHEET_STORAGE' AS bucket,
           ub.datasheet_r2_key AS r2_key, 'key' AS kind
      FROM user_batteries ub
     WHERE ub.user_id = ?1 AND ub.org_id = ?2 AND ub.datasheet_r2_key IS NOT NULL`,
  },
  {
    label: "user_datasheet_extractions",
    idPrefix: ":ude:",
    select: `SELECT ude.id AS source_id, 'DATASHEET_STORAGE' AS bucket, ude.r2_key AS r2_key, 'key' AS kind
      FROM user_datasheet_extractions ude
     WHERE ude.user_id = ?1 AND ude.r2_key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM user_batteries ub2
                        WHERE ub2.datasheet_r2_key = ude.r2_key AND ub2.user_id = ?1
                          AND (ub2.org_id IS NULL OR ub2.org_id <> ?2))`,
  },
  {
    label: "hybrid_simulations",
    idPrefix: ":hs:",
    select: `SELECT hs.id AS source_id, 'WORKFLOW_OUTPUTS' AS bucket, hs.r2_key AS r2_key, 'key' AS kind
      FROM hybrid_simulations hs
     WHERE hs.user_id = ?1
       AND (COALESCE(hs.project_context_id IN (SELECT value FROM json_each(?3)), 0)
            OR (hs.project_context_id IS NULL AND (hs.org_id = ?2 OR hs.org_id IS NULL)))
       AND hs.r2_key IS NOT NULL`,
  },
  {
    label: "sealed_closeout",
    idPrefix: ":sco:",
    select: `SELECT pc.id AS source_id, 'PROJECT_DOCS' AS bucket,
           'closeout/' || pc.id || '/' AS r2_key, 'prefix' AS kind
      FROM project_contexts pc
     WHERE pc.id IN (SELECT value FROM json_each(?3))
       AND (pc.org_id = ?2 OR pc.org_id IS NULL)`,
  },
];

const INSERT_HEAD = `INSERT OR IGNORE INTO account_deletion_r2_pending
    (id, deletion_id, bucket, r2_key, kind)`;

/** The execute statement, built from the lane's one SELECT. */
export function insertSql(spec: R2CollectSpec): string {
  return `${INSERT_HEAD}
    SELECT ?6 || '${spec.idPrefix}' || lane.source_id, ?6, lane.bucket, lane.r2_key, lane.kind
      FROM (${spec.select}) lane`;
}

/** The preview's read-only statement over exactly the same rows. */
export function rowsSelectSql(spec: R2CollectSpec): string {
  return `SELECT lane.bucket, lane.r2_key, lane.kind FROM (${spec.select}) lane`;
}

/** Highest `?N` a SELECT references; its binds are a prefix of [U, P, S, W, L]. */
export function selectParamCount(sql: string): number {
  let max = 0;
  for (const match of sql.matchAll(/\?(\d+)/g)) max = Math.max(max, Number(match[1]));
  return max;
}

/** `[U, P, S, W, L, D]`; every built INSERT references ?6, so all six binds are exact. */
export function collectStatements(
  db: D1Database, scope: DeletionScope, deletionId: string,
): D1PreparedStatement[] {
  const values = [
    scope.userId,
    scope.personalOrgId,
    JSON.stringify(scope.sealedProjectIds),
    JSON.stringify(scope.legacyWorkflowIds),
    JSON.stringify(scope.legacyInstanceIds),
    deletionId,
  ];
  return R2_COLLECT_SPECS.map((spec) => db.prepare(insertSql(spec)).bind(...values));
}
