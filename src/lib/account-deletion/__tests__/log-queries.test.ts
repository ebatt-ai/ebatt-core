/**
 * EBATT-889 Sprint 1 — deletion-log round-trips on real SQLite through the D1-shaped adapter.
 * Proves: a `previewed` and a `refused` row write and read back, `toLogView` leaks no email,
 * name or `subject_id`, and `listDeletions` orders by `previewed_at DESC` and honours `limit`.
 * `account_deletions` has no foreign keys, so no parent DDL is needed.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import {
  createSqliteD1,
  migrationSql,
} from "../../../__tests__/interviews/helpers/sqlite-d1";
import {
  getDeletion,
  insertDeletion,
  listDeletions,
  toLogView,
  type InsertDeletionInput,
} from "../log-queries";
import type { AccountDeletionRow, DeletionCountsPayload } from "../types";

const COUNTS: DeletionCountsPayload = {
  totals: { delete: 7, scrub: 2, keep: 1 },
  tables: [
    { table: "api_keys", outcome: "delete", rows: 7 },
    { table: "users", outcome: "scrub", rows: 2 },
    { table: "credits", outcome: "keep", rows: 1 },
  ],
};

const previewed = (id: string, previewedAt: string): InsertDeletionInput => ({
  id,
  subjectKind: "user",
  subjectId: "u_subject_secret",
  operatorUserId: "u_operator",
  status: "previewed",
  refusalCodes: null,
  tokenHash: "hash_0123456789abcdef",
  tokenExpiresAt: "2026-12-04T20:30:00Z",
  previewDigest: "digest_0123456789abcdef",
  counts: COUNTS,
  previewedAt,
});

let sqlite: SqliteDb;
let db: ReturnType<typeof createSqliteD1>["db"];

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("account-deletions"));
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-889 Sprint 1 — account deletion log queries", () => {
  it("round-trips a previewed row through insertDeletion and getDeletion", async () => {
    const input = previewed("ad_1", "2026-12-04T20:00:00Z");
    await insertDeletion(db, input);

    const row = await getDeletion(db, "ad_1");
    expect(row).not.toBeNull();
    expect(row?.id).toBe("ad_1");
    expect(row?.subject_kind).toBe("user");
    expect(row?.subject_id).toBe("u_subject_secret");
    expect(row?.operator_user_id).toBe("u_operator");
    expect(row?.status).toBe("previewed");
    expect(row?.refusal_codes).toBeNull();
    expect(row?.token_hash).toBe("hash_0123456789abcdef");
    expect(row?.token_expires_at).toBe("2026-12-04T20:30:00Z");
    expect(row?.preview_digest).toBe("digest_0123456789abcdef");
    expect(JSON.parse(row?.counts_json as string)).toEqual(COUNTS);
    expect(row?.previewed_at).toBe("2026-12-04T20:00:00Z");
    expect(row?.override_open_order).toBe(0);
    expect(row?.override_unspent_credits).toBe(0);
    expect(row?.executed_at).toBeNull();
    expect(row?.completed_at).toBeNull();
    expect(row?.created_at).toEqual(expect.any(String));
  });

  it("round-trips a refused row with a JSON code array and null token fields", async () => {
    await insertDeletion(db, {
      ...previewed("ad_2", "2026-12-04T20:05:00Z"),
      status: "refused",
      refusalCodes: ["staff", "already_deleted"],
      tokenHash: null,
      tokenExpiresAt: null,
      previewDigest: null,
    });

    const row = await getDeletion(db, "ad_2");
    expect(row?.status).toBe("refused");
    expect(JSON.parse(row?.refusal_codes as string)).toEqual(["staff", "already_deleted"]);
    expect(row?.token_hash).toBeNull();
    expect(row?.token_expires_at).toBeNull();
    expect(row?.preview_digest).toBeNull();
  });

  it("toLogView returns no email, name or subject_id and parses the three totals", async () => {
    await insertDeletion(db, previewed("ad_3", "2026-12-04T20:10:00Z"));
    const row = (await getDeletion(db, "ad_3")) as AccountDeletionRow;

    const view = toLogView(row);
    expect(Object.keys(view).sort()).toEqual([
      "completedAt",
      "counts",
      "executedAt",
      "id",
      "operatorUserId",
      "overrides",
      "previewedAt",
      "status",
      "subjectKind",
    ]);
    expect(view.counts).toEqual({ delete: 7, scrub: 2, keep: 1 });
    expect(view.overrides).toEqual({ openOrder: false, unspentCredits: false });
    expect(JSON.stringify(view)).not.toContain("u_subject_secret");
    expect(JSON.stringify(view)).not.toContain("hash_0123456789abcdef");
    expect(view).not.toHaveProperty("subject_id");
  });

  it("maps the two override integers to booleans", async () => {
    await insertDeletion(db, previewed("ad_4", "2026-12-04T20:15:00Z"));
    sqlite.exec(
      "UPDATE account_deletions SET override_open_order = 1 WHERE id = 'ad_4'",
    );

    const row = (await getDeletion(db, "ad_4")) as AccountDeletionRow;
    expect(toLogView(row).overrides).toEqual({ openOrder: true, unspentCredits: false });
  });

  it("listDeletions orders by previewed_at descending and honours limit", async () => {
    await insertDeletion(db, previewed("ad_early", "2026-12-04T20:00:00Z"));
    await insertDeletion(db, previewed("ad_late", "2026-12-04T20:20:00Z"));
    await insertDeletion(db, previewed("ad_mid", "2026-12-04T20:10:00Z"));

    const all = await listDeletions(db);
    expect(all.map((view) => view.id)).toEqual(["ad_late", "ad_mid", "ad_early"]);

    const limited = await listDeletions(db, 2);
    expect(limited.map((view) => view.id)).toEqual(["ad_late", "ad_mid"]);
  });

  it("returns null for an absent id and an empty list on an empty table", async () => {
    expect(await getDeletion(db, "absent")).toBeNull();
    expect(await listDeletions(db)).toEqual([]);
  });
});
