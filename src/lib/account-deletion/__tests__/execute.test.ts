/**
 * EBATT-898 Sprint 3 — the execute service on the migrations-built schema with foreign
 * keys ON. Every case starts from a real `createPreview` (spec §5 Sprint 3 cases 1–11).
 * Case 8 seeds its open design-review order BEFORE the preview: the order is keep-counted,
 * so inserting it after the preview would change the digest and answer `preview_stale`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database, D1Result } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { DeletionBuckets } from "../types";
import { executeDeletion, type ExecuteOutcome } from "../execute";
import { getDeletion, toLogView } from "../log-queries";
import { createPreview, sha256Hex, type PreviewOutcome } from "../preview";
import { sweepDeletion } from "../r2-sweep";
import { run } from "./schema";
import {
  OTHER, SEALED_PROJECT, SEEDED_TABLES, TARGET, dumpTables, openDeletionFixture,
} from "./fixture";
import { createFakeBucket } from "./fake-bucket";

const EMAIL = "target@example.test";
const OP = "op_ad_execute";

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

const row = (table: string, where: string): Record<string, unknown> | undefined =>
  sqlite.prepare(`SELECT * FROM ${table} WHERE ${where}`).all().map((r) => ({ ...r }))[0];

const previewOk = async (email: string): Promise<{ deletionId: string; token: string; counts: { delete: number; scrub: number; keep: number } }> => {
  const outcome: PreviewOutcome = await createPreview(db, { email, operatorUserId: OP });
  if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
  if (outcome.preview.token === null) throw new Error("expected a preview token");
  return {
    deletionId: outcome.preview.deletionId,
    token: outcome.preview.token,
    counts: outcome.preview.counts,
  };
};

const exec = (
  deletionId: string, token: string, emailTyped = EMAIL,
  override = { openOrder: false, unspentCredits: false }, buckets?: DeletionBuckets,
): Promise<ExecuteOutcome> =>
  executeDeletion(db, { deletionId, token, emailTyped, override }, buckets);

const expectDone = (outcome: ExecuteOutcome): Extract<ExecuteOutcome, { kind: "done" }> => {
  if (outcome.kind !== "done") throw new Error(`expected done, got ${outcome.kind}`);
  return outcome;
};

describe("EBATT-898 Sprint 3 — execute success", () => {
  it("executes a previewed deletion and tombstones the account (case 1)", async () => {
    const preview = await previewOk(EMAIL);
    const outcome = expectDone(await exec(preview.deletionId, preview.token));

    expect(outcome.result.status).toBe("d1_done");
    expect(outcome.result.alreadyExecuted).toBe(false);
    expect(outcome.result.counts).toEqual(preview.counts);
    const deletion = await getDeletion(db, preview.deletionId);
    expect(deletion?.status).toBe("d1_done");
    expect(deletion?.executed_at).not.toBeNull();
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("deleted");
  }, 60000);

  it("returns stored counts on a second call and writes nothing (case 2)", async () => {
    const preview = await previewOk(EMAIL);
    expectDone(await exec(preview.deletionId, preview.token));
    const afterFirst = dumpTables(sqlite, SEEDED_TABLES);

    const again = expectDone(await exec(preview.deletionId, preview.token));
    expect(again.result.alreadyExecuted).toBe(true);
    expect(again.result.counts).toEqual(preview.counts);
    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(afterFirst);
  }, 60000);
});

describe("EBATT-898 Sprint 3 — lookup and token refusals write nothing", () => {
  it("checks the token before the kind branch and rejects an unknown kind (case 3)", async () => {
    expect(await exec("ad_missing", "token")).toEqual({ kind: "not_found" });

    // A tokenless non-user row answers token_invalid: the shared token check runs first (Sprint 2).
    run(
      sqlite,
      `INSERT INTO account_deletions
         (id, subject_kind, subject_id, operator_user_id, status, counts_json, previewed_at)
       VALUES ('ad_manufacturer', 'manufacturer_user', ?1, ?2, 'previewed', '{}',
               '2026-12-05T00:00:00Z')`,
      TARGET, OP,
    );
    expect(await exec("ad_manufacturer", "token")).toEqual({ kind: "token_invalid" });

    // A stored kind that is neither user nor manufacturer_user is not found.
    const tokenHash = await sha256Hex("token");
    run(
      sqlite,
      `INSERT INTO account_deletions
         (id, subject_kind, subject_id, operator_user_id, status, token_hash, token_expires_at,
          counts_json, previewed_at)
       VALUES ('ad_unknown', 'unknown_kind', ?1, ?2, 'previewed', ?3,
               '2099-01-01T00:00:00Z', '{}', '2026-12-05T00:00:00Z')`,
      TARGET, OP, tokenHash,
    );
    expect(await exec("ad_unknown", "token")).toEqual({ kind: "not_found" });
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
  }, 60000);

  it("rejects a wrong token and a refused preview with no token hash (case 4)", async () => {
    const preview = await previewOk(EMAIL);
    expect(await exec(preview.deletionId, "wrong-token")).toEqual({ kind: "token_invalid" });
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");

    run(sqlite, "UPDATE users SET role = 'admin' WHERE id = ?1", TARGET);
    const refused = await createPreview(db, { email: EMAIL, operatorUserId: OP });
    if (refused.kind !== "ok") throw new Error(`expected refused preview row, got ${refused.kind}`);
    expect(refused.preview.token).toBeNull();
    expect(await exec(refused.preview.deletionId, "any-token")).toEqual({ kind: "token_invalid" });
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
  }, 60000);

  it("rejects an expired token (case 5)", async () => {
    const preview = await previewOk(EMAIL);
    run(
      sqlite,
      "UPDATE account_deletions SET token_expires_at = '2020-01-01T00:00:00Z' WHERE id = ?1",
      preview.deletionId,
    );
    expect(await exec(preview.deletionId, preview.token)).toEqual({ kind: "expired" });
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("previewed");
  }, 60000);

  it("rejects a mismatched typed email without carrying it in the outcome (case 6)", async () => {
    const preview = await previewOk(EMAIL);
    const outcome = await exec(preview.deletionId, preview.token, "wrong@example.test");

    expect(outcome).toEqual({ kind: "email_mismatch" });
    expect(JSON.stringify(outcome)).not.toContain("wrong@example.test");
    expect(JSON.stringify(outcome)).not.toContain(EMAIL);
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("previewed");
  }, 60000);
});

describe("EBATT-898 Sprint 3 — refusals, overrides, digest and batch", () => {
  it("refuses a target that became staff after the preview (case 7)", async () => {
    const preview = await previewOk(EMAIL);
    run(sqlite, "UPDATE users SET role = 'admin' WHERE id = ?1", TARGET);
    const outcome = await exec(preview.deletionId, preview.token);
    expect(outcome).toMatchObject({ kind: "refused" });
    if (outcome.kind === "refused") expect(outcome.codes).toContain("staff");
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
  }, 60000);

  it("requires the held override and records only the effective flags (case 8)", async () => {
    run(
      sqlite,
      `INSERT INTO design_review_orders
         (id, user_id, scope, currency, status, terms_version, terms_accepted_at)
       VALUES ('dro_ad_open', ?1, 'single_system', 'USD', 'requested', 'v1',
               '2026-01-01T00:00:00Z')`,
      TARGET,
    );
    const preview = await previewOk(EMAIL);

    const missing = await exec(preview.deletionId, preview.token);
    expect(missing).toEqual({ kind: "override_required", codes: ["open_paid_order"] });

    const outcome = expectDone(
      await exec(preview.deletionId, preview.token, EMAIL, { openOrder: true, unspentCredits: true }),
    );
    expect(outcome.result.alreadyExecuted).toBe(false);
    const deletion = await getDeletion(db, preview.deletionId);
    expect(deletion?.override_open_order).toBe(1);
    expect(deletion?.override_unspent_credits).toBe(0);
  }, 60000);

  it("answers stale when a delete-counted row appears after the preview (case 9)", async () => {
    const preview = await previewOk(EMAIL);
    run(
      sqlite,
      `INSERT INTO api_keys (id, key_hash, key_prefix, user_id, name)
       VALUES ('key_ad_stale', 'hash_ad_stale', 'ad_stal', ?1, 'Stale key')`,
      TARGET,
    );
    expect(await exec(preview.deletionId, preview.token)).toEqual({ kind: "stale" });
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("previewed");
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");
  }, 60000);

  it("reports a rolled-back batch by FK shape, then executes after the plant is removed (case 10)", async () => {
    const preview = await previewOk(EMAIL);
    run(
      sqlite,
      `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id)
       VALUES ('thread_ad_plant', 'ebatt', ?1, ?2)`,
      OTHER, SEALED_PROJECT,
    );

    const rolled = await exec(preview.deletionId, preview.token);
    expect(rolled).toMatchObject({ kind: "rolled_back", foreignKey: true });
    if (rolled.kind === "rolled_back") expect(rolled.errorName).not.toBe("");
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("previewed");
    expect(row("users", `id = '${TARGET}'`)?.account_status).toBe("active");

    run(sqlite, "DELETE FROM ai_threads WHERE id = 'thread_ad_plant'");
    const done = expectDone(await exec(preview.deletionId, preview.token));
    expect(done.result.alreadyExecuted).toBe(false);
  }, 60000);

  it("holds an unshared content object, then releases it after the hold (Sprint 2 case 8)", async () => {
    const hash = "b".repeat(64);
    run(
      sqlite,
      `UPDATE doc_versions SET sha256 = ?1, r2_key = ?2 WHERE id = 'dv_ad_sealed'`,
      hash, `objects/${hash}`,
    );
    run(
      sqlite,
      `UPDATE user_datasheet_extractions SET r2_key = ?1 WHERE id = 'ude_ad_target'`,
      `user-datasheets/${TARGET}/target.pdf`,
    );
    const projectKeys = [
      `objects/${hash}`,
      `project-docs/${TARGET}/sealed.pdf`,
      "packages/pc_ad_sealed/a.zip",
      "interview-artefacts/resp_ad_operator/art_ad_operator",
    ];
    const datasheetKeys = [`user-datasheets/${TARGET}/target.pdf`];
    const workflowKeys = ["workflow-outputs/pw_ad_target/out.zip"];
    const buckets: DeletionBuckets = {
      PROJECT_DOCS: createFakeBucket(projectKeys),
      DATASHEET_STORAGE: createFakeBucket(datasheetKeys),
      WORKFLOW_OUTPUTS: createFakeBucket(workflowKeys),
    };
    const preview = await previewOk(EMAIL);
    const heldKey = `held-content/${preview.deletionId}/${hash}`;

    const outcome = expectDone(await exec(preview.deletionId, preview.token, EMAIL, undefined, buckets));

    expect(outcome.result.status).toBe("d1_done");
    expect(outcome.result.r2Pending).toBe(1);
    expect(outcome.result.alreadyExecuted).toBe(false);
    const project = buckets.PROJECT_DOCS as ReturnType<typeof createFakeBucket>;
    expect(project.keys).toEqual([heldKey]);
    const queued = (sqlite
      .prepare("SELECT kind FROM account_deletion_r2_pending WHERE deletion_id = ?1") as unknown as {
        all(...values: unknown[]): Array<{ kind: string }>;
      })
      .all(preview.deletionId);
    expect(queued).toHaveLength(1);
    expect(queued[0].kind).toBe("held");
    expect((buckets.DATASHEET_STORAGE as ReturnType<typeof createFakeBucket>).keys).toEqual([]);
    expect((buckets.WORKFLOW_OUTPUTS as ReturnType<typeof createFakeBucket>).keys).toEqual([]);

    run(
      sqlite,
      `UPDATE account_deletion_r2_pending SET created_at = datetime('now','-16 minutes')
       WHERE deletion_id = ?1 AND kind = 'held'`,
      preview.deletionId,
    );
    const swept = await sweepDeletion(db, preview.deletionId, buckets);

    expect(swept).toMatchObject({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(project.keys).toEqual([]);
    expect((buckets.DATASHEET_STORAGE as ReturnType<typeof createFakeBucket>).keys).toEqual([]);
    expect((buckets.WORKFLOW_OUTPUTS as ReturnType<typeof createFakeBucket>).keys).toEqual([]);
    expect(row("account_deletion_r2_pending", `deletion_id = '${preview.deletionId}'`)).toBeUndefined();
    const after = await getDeletion(db, preview.deletionId);
    expect(after?.status).toBe("complete");
    expect(after?.completed_at).not.toBeNull();
  }, 60000);

  it("leaves the queue pending without bindings, then a sweep completes it (Sprint 2 case 9)", async () => {
    const preview = await previewOk(EMAIL);

    const outcome = expectDone(await exec(preview.deletionId, preview.token, EMAIL, undefined, {}));

    expect(outcome.result.status).toBe("d1_done");
    const queued = (sqlite
      .prepare("SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ?1") as unknown as {
        all(...values: unknown[]): Array<{ n: number }>;
      })
      .all(preview.deletionId)[0];
    expect(queued.n).toBeGreaterThan(0);
    expect(outcome.result.r2Pending).toBe(queued.n);

    const swept = await sweepDeletion(db, preview.deletionId, {
      PROJECT_DOCS: createFakeBucket(), WORKFLOW_OUTPUTS: createFakeBucket(),
    });

    expect(swept).toMatchObject({
      kind: "done", result: { status: "complete", r2Pending: 0 },
    });
    expect(row("account_deletion_r2_pending", `deletion_id = '${preview.deletionId}'`)).toBeUndefined();
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("complete");
  }, 60000);

  it("re-runs a d1_done deletion by sweeping the queue (A7)", async () => {
    const preview = await previewOk(EMAIL);
    const first = expectDone(await exec(preview.deletionId, preview.token, EMAIL, undefined, {}));

    expect(first.result.status).toBe("d1_done");
    const queued = (sqlite
      .prepare("SELECT COUNT(*) AS n FROM account_deletion_r2_pending WHERE deletion_id = ?1") as unknown as {
        all(...values: unknown[]): Array<{ n: number }>;
      })
      .all(preview.deletionId)[0];
    expect(queued.n).toBeGreaterThan(0);
    expect(first.result.r2Pending).toBe(queued.n);
    const seeded = dumpTables(sqlite, SEEDED_TABLES);

    const buckets: DeletionBuckets = {
      PROJECT_DOCS: createFakeBucket(),
      WORKFLOW_OUTPUTS: createFakeBucket(),
    };
    const again = expectDone(
      await exec(preview.deletionId, preview.token, EMAIL, undefined, buckets),
    );

    expect(again.result.alreadyExecuted).toBe(true);
    expect(again.result.status).toBe("complete");
    expect(again.result.r2Pending).toBe(0);
    expect(again.result.counts).toEqual(preview.counts);
    expect(row("account_deletion_r2_pending", `deletion_id = '${preview.deletionId}'`)).toBeUndefined();
    expect((await getDeletion(db, preview.deletionId))?.status).toBe("complete");
    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(seeded);
  }, 60000);

  it("reports already executed when a concurrent call won the claim (case 11)", async () => {
    const preview = await previewOk(EMAIL);
    type BatchSignature = (statements: Parameters<D1Database["batch"]>[0]) => Promise<D1Result<unknown>[]>;
    const mutable = db as unknown as { batch: BatchSignature };
    const original = mutable.batch.bind(db);
    mutable.batch = async (statements) => {
      const out = await original(statements);
      // The execute batch is 57+ statements; runCounts chunks 25 and the interview read is 2.
      const isExecuteBatch = statements.length > 40;
      if (isExecuteBatch && out.length > 0) {
        out[out.length - 1] = { ...out[out.length - 1], results: [] };
      }
      return out;
    };

    const outcome = expectDone(await exec(preview.deletionId, preview.token));
    expect(outcome.result.alreadyExecuted).toBe(true);
    const fresh = await getDeletion(db, preview.deletionId);
    expect(fresh?.status).toBe("d1_done");
    expect(outcome.result.counts).toEqual(toLogView(fresh!).counts);
  }, 60000);
});
