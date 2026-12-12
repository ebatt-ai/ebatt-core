/**
 * EBATT-908 Sprint 1 — the preview's bounded, read-only R2 measurement (spec §5 cases 4–13).
 * Runs against the migrations-built fixture for the D1 queries and `FakeBucket` for R2;
 * nothing here mocks the unit under test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import {
  R2_PREVIEW_CALL_BUDGET, measureStoredFiles, userLaneRows, type LaneRow,
} from "../r2-preview";
import { computeScope } from "../scope";
import type { DeletionBuckets, DeletionScope, R2BucketName } from "../types";
import { run } from "./schema";
import {
  SEALED_PROJECT, SEEDED_TABLES, TARGET, dumpTables, openDeletionFixture,
} from "./fixture";
import { OTHER } from "./fixture-support";
import { FakeBucket } from "./fake-bucket";

const H = "a".repeat(64);
const KEY_A = "project-docs/u_ad_target/a.pdf";
const KEY_B = "project-docs/u_ad_target/b.pdf";

let sqlite: SqliteDb;
let db: D1Database;
let scope: DeletionScope;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  scope = await computeScope(db, TARGET);
}, 60000);

afterEach(() => {
  vi.restoreAllMocks();
  sqlite?.close();
});

const laneRow = (
  r2_key: string, kind: LaneRow["kind"], bucket: R2BucketName = "PROJECT_DOCS",
): LaneRow => ({ bucket, r2_key, kind });

const countRows = (table: string): number => {
  const rows = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all();
  return Number((rows[0] as { n: number }).n);
};

describe("EBATT-908 Sprint 1 — the preview measures the execute lanes read-only", () => {
  it("writes no pending row and changes no seeded table (case 4)", async () => {
    const before = dumpTables(sqlite, SEEDED_TABLES);

    const rows = await userLaneRows(db, scope);

    expect(rows.length).toBe(8);
    expect(countRows("account_deletion_r2_pending")).toBe(0);
    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(before);
  });

  it("counts existing keys, skips missing keys and aggregates one bucket (case 5)", async () => {
    const bucket = new FakeBucket();
    await bucket.put(KEY_A, "12345");
    await bucket.put(KEY_B, "1234567");

    const summary = await measureStoredFiles(
      db,
      [
        laneRow(KEY_A, "key"),
        laneRow("project-docs/u_ad_target/missing.pdf", "key"),
        laneRow(KEY_B, "key"),
      ],
      { PROJECT_DOCS: bucket },
      scope,
    );

    expect(summary).toMatchObject({
      files: 2, bytes: 12, sharedKept: 0, refused: 0, complete: true,
    });
    expect(summary.buckets).toEqual([
      { bucket: "PROJECT_DOCS", files: 2, bytes: 12, complete: true },
    ]);
  });

  it("pages a 1001-object prefix with two list calls (case 6)", async () => {
    const prefix = `packages/${SEALED_PROJECT}/`;
    const keys = Array.from({ length: 1001 }, (_, i) => `${prefix}o${i}`);
    const bucket = new FakeBucket(keys);
    const list = vi.spyOn(bucket, "list");

    const summary = await measureStoredFiles(
      db, [laneRow(prefix, "prefix")], { PROJECT_DOCS: bucket }, scope,
    );

    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[0]?.[0]).toMatchObject({ prefix, limit: 1000 });
    expect(summary.files).toBe(1001);
    expect(summary.bytes).toBe(keys.reduce((total, key) => total + key.length, 0));
    expect(summary.complete).toBe(true);
    expect(summary.buckets[0]).toMatchObject({ files: 1001, complete: true });
  });

  it("counts unshared content and keeps referenced content as shared (case 7)", async () => {
    const contentKey = `objects/${H}`;
    const bucket = new FakeBucket([contentKey]);
    const rows = [laneRow(contentKey, "content")];

    const unshared = await measureStoredFiles(db, rows, { PROJECT_DOCS: bucket }, scope);
    expect(unshared).toMatchObject({ files: 1, sharedKept: 0, complete: true });

    // A doc_versions row outside the sealed scope references the same content.
    run(
      sqlite,
      `INSERT INTO doc_versions
        (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_o_shared', 'dr_o_ad', 2, ?1, ?2, 10, 'o.pdf', 'pdf', ?3)`,
      H, contentKey, OTHER,
    );

    const shared = await measureStoredFiles(db, rows, { PROJECT_DOCS: bucket }, scope);
    expect(shared).toMatchObject({ files: 0, sharedKept: 1, complete: true });
    expect(bucket.keys).toContain(contentKey);
  });

  it("refuses a key outside the allowlist without calling R2 (case 8)", async () => {
    const bucket = new FakeBucket();
    const head = vi.spyOn(bucket, "head");
    const list = vi.spyOn(bucket, "list");

    const summary = await measureStoredFiles(
      db, [laneRow("project-docs/u_ad_other/x.pdf", "key")], { PROJECT_DOCS: bucket }, scope,
    );

    expect(summary).toMatchObject({ files: 0, refused: 1, complete: false });
    expect(head).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("marks a bucket without a binding incomplete instead of throwing (case 9)", async () => {
    const summary = await measureStoredFiles(
      db,
      [laneRow("user-datasheets/u_ad_target/x.pdf", "key", "DATASHEET_STORAGE")],
      {},
      scope,
    );

    expect(summary).toMatchObject({ files: 0, refused: 0, complete: false });
    expect(summary.buckets).toEqual([
      { bucket: "DATASHEET_STORAGE", files: 0, bytes: 0, complete: false },
    ]);
  });

  it("stops at the call budget and reports the measured lower bound (case 10)", async () => {
    const bucket = new FakeBucket();
    await bucket.put(KEY_A, "12345");
    await bucket.put(KEY_B, "1234567");

    const summary = await measureStoredFiles(
      db, [laneRow(KEY_B, "key"), laneRow(KEY_A, "key")], { PROJECT_DOCS: bucket }, scope,
      { budget: 1 },
    );

    expect(R2_PREVIEW_CALL_BUDGET).toBe(500);
    expect(summary).toMatchObject({ files: 1, bytes: 5, complete: false });
  });

  it("marks an R2 error incomplete and logs the bucket without a key (case 11)", async () => {
    const erroring: R2Bucket = {
      head: async (): Promise<never> => { throw new Error("boom"); },
      list: async (): Promise<never> => { throw new Error("boom"); },
    } as unknown as R2Bucket;
    const buckets: DeletionBuckets = { PROJECT_DOCS: erroring };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const summary = await measureStoredFiles(db, [laneRow(KEY_A, "key")], buckets, scope);

    expect(summary).toMatchObject({ files: 0, complete: false });
    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toEqual({
      event: "account_deletion_preview_r2_error",
      bucket: "PROJECT_DOCS",
      errorName: "Error",
    });
    expect(line).not.toContain(KEY_A);
  });

  it("returns an empty, complete summary for no rows (case 12)", async () => {
    const summary = await measureStoredFiles(db, [], {}, scope);

    expect(summary).toEqual({
      files: 0, bytes: 0, sharedKept: 0, refused: 0, complete: true, buckets: [],
    });
  });

  it("measures a vendor artefact key and refuses another user's project-docs key (case 13)", async () => {
    const vendorKey = "interview-artefacts/resp_ad_operator/art_ad_operator";
    const bucket = new FakeBucket([vendorKey]);

    const summary = await measureStoredFiles(
      db,
      [laneRow(vendorKey, "key"), laneRow(`project-docs/${OTHER}/x.pdf`, "key")],
      { PROJECT_DOCS: bucket },
      scope,
    );

    expect(summary).toMatchObject({ files: 1, refused: 1, complete: false });
  });
});
