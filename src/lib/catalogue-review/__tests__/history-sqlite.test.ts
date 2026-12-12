/**
 * EBATT-711 Sprint 5 (spec §4.6, Sprint 5 test cases 1–2; plan §60 Phase 4):
 * `getReviewHistory` against migration 0102 on real SQLite.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AttestedValue } from "@/lib/catalogue-review/types";
import { attestedColumnNames } from "@/lib/catalogue-review/descriptors";
import { getReviewHistory } from "@/lib/catalogue-review/history";
import { applyCatalogueReview } from "@/lib/catalogue-review/review-write";
import { createReviewDb, ids, rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";

let sqlite: ReturnType<typeof createReviewDb>;

beforeEach(() => {
  sqlite = createReviewDb();
});

afterEach(() => {
  sqlite.db.close();
});

/** The attested values a caller was shown: the row's own columns, as SQLite returns them. */
function attestedOf(id: string): Record<string, AttestedValue> {
  const row = rowsOf(sqlite.db, "SELECT * FROM power_components WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("power_components").map((column) => [
      column,
      (row[column] ?? null) as AttestedValue,
    ]),
  );
}

/** Verify one component through the shipped write path; returns the attested values it attested. */
async function verify(id: string): Promise<Record<string, AttestedValue>> {
  const attested = attestedOf(id);
  const outcome = await applyCatalogueReview(sqlite.d1, {
    table: "power_components",
    status: "verified",
    rows: [{ id, attested }],
    evidence: {
      title: "RA-711 datasheet",
      documentDate: "2026-10-01",
      sourceUrl: "https://example.test/ra-711.pdf",
      documentId: null,
      sha256: null,
    },
    note: "history test",
    reviewer: { userId: ids.op, email: "op@example.test" },
  });
  expect(outcome.kind).toBe("reviewed");
  return attested;
}

describe("getReviewHistory", () => {
  it("returns a review and its lapse newest first, with the current row state", async () => {
    const attested = await verify(ids.pcA);
    sqlite.db.exec("UPDATE power_components SET depth_mm = 120 WHERE id = 'pc-a'");

    const history = await getReviewHistory(sqlite.d1, "power_components", ids.pcA);

    expect(history.table).toBe("power_components");
    expect(history.id).toBe(ids.pcA);
    expect(history.records).toHaveLength(2);
    const [lapse, review] = history.records;
    expect(lapse.action).toBe("lapse");
    expect(lapse.statusBefore).toBe("verified");
    expect(lapse.statusAfter).toBe("unreviewed");
    expect(lapse.reviewer).toBeNull();
    expect(lapse.attested).toBeNull();
    expect(review.action).toBe("review");
    expect(review.evidence.title).toBe("RA-711 datasheet");
    expect(review.evidence.documentDate).toBe("2026-10-01");
    expect(review.evidence.sourceUrl).toBe("https://example.test/ra-711.pdf");
    expect(review.reviewer?.userId).toBe(ids.op);
    expect(review.attested).toEqual(attested);

    expect(history.current?.name).toBe("Component A");
    expect(history.current?.reviewStatus).toBe("unreviewed");
    expect(history.current?.lastReviewId).toBe(lapse.id);
    expect(history.current?.attested.depth_mm).toBe(120);
  });

  it("returns current: null and no records for an unknown id", async () => {
    const history = await getReviewHistory(sqlite.d1, "power_components", "pc-missing");
    expect(history.current).toBeNull();
    expect(history.records).toEqual([]);
  });

  it("returns at most 100 records, newest first", async () => {
    const insert = (index: number): string =>
      "INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note) " +
      `VALUES ('power_components', 'pc-b', 'lapse', 'unreviewed', 'unreviewed', 'bulk ${index}')`;
    sqlite.db.exec(Array.from({ length: 101 }, (_, index) => `${insert(index)};`).join("\n"));

    const history = await getReviewHistory(sqlite.d1, "power_components", ids.pcB);
    const newest = rowsOf(
      sqlite.db,
      "SELECT MAX(id) AS id FROM catalogue_reviews WHERE spec_id = 'pc-b'",
    )[0].id;

    expect(history.records).toHaveLength(100);
    expect(history.records[0].id).toBe(Number(newest));
    expect(history.records[0].note).toBe("bulk 100");
  });
});
