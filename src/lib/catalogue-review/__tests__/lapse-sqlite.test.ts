/**
 * EBATT-711 Sprint 5 (spec §4.6, Sprint 5 test cases 3–5; plan §60 Phase 5):
 * `buildLapseStatements` against migration 0102 on real SQLite.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AttestedValue, ReviewableTable } from "@/lib/catalogue-review/types";
import { attestedColumnNames } from "@/lib/catalogue-review/descriptors";
import { buildLapseStatements, type LapseCondition } from "@/lib/catalogue-review/lapse";
import { applyCatalogueReview } from "@/lib/catalogue-review/review-write";
import { createReviewDb, ids, rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
});

afterEach(() => {
  sqlite.db.close();
});

function attestedOf(id: string): Record<string, AttestedValue> {
  const row = rowsOf(sqlite.db, "SELECT * FROM power_components WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("power_components").map((column) => [
      column,
      (row[column] ?? null) as AttestedValue,
    ]),
  );
}

async function verify(id: string): Promise<void> {
  const outcome = await applyCatalogueReview(sqlite.d1, {
    table: "power_components",
    status: "verified",
    rows: [{ id, attested: attestedOf(id) }],
    evidence: {
      title: "RA-711 datasheet",
      documentDate: "2026-10-01",
      sourceUrl: "https://example.test/ra-711.pdf",
      documentId: null,
      sha256: null,
    },
    note: "lapse test",
    reviewer: { userId: ids.op, email: "op@example.test" },
  });
  expect(outcome.kind).toBe("reviewed");
}

function recordCount(table: ReviewableTable, id: string): number {
  return Number(
    rowsOf(sqlite.db, "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ?", table, id)[0].n,
  );
}

function rowState(id: string): Record<string, unknown> {
  return rowsOf(sqlite.db, "SELECT review_status, last_review_id FROM power_components WHERE id = ?", id)[0];
}

function productStatus(id: string): unknown {
  return rowsOf(sqlite.db, "SELECT review_status FROM products WHERE id = ?", id)[0]?.review_status;
}

function lapse(condition?: LapseCondition) {
  return sqlite.d1.batch(
    buildLapseStatements(sqlite.d1, "power_components", ids.pcA, "lapse note", condition),
  );
}

describe("buildLapseStatements", () => {
  it("lapses a verified row, its pointer and its product", async () => {
    await verify(ids.pcA);
    await lapse();

    const newest = rowsOf(
      sqlite.db,
      "SELECT * FROM catalogue_reviews WHERE spec_id = ? ORDER BY id DESC LIMIT 1",
      ids.pcA,
    )[0];
    expect(newest.action).toBe("lapse");
    expect(newest.status_before).toBe("verified");
    expect(newest.reviewer_user_id).toBeNull();
    expect(recordCount("power_components", ids.pcA)).toBe(2);

    const state = rowState(ids.pcA);
    expect(state.review_status).toBe("unreviewed");
    expect(Number(state.last_review_id)).toBe(Number(newest.id));
    expect(productStatus("prd_pc_pc-a")).toBe("unreviewed");
  });

  it("writes nothing for an unreviewed row", async () => {
    await lapse();
    expect(recordCount("power_components", ids.pcB)).toBe(0);
    expect(rowState(ids.pcB).review_status).toBe("unreviewed");
  });

  it("honours a caller condition: false writes nothing, true writes one record", async () => {
    await verify(ids.pcA);
    await lapse({ sql: "t.model_number = ?4", binds: ["not-the-model"] });
    expect(recordCount("power_components", ids.pcA)).toBe(1);
    expect(rowState(ids.pcA).review_status).toBe("verified");

    await lapse({ sql: "t.model_number = ?4", binds: ["PC-A"] });
    expect(recordCount("power_components", ids.pcA)).toBe(2);
    expect(rowState(ids.pcA).review_status).toBe("unreviewed");
  });

  it("writes exactly one lapse when run twice in a row", async () => {
    await verify(ids.pcA);
    await lapse();
    await lapse();
    const lapses = rowsOf(
      sqlite.db,
      "SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_id = ? AND action = 'lapse'",
      ids.pcA,
    )[0].n;
    expect(Number(lapses)).toBe(1);
  });

  it("adds no second record when the batch's UPDATE lapses first", async () => {
    await verify(ids.pcA);
    const before = recordCount("power_components", ids.pcA);
    const update = sqlite.d1
      .prepare("UPDATE power_components SET depth_mm = ? WHERE id = ?")
      .bind(120, ids.pcA);
    await sqlite.d1.batch([
      update,
      ...buildLapseStatements(sqlite.d1, "power_components", ids.pcA, "after the trigger"),
    ]);

    expect(recordCount("power_components", ids.pcA)).toBe(before + 1);
    const newest = rowsOf(
      sqlite.db,
      "SELECT action, note FROM catalogue_reviews WHERE spec_id = ? ORDER BY id DESC LIMIT 1",
      ids.pcA,
    )[0];
    expect(newest.action).toBe("lapse");
    expect(newest.note).toContain("An attested value changed");
    expect(rowState(ids.pcA).review_status).toBe("unreviewed");
    expect(productStatus("prd_pc_pc-a")).toBe("unreviewed");
  });
});
