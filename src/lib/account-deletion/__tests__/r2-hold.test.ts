/**
 * EBATT-909 AR_S2 Sprint 1 — the reversible content hold (spec §5 Sprint 1 cases 1–12).
 * Runs on the migrations-built in-memory SQLite (foreign keys ON) with the
 * `fake-bucket.ts` double, so `INSERT OR IGNORE`, the unique index and the `created_at`
 * default are exercised against the real schema.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { assertLaneShape } from "../r2-lanes";
import {
  contentHash,
  heldHash,
  heldKey,
  HOLD_MINUTES,
  holdCutoff,
  moveToHold,
  referenceCount,
  releaseHeld,
} from "../r2-hold";
import { OTHER, TARGET, openDeletionFixture } from "./fixture";
import { run } from "./schema";
import { createFakeBucket } from "./fake-bucket";

const D = "ad_hold";
const SUBJECT = TARGET;
const H = "a".repeat(64);
const LIVE = `objects/${H}`;
const HELD = `held-content/${D}/${H}`;
const COUNTS = '{"totals":{"delete":0,"scrub":0,"keep":0},"tables":[]}';
const encoder = new TextEncoder();

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  insertDeletion(D);
}, 60000);

afterEach(() => {
  vi.restoreAllMocks();
  sqlite?.close();
});

function insertDeletion(id: string): void {
  run(
    sqlite,
    `INSERT INTO account_deletions
       (id, subject_kind, subject_id, operator_user_id, status, counts_json,
        previewed_at, executed_at)
     VALUES (?1, 'user', ?2, 'op_ad_hold', 'd1_done', ?3,
             '2026-12-05T00:00:00Z', '2026-12-05T00:00:00Z')`,
    id, SUBJECT, COUNTS,
  );
}

function insertPending(
  deletionId: string, id: string, key: string, kind: string, createdAt?: string,
): void {
  run(
    sqlite,
    `INSERT INTO account_deletion_r2_pending
       (id, deletion_id, bucket, r2_key, kind, created_at)
     VALUES (?1, ?2, 'PROJECT_DOCS', ?3, ?4, COALESCE(?5, datetime('now')))`,
    id, deletionId, key, kind, createdAt ?? null,
  );
}

type ArgReader = { all(...values: unknown[]): Array<Record<string, unknown>> };

const read = (sql: string, ...args: unknown[]): Array<Record<string, unknown>> =>
  (sqlite.prepare(sql) as unknown as ArgReader).all(...args).map((item) => ({ ...item }));

const pending = (deletionId = D): Array<Record<string, unknown>> =>
  read(
    "SELECT id, bucket, r2_key, kind, created_at FROM account_deletion_r2_pending WHERE deletion_id = ?1 ORDER BY id",
    deletionId,
  );

const reference = (): void => {
  run(
    sqlite,
    `UPDATE doc_versions SET sha256 = ?1, r2_key = ?2 WHERE id = 'dv_o_ad'`,
    H, LIVE,
  );
};

const bytesOf = async (bucket: ReturnType<typeof createFakeBucket>, key: string) => {
  const object = await bucket.get(key);
  return object === null ? null : new Uint8Array(await object.arrayBuffer());
};

const logs = (spy: { mock: { calls: unknown[][] } }, event: string): string[] =>
  spy.mock.calls
    .map((call) => String(call[0]))
    .filter((line) => line.includes(event));

describe("EBATT-909 Sprint 1 — content and held key shapes (case 1)", () => {
  it("accepts exactly objects/<64 lowercase hex> and held keys for this deletion only", () => {
    expect(contentHash(LIVE)).toBe(H);
    expect(contentHash(`objects/${"a".repeat(63)}`)).toBeNull();
    expect(contentHash(`objects/${"a".repeat(65)}`)).toBeNull();
    expect(contentHash(`objects/${"A".repeat(64)}`)).toBeNull();
    expect(contentHash(`other/${H}`)).toBeNull();
    expect(contentHash("objects/")).toBeNull();

    expect(heldKey(D, H)).toBe(HELD);
    expect(heldHash(D, HELD)).toBe(H);
    expect(heldHash(D, `held-content/other/${H}`)).toBeNull();
    expect(heldHash(D, `held-content/${D}/${"A".repeat(64)}`)).toBeNull();
    expect(heldHash(D, `held-content/${D}/${"a".repeat(63)}`)).toBeNull();
  });
});

describe("EBATT-909 Sprint 1 — the hold clock (case 2)", () => {
  it("renders now minus HOLD_MINUTES in SQLite's datetime('now') form", () => {
    expect(HOLD_MINUTES).toBe(15);
    expect(holdCutoff(new Date("2026-12-06T12:00:00.000Z"))).toBe("2026-12-06 11:45:00");
  });
});

describe("EBATT-909 Sprint 1 — moveToHold (cases 3–6)", () => {
  it("copies bytes and metadata, records one held row and deletes the live key (case 3)", async () => {
    const bytes = encoder.encode("content-bytes");
    const bucket = createFakeBucket();
    await bucket.put(LIVE, bytes, { httpMetadata: { contentType: "application/pdf" } });

    expect(await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).toBe(1);

    expect(bucket.keys).not.toContain(LIVE);
    expect(bucket.keys).toContain(HELD);
    expect(await bytesOf(bucket, HELD)).toEqual(bytes);
    expect((await bucket.head(HELD))?.httpMetadata?.contentType).toBe("application/pdf");
    expect(pending()).toEqual([
      expect.objectContaining({ id: `${D}:held:${H}`, kind: "held", r2_key: HELD }),
    ]);
  });

  it("retries after a crash before the live delete and keeps the hold clock (case 4)", async () => {
    const bytes = encoder.encode("crash-before-delete");
    const bucket = createFakeBucket();
    await bucket.put(LIVE, bytes);

    bucket.failOn(LIVE);
    await expect(moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).rejects.toThrow();
    run(
      sqlite,
      `UPDATE account_deletion_r2_pending SET created_at = '2026-01-01 00:00:00'
        WHERE deletion_id = ?1 AND kind = 'held'`,
      D,
    );

    bucket.stopFailing(LIVE);
    expect(await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).toBe(1);

    expect(bucket.keys).not.toContain(LIVE);
    const rows = pending();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: `${D}:held:${H}`, created_at: "2026-01-01 00:00:00" });
    expect(await bytesOf(bucket, HELD)).toEqual(bytes);
  });

  it("retries after the live delete without duplicating the row (case 5)", async () => {
    const bytes = encoder.encode("crash-after-delete");
    const bucket = createFakeBucket();
    await bucket.put(LIVE, bytes);
    expect(await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).toBe(1);

    expect(await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).toBe(0);

    expect(pending()).toHaveLength(1);
    expect(await bytesOf(bucket, HELD)).toEqual(bytes);
  });

  it("writes no held row when both keys are absent (case 6)", async () => {
    const bucket = createFakeBucket();

    expect(await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE)).toBe(0);

    expect(pending()).toEqual([]);
    expect(bucket.keys).toEqual([]);
  });
});

describe("EBATT-909 Sprint 1 — referenceCount (case 7)", () => {
  it("counts by sha256, by r2_key, matching both once, including another account", async () => {
    expect(await referenceCount(db, H)).toBe(0);

    run(sqlite, `UPDATE doc_versions SET sha256 = ?1 WHERE id = 'dv_o_ad'`, H);
    expect(await referenceCount(db, H)).toBe(1);

    run(
      sqlite,
      `INSERT INTO doc_versions
         (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_hold_extra', 'dr_o_ad', 2, ?1, ?2, 10, 'extra.pdf', 'pdf', ?3)`,
      "b".repeat(64), LIVE, OTHER,
    );
    expect(await referenceCount(db, H)).toBe(2);

    run(sqlite, `UPDATE doc_versions SET r2_key = ?1 WHERE id = 'dv_o_ad'`, LIVE);
    expect(await referenceCount(db, H)).toBe(2);
  });
});

describe("EBATT-909 Sprint 1 — releaseHeld (cases 8–11)", () => {
  it("restores an object whose reference reappeared and logs one line (case 8)", async () => {
    const bytes = encoder.encode("raced-upload-bytes");
    const bucket = createFakeBucket();
    await bucket.put(LIVE, bytes);
    await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE);
    reference();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await releaseHeld(db, bucket, D, "PROJECT_DOCS", HELD)).toBe(1);

    expect(await bytesOf(bucket, LIVE)).toEqual(bytes);
    expect(bucket.keys).not.toContain(HELD);
    expect(pending()).toEqual([]);
    const restored = logs(spy, "account_deletion_object_restored");
    expect(restored).toHaveLength(1);
    expect(restored[0]).not.toContain(H);
    expect(restored[0]).not.toContain("@");
  });

  it("discards a held copy with no reference and logs nothing (case 9)", async () => {
    const bucket = createFakeBucket();
    await bucket.put(LIVE, encoder.encode("unreferenced"));
    await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await releaseHeld(db, bucket, D, "PROJECT_DOCS", HELD)).toBe(1);

    expect(bucket.keys).toEqual([]);
    expect(pending()).toEqual([]);
    expect(logs(spy, "account_deletion_object_restored")).toHaveLength(0);
    expect(logs(spy, "account_deletion_object_hold_missing")).toHaveLength(0);
  });

  it("keeps the uploader's live bytes when a reference exists and the live key is present (case 10)", async () => {
    const bucket = createFakeBucket();
    await bucket.put(LIVE, encoder.encode("held-copy"));
    await moveToHold(db, bucket, D, "PROJECT_DOCS", LIVE);
    const uploaderBytes = encoder.encode("uploader-bytes");
    await bucket.put(LIVE, uploaderBytes);
    reference();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await releaseHeld(db, bucket, D, "PROJECT_DOCS", HELD)).toBe(1);

    expect(await bytesOf(bucket, LIVE)).toEqual(uploaderBytes);
    expect(bucket.keys).not.toContain(HELD);
    expect(pending()).toEqual([]);
    expect(spy.mock.calls).toHaveLength(0);
  });

  it("logs one hold_missing line when a reference exists but both copies are gone (case 11)", async () => {
    insertPending(D, `${D}:held:${H}`, HELD, "held");
    reference();
    const bucket = createFakeBucket();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await releaseHeld(db, bucket, D, "PROJECT_DOCS", HELD)).toBe(0);

    expect(pending()).toEqual([]);
    const missing = logs(spy, "account_deletion_object_hold_missing");
    expect(missing).toHaveLength(1);
    expect(missing[0]).not.toContain(H);
    expect(missing[0]).not.toContain("@");
  });
});

describe("EBATT-909 Sprint 1 — the held lane allowlist (case 12)", () => {
  const shipped: Array<{ bucket: string; kind: string; r2_key: string }> = [
    { bucket: "PROJECT_DOCS", kind: "content", r2_key: LIVE },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: `project-docs/${SUBJECT}/a.pdf` },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "interview-artefacts/resp_x/art_x" },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "closeout/pc_x/job.zip" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "staging/dr_x/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "packages/pc_x/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "drawing-inputs/pc_x/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "closeout/pc_x/" },
    { bucket: "DATASHEET_STORAGE", kind: "key", r2_key: `user-datasheets/${SUBJECT}/a.pdf` },
    { bucket: "WORKFLOW_OUTPUTS", kind: "key", r2_key: "simulations/sim.json.gz" },
    { bucket: "WORKFLOW_OUTPUTS", kind: "prefix", r2_key: "workflow-outputs/pw_x/" },
  ];

  it("still accepts the eleven shipped lanes on the two-argument call", () => {
    for (const lane of shipped) expect(() => assertLaneShape(lane, SUBJECT)).not.toThrow();
  });

  it("accepts held only under this deletion's exact key shape", () => {
    expect(() =>
      assertLaneShape({ bucket: "PROJECT_DOCS", kind: "held", r2_key: HELD }, SUBJECT, D),
    ).not.toThrow();
  });

  const refusedHeld: Array<{ label: string; key: string; deletionId?: string; bucket?: string }> = [
    { label: "another deletion id", key: `held-content/other/${H}`, deletionId: D },
    { label: "no deletion id (two-argument call)", key: HELD, deletionId: undefined },
    { label: "uppercase hash", key: `held-content/${D}/${"A".repeat(64)}`, deletionId: D },
    { label: "short hash", key: `held-content/${D}/${"a".repeat(63)}`, deletionId: D },
    { label: "DATASHEET_STORAGE", key: HELD, deletionId: D, bucket: "DATASHEET_STORAGE" },
    { label: "WORKFLOW_OUTPUTS", key: HELD, deletionId: D, bucket: "WORKFLOW_OUTPUTS" },
  ];

  for (const item of refusedHeld) {
    it(`refuses held for ${item.label}`, () => {
      const row = { bucket: item.bucket ?? "PROJECT_DOCS", kind: "held", r2_key: item.key };
      // `deletionId: undefined` is the shipped two-argument call AR_S1's preview makes.
      if (item.deletionId === undefined) {
        expect(() => assertLaneShape(row, SUBJECT)).toThrow("key_shape_refused");
      } else {
        expect(() => assertLaneShape(row, SUBJECT, item.deletionId)).toThrow("key_shape_refused");
      }
    });
  }
});
