/**
 * EBATT-900 Sprint 1 — the R2 pending list written inside the execute batch. Runs the
 * shipped `buildDeletionBatch` on the migrations-built fixture (foreign keys ON) and reads
 * `account_deletion_r2_pending` directly (spec §5 Sprint 1 cases 1–7, plan §3 Phase 4).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { DELETE_ACTIONS, loadInterviewTargets } from "../actions-delete";
import { buildDeletionBatch } from "../batch";
import { runCounts } from "../preview";
import { userLaneRows } from "../r2-preview";
import { computeScope } from "../scope";
import type { CountRow, DeletionOverrides } from "../types";
import { run } from "./schema";
import { BUSINESS_PROJECT, SEALED_PROJECT, TARGET, openDeletionFixture } from "./fixture";
import { B, P } from "./fixture-support";

const D = "ad_test";
const EXECUTED_AT = "2026-12-05T00:00:00Z";
const H = "a".repeat(64);

interface PendingRow { id: string; bucket: string; r2_key: string; kind: string }

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  run(
    sqlite,
    `INSERT INTO account_deletions
       (id, subject_kind, subject_id, operator_user_id, status, counts_json, previewed_at)
     VALUES (?1, 'user', ?2, 'op_ad', 'previewed', '{}', '2026-12-05T00:00:00Z')`,
    D, TARGET,
  );
}, 60000);

afterEach(() => {
  sqlite?.close();
});

const read = (sql: string): Array<Record<string, unknown>> =>
  sqlite.prepare(sql).all().map((row) => ({ ...row }));

const row = (table: string, where: string): Record<string, unknown> | undefined =>
  read(`SELECT * FROM ${table} WHERE ${where}`)[0];

const queue = (): PendingRow[] =>
  read(
    `SELECT id, bucket, r2_key, kind FROM account_deletion_r2_pending
      WHERE deletion_id = '${D}' ORDER BY r2_key`,
  ) as unknown as PendingRow[];

const buildAndRun = async (
  overrides: DeletionOverrides = { openOrder: false, unspentCredits: false },
): Promise<Array<{ results: unknown[] }>> => {
  const scope = await computeScope(db, TARGET);
  const targets = await loadInterviewTargets(db, TARGET);
  const batch = buildDeletionBatch(db, {
    scope, deletionId: D, interviewTargets: targets, executedAt: EXECUTED_AT, overrides,
  });
  return (await db.batch(batch.statements)) as unknown as Array<{ results: unknown[] }>;
};

describe("EBATT-900 Sprint 1 — R2 pending rows inside the batch", () => {
  it("queues exactly the target's eight keys, before the source rows disappear (case 1)", async () => {
    await buildAndRun();

    expect(queue()).toEqual([
      { id: `${D}:sco:pc_ad_sealed`, bucket: "PROJECT_DOCS", r2_key: "closeout/pc_ad_sealed/", kind: "prefix" },
      { id: `${D}:sdr:pc_ad_sealed`, bucket: "PROJECT_DOCS", r2_key: "drawing-inputs/pc_ad_sealed/", kind: "prefix" },
      { id: `${D}:ia:art_ad_operator`, bucket: "PROJECT_DOCS", r2_key: "interview-artefacts/resp_ad_operator/art_ad_operator", kind: "key" },
      { id: `${D}:spk:pc_ad_sealed`, bucket: "PROJECT_DOCS", r2_key: "packages/pc_ad_sealed/", kind: "prefix" },
      { id: `${D}:wpk:pw_ad_target`, bucket: "PROJECT_DOCS", r2_key: "packages/pw_ad_target/", kind: "prefix" },
      { id: `${D}:pdu:pdu_ad_sealed`, bucket: "PROJECT_DOCS", r2_key: "project-docs/u_ad_target/sealed.pdf", kind: "key" },
      { id: `${D}:stg:dr_ad_sealed`, bucket: "PROJECT_DOCS", r2_key: "staging/dr_ad_sealed/", kind: "prefix" },
      { id: `${D}:wfo:pw_ad_target`, bucket: "WORKFLOW_OUTPUTS", r2_key: "workflow-outputs/pw_ad_target/", kind: "prefix" },
    ]);

    expect(row("doc_register", `id = 'dr_ad_sealed'`)).toBeUndefined();
    expect(row("project_document_uploads", `id = 'pdu_ad_sealed'`)).toBeUndefined();
    expect(row("interview_artefacts", `id = 'art_ad_operator'`)).toBeUndefined();
    expect(row("project_contexts", `id = '${SEALED_PROJECT}'`)).toBeUndefined();
    expect(row("project_workflows", `id = 'pw_ad_target'`)).toBeUndefined();
  });

  it("never queues the control account or kept business keys (case 2)", async () => {
    await buildAndRun();

    const keys = queue().map((item) => item.r2_key);
    for (const absent of ["r2/o/pdu", "r2/o/dv", "r2/o/art", "r2/ad/dvb", "r2/ad/kept"]) {
      expect(keys, absent).not.toContain(absent);
    }
    expect(row("doc_versions", `id = 'dv_ad_business'`)).toBeDefined();
    expect(row("project_document_uploads", `id = 'pdu_ad_kept'`)).toBeDefined();
    expect(row("doc_register", `id = 'dr_o_ad'`)).toBeDefined();
    expect(row("doc_versions", `id = 'dv_o_ad'`)).toBeDefined();
    expect(row("interview_artefacts", `id = 'art_o_ad'`)).toBeDefined();
    expect(row("user_batteries", `id = 'ub_o_ad'`)).toBeDefined();
  });

  it("queues only A1's content and project-docs shapes; never a caller-supplied key (case 3)", async () => {
    run(
      sqlite,
      `INSERT INTO doc_register
        (id, project_id, doc_number, title, doc_type, user_id, org_id)
       VALUES ('dr_ad_sealed_b', ?1, 'AD-SEALED-002', 'Sealed doc B', 'TECHNICAL_DOCS', ?2, ?3)`,
      SEALED_PROJECT, TARGET, P,
    );
    const insertVersion = (id: string, docId: string, rev: number, key: string): void => {
      run(
        sqlite,
        `INSERT INTO doc_versions
          (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
         VALUES (?1, ?2, ?3, ?4, ?5, 10, 'x.pdf', 'pdf', ?6)`,
        id, docId, rev, key, key, TARGET,
      );
    };
    insertVersion("dv_ad_content", "dr_ad_sealed", 2, `objects/${H}`);
    insertVersion("dv_ad_content_b", "dr_ad_sealed_b", 1, `objects/${H}`);
    insertVersion("dv_ad_pd", "dr_ad_sealed", 3, "project-docs/u_ad_target/legacy.pdf");
    insertVersion("dv_ad_bad", "dr_ad_sealed", 4, "packages/pc_other/1.zip");

    await buildAndRun();

    const rows = queue();
    const content = rows.filter((item) => item.r2_key === `objects/${H}`);
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({ bucket: "PROJECT_DOCS", kind: "content" });
    expect(rows.filter((item) => item.r2_key === "project-docs/u_ad_target/legacy.pdf"))
      .toEqual([expect.objectContaining({ bucket: "PROJECT_DOCS", kind: "key" })]);
    expect(rows.map((item) => item.r2_key)).not.toContain("packages/pc_other/1.zip");
    expect(rows.map((item) => item.r2_key)).not.toContain("r2/ad/dv");
  });

  it("queues package_jobs.r2_key as a key and skips NULL (case 4)", async () => {
    run(
      sqlite,
      `UPDATE package_jobs SET r2_key = 'closeout/pw_ad_target/pj_u_ad_target.zip'
        WHERE id = 'pj_u_ad_target'`,
    );
    run(
      sqlite,
      `INSERT INTO package_jobs (id, project_id, package_type, created_by, r2_key)
       VALUES ('pj_ad_null', 'pw_ad_target', 'FULL_PROJECT', ?1, NULL)`,
      TARGET,
    );

    await buildAndRun();

    expect(queue()).toContainEqual({
      id: `${D}:pjob:pj_u_ad_target`,
      bucket: "PROJECT_DOCS",
      r2_key: "closeout/pw_ad_target/pj_u_ad_target.zip",
      kind: "key",
    });
    const queuedIds = queue().map((item) => item.id);
    expect(queuedIds).not.toContain(`${D}:pjob:pj_ad_null`);
    expect(queuedIds).not.toContain(`${D}:pjob:pj_u_ad_other`);
  });

  it("does not queue an extraction a kept NULL-org battery shares (A2, case 5)", async () => {
    run(
      sqlite,
      `UPDATE user_datasheet_extractions SET r2_key = 'user-datasheets/u_ad_target/keep.pdf'
        WHERE id = 'ude_ad_target'`,
    );
    run(
      sqlite,
      `INSERT INTO user_batteries
        (id, user_id, org_id, model_name, chemistry, nominal_voltage, nominal_capacity_ah,
         datasheet_r2_key)
       VALUES ('ub_ad_null', ?1, ?2, 'AD Battery', 'VRLA', 12, 100,
               'user-datasheets/u_ad_target/keep.pdf')`,
      TARGET, P,
    );
    // The insert trigger defaults a NULL org to the personal org; NULL it after the insert.
    run(sqlite, `UPDATE user_batteries SET org_id = NULL WHERE id = 'ub_ad_null'`);

    await buildAndRun();

    expect(row("user_batteries", `id = 'ub_ad_null'`)).toBeDefined();
    expect(row("user_datasheet_extractions", `id = 'ude_ad_target'`)).toBeUndefined();
    expect(queue().map((item) => item.r2_key))
      .not.toContain("user-datasheets/u_ad_target/keep.pdf");
  });

  it("does not queue a legacy upload a kept doc_versions row shares (A2, case 6)", async () => {
    run(
      sqlite,
      `UPDATE project_document_uploads SET r2_key = 'project-docs/u_ad_target/shared.pdf'
        WHERE id = 'pdu_ad_sealed'`,
    );
    run(
      sqlite,
      `INSERT INTO doc_register
        (id, project_id, doc_number, title, doc_type, user_id, org_id)
       VALUES ('dr_ad_business_shared', ?1, 'AD-BUS-SHARED', 'Shared business doc',
               'TECHNICAL_DOCS', ?2, ?3)`,
      BUSINESS_PROJECT, TARGET, B,
    );
    run(
      sqlite,
      `INSERT INTO doc_versions
        (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_ad_business_shared', 'dr_ad_business_shared', 1, 'sha_shared',
               'project-docs/u_ad_target/shared.pdf', 10, 'shared.pdf', 'pdf', ?1)`,
      TARGET,
    );

    await buildAndRun();

    expect(row("doc_register", `id = 'dr_ad_business_shared'`)).toBeDefined();
    expect(row("doc_versions", `id = 'dv_ad_business_shared'`)).toBeDefined();
    expect(queue().map((item) => item.r2_key))
      .not.toContain("project-docs/u_ad_target/shared.pdf");
  });

  it("writes no new queue row on a second run of the batch (case 7)", async () => {
    const scope = await computeScope(db, TARGET);
    const targets = await loadInterviewTargets(db, TARGET);
    const batch = buildDeletionBatch(db, {
      scope, deletionId: D, interviewTargets: targets, executedAt: EXECUTED_AT,
      overrides: { openOrder: false, unspentCredits: false },
    });

    await db.batch(batch.statements);
    const first = read(`SELECT * FROM account_deletion_r2_pending ORDER BY id`);
    await db.batch(batch.statements);
    const second = read(`SELECT * FROM account_deletion_r2_pending ORDER BY id`);

    expect(first).toHaveLength(8);
    expect(second).toEqual(first);
  });

  it("has the preview's lane SELECT and the execute INSERT return the same rows (parity, case 8)", async () => {
    const scope = await computeScope(db, TARGET);
    const previewRows = await userLaneRows(db, scope);

    await buildAndRun();

    const triple = (item: { bucket: string; r2_key: string; kind: string }): string =>
      JSON.stringify([item.bucket, item.r2_key, item.kind]);
    expect(previewRows).toHaveLength(8);
    expect(previewRows.map(triple).sort()).toEqual(
      queue().map(({ bucket, r2_key, kind }) => triple({ bucket, r2_key, kind })).sort(),
    );
  });

  it("keeps the first lane's kind for a key two lanes reach (first-spec dedupe, case 9)", async () => {
    run(
      sqlite,
      `INSERT INTO doc_register
        (id, project_id, doc_number, title, doc_type, user_id, org_id)
       VALUES ('dr_ad_sealed_b', ?1, 'AD-SEALED-002', 'Sealed doc B', 'TECHNICAL_DOCS', ?2, ?3)`,
      SEALED_PROJECT, TARGET, P,
    );
    run(
      sqlite,
      `INSERT INTO doc_versions
        (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_ad_prev_content', 'dr_ad_sealed_b', 1, ?1, ?2, 10, 'x.pdf', 'pdf', ?3)`,
      H, `objects/${H}`, TARGET,
    );
    run(
      sqlite,
      `INSERT INTO project_document_uploads
        (id, user_id, filename, file_type, r2_key, file_size_bytes, project_id, org_id)
       VALUES ('pdu_ad_content', ?1, 'x.pdf', 'pdf', ?2, 10, ?3, ?4)`,
      TARGET, `objects/${H}`, SEALED_PROJECT, P,
    );

    const scope = await computeScope(db, TARGET);
    const previewRows = (await userLaneRows(db, scope))
      .filter((item) => item.r2_key === `objects/${H}`);
    expect(previewRows).toEqual([
      { bucket: "PROJECT_DOCS", r2_key: `objects/${H}`, kind: "content" },
    ]);

    await buildAndRun();

    const queued = queue().filter((item) => item.r2_key === `objects/${H}`);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ bucket: "PROJECT_DOCS", kind: "content" });
    expect(queue().map((item) => item.id)).not.toContain(`${D}:pdu:pdu_ad_content`);
  });

  it("deletes a sealed project's package job, counted via ?3, before project_contexts (case 10)", async () => {
    const countOf = (rows: CountRow[], table: string): number =>
      rows.find((item) => item.table === table && item.outcome === "delete")?.rows ?? Number.NaN;
    const scope = await computeScope(db, TARGET);
    // The fixture's only package_jobs row is the legacy W-keyed pj_u_ad_target (count 1).
    expect(countOf(await runCounts(db, scope), "package_jobs")).toBe(1);

    // migrations/0022 points package_jobs.project_id at project_workflows(id), so a sealed
    // project id cannot be seeded with FK ON; the FK-off insert is the test seam.
    sqlite.exec("PRAGMA foreign_keys = OFF");
    try {
      run(
        sqlite,
        `INSERT INTO package_jobs (id, project_id, package_type, created_by, r2_key)
         VALUES ('pj_ad_sealed_job', ?1, 'FULL_PROJECT', ?2, ?3)`,
        SEALED_PROJECT, TARGET, `closeout/${SEALED_PROJECT}/pj_ad_sealed_job.zip`,
      );
    } finally {
      sqlite.exec("PRAGMA foreign_keys = ON");
    }

    expect(countOf(await runCounts(db, scope), "package_jobs")).toBe(2);

    await buildAndRun();

    expect(row("package_jobs", `id = 'pj_ad_sealed_job'`)).toBeUndefined();
    const queued = queue();
    expect(queued).toContainEqual({
      id: `${D}:sco:${SEALED_PROJECT}`,
      bucket: "PROJECT_DOCS",
      r2_key: `closeout/${SEALED_PROJECT}/`,
      kind: "prefix",
    });
    expect(queued.map((item) => item.id)).not.toContain(`${D}:pjob:pj_ad_sealed_job`);
    expect(queued.map((item) => item.r2_key))
      .not.toContain(`closeout/${SEALED_PROJECT}/pj_ad_sealed_job.zip`);

    const jobsIndex = DELETE_ACTIONS.findIndex((spec) => spec.table === "package_jobs");
    const contextsIndex = DELETE_ACTIONS.findIndex((spec) => spec.table === "project_contexts");
    expect(jobsIndex).toBeGreaterThanOrEqual(0);
    expect(jobsIndex).toBeLessThan(contextsIndex);
  });
});
