/**
 * EBATT-900 AD_S3 Sprint 2 — the R2 sweep service (spec §5 Sprint 2 cases 1–7 and
 * amendments A4/A5/A6). The migrations-built fixture supplies the real schema with
 * foreign keys ON; pending rows are written directly and the R2 boundary is the
 * `fake-bucket.ts` double.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { assertLaneShape } from "../r2-lanes";
import { pendingCount, sweepDeletion } from "../r2-sweep";
import { TARGET, openDeletionFixture } from "./fixture";
import { run } from "./schema";
import { createFakeBucket } from "./fake-bucket";

const D = "ad_sweep";
const SUBJECT = TARGET;
const H = "a".repeat(64);
const COUNTS = '{"totals":{"delete":0,"scrub":0,"keep":0},"tables":[]}';

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  insertDeletion(D, "d1_done", SUBJECT);
}, 60000);

afterEach(() => {
  vi.restoreAllMocks();
  sqlite?.close();
});

function insertDeletion(
  id: string, status: string, subject: string = SUBJECT, subjectKind = "user",
): void {
  run(
    sqlite,
    `INSERT INTO account_deletions
       (id, subject_kind, subject_id, operator_user_id, status, counts_json,
        previewed_at, executed_at)
     VALUES (?1, ?2, ?3, 'op_ad_sweep', ?4, ?5, '2026-12-05T00:00:00Z', ?6)`,
    id, subjectKind, subject, status, COUNTS,
    status === "d1_done" || status === "complete" ? "2026-12-05T00:00:00Z" : null,
  );
}

function insertPending(
  id: string, bucket: string, key: string, kind: string, deletionId = D,
): void {
  run(
    sqlite,
    `INSERT INTO account_deletion_r2_pending (id, deletion_id, bucket, r2_key, kind)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
    id, deletionId, bucket, key, kind,
  );
}

type ArgReader = {
  all(...values: unknown[]): Array<Record<string, unknown>>;
};

const read = (sql: string, ...args: unknown[]): Array<Record<string, unknown>> =>
  (sqlite.prepare(sql) as unknown as ArgReader).all(...args).map((item) => ({ ...item }));

const pending = (deletionId = D): Array<Record<string, unknown>> =>
  read(
    "SELECT id, bucket, r2_key, kind, attempts, last_error FROM account_deletion_r2_pending WHERE deletion_id = ?1 ORDER BY id",
    deletionId,
  );

const deletion = (id = D): Record<string, unknown> | undefined =>
  read("SELECT status, completed_at FROM account_deletions WHERE id = ?1", id)[0];

/** Ages this deletion's held rows past the 15-minute hold, so the due filter selects them. */
const ageHeld = (deletionId = D): void => {
  run(
    sqlite,
    `UPDATE account_deletion_r2_pending
       SET created_at = datetime('now','-16 minutes')
     WHERE deletion_id = ?1 AND kind = 'held'`,
    deletionId,
  );
};

describe("EBATT-900 Sprint 2 — sweepOne resolves one row", () => {
  it("deletes a key row that exists and removes the row (case 1)", async () => {
    const key = `project-docs/${SUBJECT}/doc.pdf`;
    const bucket = createFakeBucket([key]);
    insertPending(`${D}:key`, "PROJECT_DOCS", key, "key");

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(bucket.keys).not.toContain(key);
    expect(pending()).toEqual([]);
    expect(deletion()?.status).toBe("complete");
    expect(deletion()?.completed_at).not.toBeNull();
  }, 60000);

  it("moves an unshared content object to the hold instead of deleting it (case 1)", async () => {
    const key = `objects/${H}`;
    const held = `held-content/${D}/${H}`;
    const bytes = new TextEncoder().encode("ad-sweep-content-bytes");
    const bucket = createFakeBucket();
    await bucket.put(key, bytes);
    insertPending(`${D}:content`, "PROJECT_DOCS", key, "content");

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 1, r2Pending: 1 },
    });
    expect(bucket.keys).not.toContain(key);
    expect(bucket.keys).toContain(held);
    const copy = await bucket.get(held);
    if (copy === null) throw new Error("held copy missing");
    expect(new Uint8Array(await copy.arrayBuffer())).toEqual(bytes);
    const queue = pending();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ id: `${D}:held:${H}`, kind: "held", r2_key: held });
  }, 60000);

  it("does not release a not-yet-due held row on an immediate repeat (case 3)", async () => {
    const key = `objects/${H}`;
    const held = `held-content/${D}/${H}`;
    const bucket = createFakeBucket();
    await bucket.put(key, new TextEncoder().encode("repeat-bytes"));
    insertPending(`${D}:content`, "PROJECT_DOCS", key, "content");
    await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    const again = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(again).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 0, r2Pending: 1 },
    });
    expect(bucket.keys).toContain(held);
    expect(pending()).toHaveLength(1);
  }, 60000);

  it("restores a raced content object from the hold once due (case 4)", async () => {
    const key = `objects/${H}`;
    const held = `held-content/${D}/${H}`;
    const bytes = new TextEncoder().encode("raced-content-bytes");
    const bucket = createFakeBucket();
    await bucket.put(key, bytes);
    insertPending(`${D}:content`, "PROJECT_DOCS", key, "content");
    await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    // The uploader skipped its PUT during the hold and recorded its version later.
    run(
      sqlite,
      `UPDATE doc_versions SET sha256 = ?1, r2_key = ?2 WHERE id = 'dv_o_ad'`,
      H, key,
    );
    ageHeld();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(bucket.keys).not.toContain(held);
    expect(bucket.keys).toContain(key);
    const restored = await bucket.get(key);
    if (restored === null) throw new Error("objects/<h> was not restored");
    expect(new Uint8Array(await restored.arrayBuffer())).toEqual(bytes);
    expect(pending()).toEqual([]);
    const lines = spy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("account_deletion_object_restored"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("@");
    expect(lines[0]).not.toContain(H);
  }, 60000);

  it("discards a due held row with no reference and logs nothing (case 5)", async () => {
    const key = `objects/${H}`;
    const held = `held-content/${D}/${H}`;
    const bucket = createFakeBucket();
    await bucket.put(key, new TextEncoder().encode("discard-bytes"));
    insertPending(`${D}:content`, "PROJECT_DOCS", key, "content");
    await sweepDeletion(db, D, { PROJECT_DOCS: bucket });
    ageHeld();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(bucket.keys).not.toContain(held);
    expect(bucket.keys).not.toContain(key);
    expect(pending()).toEqual([]);
    const events = spy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) =>
        line.includes("account_deletion_object_restored") ||
        line.includes("account_deletion_object_hold_missing"));
    expect(events).toHaveLength(0);
  }, 60000);

  it("refuses a forged cross-deletion held row and touches no R2 key (case 6)", async () => {
    const forged = `held-content/other/${H}`;
    const realHeld = `held-content/${D}/${H}`;
    const bucket = createFakeBucket();
    await bucket.put(realHeld, new TextEncoder().encode("real-held-bytes"));
    run(
      sqlite,
      `INSERT INTO account_deletion_r2_pending
         (id, deletion_id, bucket, r2_key, kind, created_at)
       VALUES (?1, ?2, 'PROJECT_DOCS', ?3, 'held', datetime('now','-16 minutes'))`,
      `${D}:forged`, D, forged,
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 0, r2Pending: 1 },
    });
    expect(pending()).toEqual([
      expect.objectContaining({
        id: `${D}:forged`, attempts: 1, last_error: "key_shape_refused",
      }),
    ]);
    expect(bucket.keys).toContain(realHeld);
  }, 60000);

  it("keeps a shared content object, removes the row and completes (case 3)", async () => {
    const key = `objects/${H}`;
    run(
      sqlite,
      `UPDATE doc_versions SET sha256 = ?1, r2_key = ?2 WHERE id = 'dv_o_ad'`,
      H, key,
    );
    const bucket = createFakeBucket([key]);
    insertPending(`${D}:content`, "PROJECT_DOCS", key, "content");

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 0, r2Pending: 0 },
    });
    expect(bucket.keys).toContain(key);
    expect(pending()).toEqual([]);
  }, 60000);

  it("deletes every object under a prefix and removes an empty prefix too (case 4)", async () => {
    const bucket = createFakeBucket([
      "packages/pc_ad_sealed/a.zip", "packages/pc_ad_sealed/b.zip",
    ]);
    insertPending(`${D}:prefix`, "PROJECT_DOCS", "packages/pc_ad_sealed/", "prefix");
    insertPending(`${D}:empty`, "PROJECT_DOCS", "drawing-inputs/pc_ad_sealed/", "prefix");

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 2, r2Pending: 0 },
    });
    expect(bucket.keys).toEqual([]);
    expect(pending()).toEqual([]);
  }, 60000);

  it("pages a prefix larger than one list page without skipping objects (case 4b)", async () => {
    const keys = Array.from({ length: 150 }, (_, index) =>
      `packages/pc_ad_sealed/f${String(index).padStart(3, "0")}.zip`);
    const bucket = createFakeBucket(keys);
    insertPending(`${D}:big-prefix`, "PROJECT_DOCS", "packages/pc_ad_sealed/", "prefix");

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 150, r2Pending: 0 },
    });
    expect(bucket.keys).toEqual([]);
    expect(pending()).toEqual([]);
  }, 60000);

  it("leaves a missing binding pending, processes the rest, then completes on retry (case 5)", async () => {
    const key = `project-docs/${SUBJECT}/later.pdf`;
    const simulation = "simulations/sim_ad_sweep.json.gz";
    const unavailable = createFakeBucket([key]);
    const workflow = createFakeBucket([simulation]);
    insertPending(`${D}:unbound`, "PROJECT_DOCS", key, "key");
    insertPending(`${D}:bound`, "WORKFLOW_OUTPUTS", simulation, "key");

    const first = await sweepDeletion(db, D, { WORKFLOW_OUTPUTS: workflow });

    expect(first).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 1, r2Pending: 1 },
    });
    const left = pending();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      id: `${D}:unbound`, attempts: 1, last_error: "r2_bucket_not_bound",
    });
    expect(workflow.keys).toEqual([]);

    const second = await sweepDeletion(db, D, {
      PROJECT_DOCS: unavailable, WORKFLOW_OUTPUTS: workflow,
    });

    expect(second).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(unavailable.keys).toEqual([]);
    expect(pending()).toEqual([]);
    expect(deletion()?.completed_at).not.toBeNull();
  }, 60000);
});

describe("EBATT-900 Sprint 2 — sweepDeletion outcomes", () => {
  it("answers not_found, not_executed and idempotent complete (case 6)", async () => {
    expect(await sweepDeletion(db, "ad_missing", {})).toEqual({ kind: "not_found" });

    insertDeletion("ad_manufacturer", "d1_done", SUBJECT, "manufacturer_user");
    expect(await sweepDeletion(db, "ad_manufacturer", {})).toEqual({ kind: "not_found" });

    insertDeletion("ad_previewed", "previewed");
    expect(await sweepDeletion(db, "ad_previewed", {})).toEqual({ kind: "not_executed" });

    insertDeletion("ad_refused", "refused");
    expect(await sweepDeletion(db, "ad_refused", {})).toEqual({ kind: "not_executed" });

    const key = `project-docs/${SUBJECT}/once.pdf`;
    const bucket = createFakeBucket([key]);
    insertPending(`${D}:once`, "PROJECT_DOCS", key, "key");
    await sweepDeletion(db, D, { PROJECT_DOCS: bucket });
    const before = { deletion: { ...deletion() }, pending: pending() };

    const again = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(again).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 0, r2Pending: 0 },
    });
    expect({ deletion: { ...deletion() }, pending: pending() }).toEqual(before);
    expect(await pendingCount(db, D)).toBe(0);
  }, 60000);

});

describe("EBATT-900 Sprint 2 — A4 lane allowlist", () => {
  const allowed: Array<{ bucket: string; kind: string; r2_key: string }> = [
    { bucket: "PROJECT_DOCS", kind: "content", r2_key: `objects/${H}` },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: `project-docs/${SUBJECT}/a.pdf` },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "interview-artefacts/resp_x/art_x" },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "closeout/pc_x/job.zip" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: `staging/dr_x/` },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "packages/pc_x/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "drawing-inputs/pc_x/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "closeout/pc_x/" },
    { bucket: "DATASHEET_STORAGE", kind: "key", r2_key: `user-datasheets/${SUBJECT}/a.pdf` },
    { bucket: "WORKFLOW_OUTPUTS", kind: "key", r2_key: "simulations/sim.json.gz" },
    { bucket: "WORKFLOW_OUTPUTS", kind: "prefix", r2_key: "workflow-outputs/pw_x/" },
  ];

  for (const lane of allowed) {
    it(`allows ${lane.bucket} ${lane.kind} ${lane.r2_key}`, () => {
      expect(() => assertLaneShape(lane, SUBJECT)).not.toThrow();
    });
  }

  const refused: Array<{ bucket: string; kind: string; r2_key: string }> = [
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "packages/pc_other/1.zip" },
    { bucket: "PROJECT_DOCS", kind: "key", r2_key: "r2/ad/dv" },
    { bucket: "PROJECT_DOCS", kind: "content", r2_key: `objects/${"A".repeat(64)}` },
    { bucket: "PROJECT_DOCS", kind: "content", r2_key: `objects/${"a".repeat(63)}` },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "staging/a/b/" },
    { bucket: "PROJECT_DOCS", kind: "prefix", r2_key: "staging/" },
    { bucket: "DATASHEET_STORAGE", kind: "key", r2_key: "user-datasheets/other/a.pdf" },
    { bucket: "WORKFLOW_OUTPUTS", kind: "prefix", r2_key: "workflow-outputs/" },
    { bucket: "PROJECT_DOCS_UNKNOWN", kind: "key", r2_key: `project-docs/${SUBJECT}/a.pdf` },
  ];

  for (const lane of refused) {
    it(`refuses ${lane.bucket} ${lane.kind} ${lane.r2_key}`, () => {
      expect(() => assertLaneShape(lane, SUBJECT)).toThrow("key_shape_refused");
    });
  }

  it("does not delete a seeded packages/pc_other/1.zip key row (A4 unit case)", async () => {
    const key = "packages/pc_other/1.zip";
    const good = `project-docs/${SUBJECT}/good.pdf`;
    const bucket = createFakeBucket([key, good]);
    insertPending(`${D}:refused`, "PROJECT_DOCS", key, "key");
    insertPending(`${D}:good`, "PROJECT_DOCS", good, "key");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 1, r2Pending: 1 },
    });
    expect(bucket.keys).toContain(key);
    expect(bucket.keys).not.toContain(good);
    expect(pending()).toEqual([
      expect.objectContaining({
        id: `${D}:refused`, attempts: 1, last_error: "key_shape_refused",
      }),
    ]);
  }, 60000);
});

describe("EBATT-900 Sprint 2 — A5 bounded rows", () => {
  it("sweeps 50 of 60 key rows, then the remaining 10 (A5)", async () => {
    const keys = Array.from({ length: 60 }, (_, index) =>
      `project-docs/${SUBJECT}/k${String(index).padStart(2, "0")}.pdf`);
    keys.forEach((key, index) => insertPending(`${D}:k${index}`, "PROJECT_DOCS", key, "key"));
    const bucket = createFakeBucket(keys);

    const first = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(first).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 50, r2Pending: 10 },
    });
    expect(await pendingCount(db, D)).toBe(10);

    const second = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(second).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 10, r2Pending: 0 },
    });
    expect(bucket.keys).toEqual([]);
    expect(await pendingCount(db, D)).toBe(0);
  }, 60000);
});

describe("EBATT-900 Sprint 2 — A6 unknown kind", () => {
  it("refuses an unknown kind and leaves the row pending (A6)", async () => {
    const key = `project-docs/${SUBJECT}/weird.pdf`;
    const bucket = createFakeBucket([key]);
    insertPending(`${D}:weird`, "PROJECT_DOCS", key, "weird");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 0, r2Pending: 1 },
    });
    expect(bucket.keys).toContain(key);
    expect(pending()).toEqual([
      expect.objectContaining({
        id: `${D}:weird`, attempts: 1, last_error: "unknown_kind",
      }),
    ]);
  }, 60000);
});

describe("EBATT-909 Sprint 1 — the held lane and its dispatch", () => {
  const heldKey = `held-content/${D}/${H}`;

  it("accepts held under this deletion and refuses every other shape", () => {
    const row = (bucket: string, key: string) => ({ bucket, kind: "held", r2_key: key });

    expect(() => assertLaneShape(row("PROJECT_DOCS", heldKey), SUBJECT, D)).not.toThrow();
    expect(() =>
      assertLaneShape(row("PROJECT_DOCS", `held-content/other/${H}`), SUBJECT, D),
    ).toThrow("key_shape_refused");
    // The two-argument call (AR_S1's preview) must refuse a held row rather than admit it.
    expect(() => assertLaneShape(row("PROJECT_DOCS", heldKey), SUBJECT))
      .toThrow("key_shape_refused");
    expect(() =>
      assertLaneShape(row("PROJECT_DOCS", `held-content/${D}/${"A".repeat(64)}`), SUBJECT, D),
    ).toThrow("key_shape_refused");
    expect(() => assertLaneShape(row("DATASHEET_STORAGE", heldKey), SUBJECT, D))
      .toThrow("key_shape_refused");
    expect(() => assertLaneShape(row("WORKFLOW_OUTPUTS", heldKey), SUBJECT, D))
      .toThrow("key_shape_refused");
  });

  it("dispatches a held row to releaseHeld and restores the live object (case 13)", async () => {
    const bytes = new TextEncoder().encode("held-bytes");
    const liveKey = `objects/${H}`;
    const bucket = createFakeBucket();
    await bucket.put(heldKey, bytes);
    run(
      sqlite,
      `INSERT INTO account_deletion_r2_pending
         (id, deletion_id, bucket, r2_key, kind, created_at)
       VALUES (?1, ?2, 'PROJECT_DOCS', ?3, 'held', datetime('now','-16 minutes'))`,
      `${D}:held:${H}`, D, heldKey,
    );
    run(
      sqlite,
      `UPDATE doc_versions SET sha256 = ?1, r2_key = ?2 WHERE id = 'dv_o_ad'`,
      H, liveKey,
    );
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const out = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });

    expect(out).toEqual({
      kind: "done", result: { status: "complete", r2Deleted: 1, r2Pending: 0 },
    });
    expect(bucket.keys).toContain(liveKey);
    expect(bucket.keys).not.toContain(heldKey);
    const restored = await bucket.get(liveKey);
    if (restored === null) throw new Error("objects/<h> was not restored");
    expect(new Uint8Array(await restored.arrayBuffer())).toEqual(bytes);
    expect(pending()).toEqual([]);
    const restoredLines = spy.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("account_deletion_object_restored"));
    expect(restoredLines).toHaveLength(1);
  }, 60000);
});

describe("EBATT-985 — fewest attempts first (#2974)", () => {
  it("rotates 50 permanently failing low-id rows behind a good row (#2974)", async () => {
    const goodKey = `project-docs/${SUBJECT}/sweep-order-good.pdf`;
    const bucket = createFakeBucket([goodKey]);
    for (let i = 0; i < 50; i += 1) {
      const nn = String(i).padStart(2, "0");
      insertPending(`${D}:f${nn}`, "PROJECT_DOCS_UNKNOWN",
        `project-docs/${SUBJECT}/fail-${nn}.pdf`, "key");
    }
    insertPending(`${D}:good`, "PROJECT_DOCS", goodKey, "key");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const first = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });
    expect(first).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 0, r2Pending: 51 },
    });
    const afterFirst = pending();
    expect(afterFirst).toHaveLength(51);
    for (const row of afterFirst.filter((r) => String(r.id).startsWith(`${D}:f`))) {
      expect(row).toMatchObject({ attempts: 1, last_error: "key_shape_refused" });
    }
    expect(afterFirst.find((r) => r.id === `${D}:good`))
      .toMatchObject({ attempts: 0, last_error: null });
    expect(bucket.keys).toContain(goodKey);

    const second = await sweepDeletion(db, D, { PROJECT_DOCS: bucket });
    expect(second).toEqual({
      kind: "done", result: { status: "d1_done", r2Deleted: 1, r2Pending: 50 },
    });
    const afterSecond = pending();
    expect(afterSecond).toHaveLength(50);
    expect(afterSecond.find((r) => r.id === `${D}:good`)).toBeUndefined();
    expect(afterSecond.filter((r) => r.attempts === 2)).toHaveLength(49);
    expect(afterSecond.find((r) => r.id === `${D}:f49`))
      .toMatchObject({ attempts: 1, last_error: "key_shape_refused" });
    expect(bucket.keys).not.toContain(goodKey);
    expect(deletion()?.status).toBe("d1_done");
    expect(deletion()?.completed_at).toBeNull();
  }, 60000);
});
