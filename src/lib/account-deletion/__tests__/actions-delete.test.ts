/**
 * EBATT-898 Sprint 1 — the delete-side statements on the migrations-built schema with
 * foreign keys ON. Proves the batch reaches every delete count, leaves the second
 * account untouched, detaches the kept upload, erases the interviews, rolls back on a
 * planted foreign key, and writes nothing on a second run.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import {
  DELETE_ACTIONS, MEMBERSHIPS_ACTION, actionBindValues, bindActions, interviewStatements,
  loadInterviewTargets,
} from "../actions-delete";
import { DELETE_COUNTS } from "../counts-delete";
import { maxCountParam } from "../preview";
import { computeScope } from "../scope";
import type { CountSpec, DeletionScope } from "../types";
import { run } from "./schema";
import {
  BUSINESS_PROJECT, CONTROL_ROWS, OTHER, SEALED_PROJECT, SEEDED_TABLES, TARGET,
  dumpTables, openDeletionFixture,
} from "./fixture";

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
}, 60000);

afterEach(() => {
  sqlite?.close();
});

const read = (sql: string): Array<Record<string, unknown>> =>
  sqlite.prepare(sql).all().map((row) => ({ ...row }));

const countValues = (scope: DeletionScope): unknown[] => actionBindValues(scope, "ad_test").slice(0, 5);

const countWith = async (
  database: D1Database, spec: CountSpec, values: unknown[],
): Promise<number> => {
  const params = values.slice(0, maxCountParam(spec.sql));
  const result = await database.prepare(spec.sql).bind(...params).all<{ n: number }>();
  const row = result.results?.[0];
  return row ? Number(row.n) : Number.NaN;
};

const countFor = (spec: CountSpec, scope: DeletionScope): Promise<number> =>
  countWith(db, spec, countValues(scope));

const runSprintOneBatch = async (scope: DeletionScope): Promise<void> => {
  const values = actionBindValues(scope, "ad_test");
  const targets = await loadInterviewTargets(db, scope.userId);
  const statements = [
    ...interviewStatements(db, scope.userId, targets),
    ...bindActions(db, DELETE_ACTIONS, values),
    ...bindActions(db, [MEMBERSHIPS_ACTION], values),
  ];
  await db.batch(statements);
};

const controlRows = (): unknown =>
  CONTROL_ROWS.map(({ table, where }) => ({
    table,
    rows: read(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`),
  }));

describe("EBATT-898 Sprint 1 — delete-side statements", () => {
  it("leaves every delete count at zero after one batch", async () => {
    const scope = await computeScope(db, TARGET);
    await runSprintOneBatch(scope);
    for (const spec of DELETE_COUNTS) {
      const n = await countFor(spec, scope);
      expect(n, `${spec.table}/${spec.outcome} = ${n}`).toBe(0);
    }
  }, 60000);

  it("starts every delete count at one or more, so case 1 is not vacuous", async () => {
    const scope = await computeScope(db, TARGET);
    for (const spec of DELETE_COUNTS) {
      const n = await countFor(spec, scope);
      expect(n, `${spec.table}/${spec.outcome} = ${n}`).toBeGreaterThanOrEqual(1);
    }
  }, 60000);

  it("leaves the second account's rows untouched", async () => {
    const scope = await computeScope(db, TARGET);
    const before = controlRows();
    await runSprintOneBatch(scope);
    expect(controlRows()).toEqual(before);
  }, 60000);

  it("detaches the kept business upload and simulation, and deletes its workflow", async () => {
    const scope = await computeScope(db, TARGET);
    await runSprintOneBatch(scope);
    const kept = read(
      "SELECT id, workflow_id FROM project_document_uploads WHERE id = 'pdu_ad_kept'",
    );
    expect(kept).toHaveLength(1);
    expect(kept[0].workflow_id).toBeNull();
    const keptSimulation = read(
      "SELECT id, project_workflow_id FROM hybrid_simulations WHERE id = 'hs_ad_kept'",
    );
    expect(keptSimulation).toHaveLength(1);
    expect(keptSimulation[0].project_workflow_id).toBeNull();
    expect(read("SELECT id FROM project_workflows WHERE id = 'pw_ad_target'")).toHaveLength(0);
  }, 60000);

  it("erases the invitations matched by respondent and by email, and tombstones the respondent", async () => {
    const scope = await computeScope(db, TARGET);
    const before = read(
      "SELECT updated_at FROM interview_invitations WHERE id = 'inv_ad_operator'",
    )[0]?.updated_at;
    await runSprintOneBatch(scope);

    const operatorInvitation = read(
      `SELECT email, person_name, organisation_name, status, updated_at
         FROM interview_invitations WHERE id = 'inv_ad_operator'`,
    )[0];
    expect(operatorInvitation.email).toBeNull();
    expect(operatorInvitation.person_name).toBeNull();
    expect(operatorInvitation.organisation_name).toBeNull();
    expect(operatorInvitation.status).toBe("withdrawn");

    // inv_ad_reg is reached only through interview_respondents.invitation_id; status 'draft'
    // stays 'draft' in the CASE.
    const registrationInvitation = read(
      `SELECT email, person_name, organisation_name, status FROM interview_invitations
         WHERE id = 'inv_ad_reg'`,
    )[0];
    expect(registrationInvitation.email).toBeNull();
    expect(registrationInvitation.person_name).toBeNull();
    expect(registrationInvitation.organisation_name).toBeNull();
    expect(registrationInvitation.status).toBe("draft");

    // inv_ad_email is reached only through lower(email) = lower(U's email); no respondent, so the
    // CASE turns its 'sent' status into 'withdrawn'.
    const emailOnlyInvitation = read(
      `SELECT email, person_name, organisation_name, status FROM interview_invitations
         WHERE id = 'inv_ad_email'`,
    )[0];
    expect(emailOnlyInvitation.email).toBeNull();
    expect(emailOnlyInvitation.person_name).toBeNull();
    expect(emailOnlyInvitation.organisation_name).toBeNull();
    expect(emailOnlyInvitation.status).toBe("withdrawn");

    const operatorRespondent = read(
      "SELECT user_id, status FROM interview_respondents WHERE id = 'resp_ad_operator'",
    )[0];
    expect(operatorRespondent.user_id).toBeNull();
    expect(operatorRespondent.status).toBe("withdrawn");

    const registrationRespondent = read(
      "SELECT user_id, status FROM interview_respondents WHERE id = 'resp_ad_reg'",
    )[0];
    expect(registrationRespondent.user_id).toBe(TARGET);
    expect(registrationRespondent.status).toBe("withdrawn");

    expect(operatorInvitation.updated_at).not.toBe(before);
    await runSprintOneBatch(scope);
    const afterSecondRun = read(
      "SELECT updated_at FROM interview_invitations WHERE id = 'inv_ad_operator'",
    )[0]?.updated_at;
    expect(afterSecondRun).toBe(operatorInvitation.updated_at);
  }, 60000);

  it("rolls the whole batch back when the second account references a sealed project", async () => {
    const scope = await computeScope(db, TARGET);
    const planted = "thread_o_ad_plant";
    run(
      sqlite,
      `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
       VALUES (?1, 'ebatt', ?2, ?3)`,
      planted, OTHER, SEALED_PROJECT,
    );
    const before = dumpTables(sqlite, SEEDED_TABLES);
    const userBefore = read(`SELECT * FROM users WHERE id = '${TARGET}'`);

    await expect(runSprintOneBatch(scope)).rejects.toThrow();

    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(before);
    expect(read(`SELECT * FROM users WHERE id = '${TARGET}'`)).toEqual(userBefore);
    expect(read(`SELECT id FROM project_contexts WHERE id = '${SEALED_PROJECT}'`)).toHaveLength(1);
  }, 60000);

  it("changes nothing on a second run", async () => {
    const scope = await computeScope(db, TARGET);
    await runSprintOneBatch(scope);
    const afterFirst = dumpTables(sqlite, SEEDED_TABLES);
    await runSprintOneBatch(scope);
    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(afterFirst);
    for (const spec of DELETE_COUNTS) {
      const n = await countFor(spec, scope);
      expect(n, `${spec.table}/${spec.outcome} = ${n}`).toBe(0);
    }
    expect(read("SELECT user_id FROM memberships WHERE user_id = 'u_ad_target'")).toHaveLength(0);
    expect(read(`SELECT id FROM project_contexts WHERE id = '${BUSINESS_PROJECT}'`)).toHaveLength(1);
  }, 120000);
});
