/**
 * EBATT-711 Sprint 3 (spec Sprint 3 cases 2–12; plan §32 Phase 5): `applyCatalogueReview` on real
 * SQLite through ../review-sqlite-harness (migration 0102 applied, transactional batch adapter).
 *
 * The harness adapter reports `meta.changes: 0` inside a batch result while workerd D1 inflates it
 * through the 0102 triggers (EBATT-676); the outcome reads only `RETURNING id` rows, so both agree.
 * Error text is asserted by substring, row state by SELECT — never by `meta.changes`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { canonicalAttestedJson, sha256Hex } from "../attested";
import { attestedColumnNames } from "../descriptors";
import { applyCatalogueReview, type CatalogueReviewInput, type CatalogueReviewOutcome } from "../review-write";
import type { AttestedValue } from "../types";
import { createReviewDb, ids, rowsOf } from "./review-sqlite-harness";

type Row = Record<string, unknown>;
type Table = "power_components" | "cabinets";

const PRODUCT = { pcA: "prd_pc_pc-a", pcB: "prd_pc_pc-b", pcPb: "prd_pc_pc-pb" } as const;

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
});

afterEach(() => {
  db.close();
});

function run(sql: string, ...args: unknown[]): void {
  const statement = db.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown };
  statement.run(...args);
}

function count(sql: string, ...args: unknown[]): number {
  return Number(rowsOf(db, sql, ...args)[0].n);
}

/** The values a caller was shown: the row's own attested columns, read as SQLite returns them. */
function attestedOf(table: Table, id: string): Record<string, AttestedValue> {
  const row = rowsOf(db, `SELECT * FROM ${table} WHERE id = ?`, id)[0];
  return Object.fromEntries(
    attestedColumnNames(table).map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

function input(overrides: Partial<CatalogueReviewInput> = {}): CatalogueReviewInput {
  return {
    table: "power_components",
    status: "verified",
    rows: [{ id: ids.pcA, attested: attestedOf("power_components", ids.pcA) }],
    evidence: {
      documentId: null,
      title: "RA-711 datasheet",
      documentDate: "2026-10-01",
      sourceUrl: "https://example.test/ra-711.pdf",
      sha256: null,
    },
    note: "test",
    reviewer: { userId: ids.op, email: "op@example.test" },
    ...overrides,
  };
}

function reviewed(outcome: CatalogueReviewOutcome): { id: string; reviewId: number }[] {
  expect(outcome.kind).toBe("reviewed");
  if (outcome.kind !== "reviewed") throw new Error(`expected reviewed, got ${outcome.kind}`);
  return outcome.reviewed;
}

function row(table: Table, id: string): Row {
  return rowsOf(db, `SELECT * FROM ${table} WHERE id = ?`, id)[0];
}

function productOf(id: string): Row | undefined {
  return rowsOf(db, "SELECT * FROM products WHERE id = ?", id)[0];
}

function reviewCount(table: Table, id: string, action?: string): number {
  return action
    ? count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ? AND action = ?", table, id, action)
    : count("SELECT COUNT(*) AS n FROM catalogue_reviews WHERE spec_table = ? AND spec_id = ?", table, id);
}

function record(reviewId: number): Row {
  return rowsOf(db, "SELECT * FROM catalogue_reviews WHERE id = ?", reviewId)[0];
}

function insertDocument(id: string, title: string | null, issuedDate: string | null, sourceUrl: string, sha: string | null): void {
  run(
    `INSERT INTO product_documents (id, document_type, title, issued_date, source_url, sha256, visibility)
     VALUES (?, 'datasheet', ?, ?, ?, ?, 'public')`,
    id, title, issuedDate, sourceUrl, sha,
  );
}

describe("applyCatalogueReview (real SQLite, migration 0102 applied)", () => {
  it("case 2: verifies one component — record, row raise and product", async () => {
    const attested = attestedOf("power_components", ids.pcA);
    const outcome = reviewed(await applyCatalogueReview(d1, input()));

    expect(outcome).toHaveLength(1);
    expect(outcome[0].id).toBe(ids.pcA);
    const reviewId = outcome[0].reviewId;

    const component = row("power_components", ids.pcA);
    expect(component.review_status).toBe("verified");
    expect(component.last_review_id).toBe(reviewId);

    const stored = record(reviewId);
    expect(stored.reviewer_user_id).toBe(ids.op);
    expect(stored.reviewer_email).toBe("op@example.test");
    expect(stored.status_before).toBe("unreviewed");
    expect(stored.status_after).toBe("verified");
    expect(stored.attested_json).toBe(canonicalAttestedJson("power_components", attested));
    expect(stored.attested_sha256).toBe(await sha256Hex(stored.attested_json as string));
    expect(stored.evidence_title).toBe("RA-711 datasheet");
    expect(stored.evidence_document_date).toBe("2026-10-01");
    expect(stored.evidence_source_url).toBe("https://example.test/ra-711.pdf");

    const product = productOf(PRODUCT.pcA);
    expect(product).toBeDefined();
    expect(product?.review_status).toBe("verified");
    expect(product?.trust_tier).toBe("T1");
  });

  it("case 3: two cabinets in one request", async () => {
    run("INSERT INTO cabinets (id, name, category, width_mm, height_mm, depth_mm) VALUES ('cab-b','Cabinet B','telecom',600,600,400)");
    const rows = [ids.cabA, "cab-b"].map((id) => ({ id, attested: attestedOf("cabinets", id) }));
    const outcome = reviewed(await applyCatalogueReview(d1, input({
      table: "cabinets",
      status: "verified",
      rows,
      evidence: { documentId: null, title: "Cabinet datasheet", documentDate: "2026-10-02", sourceUrl: "https://example.test/cab.pdf", sha256: null },
    })));

    expect(outcome).toHaveLength(2);
    for (const reviewedRow of outcome) {
      expect(reviewCount("cabinets", reviewedRow.id)).toBe(1);
      const cabinet = row("cabinets", reviewedRow.id);
      expect(cabinet.review_status).toBe("verified");
      expect(cabinet.last_review_id).toBe(reviewedRow.reviewId);
      expect(productOf(`prd_cab_${reviewedRow.id}`)?.review_status).toBe("verified");
    }
  });

  it("case 4: a document id copies the stored evidence; the request fills only a stored NULL", async () => {
    insertDocument("pdoc-711-a", "Stored datasheet title", "2026-09-15", "https://docs.example.test/stored.pdf", "stored-hash");
    const first = reviewed(await applyCatalogueReview(d1, input({
      evidence: {
        documentId: "pdoc-711-a",
        title: "Request title is ignored",
        documentDate: "2026-10-01",
        sourceUrl: "https://request.example.test/ignored.pdf",
        sha256: "request-hash",
      },
    })))[0];
    const stored = record(first.reviewId);
    expect(stored.evidence_title).toBe("Stored datasheet title");
    expect(stored.evidence_document_date).toBe("2026-09-15");
    expect(stored.evidence_source_url).toBe("https://docs.example.test/stored.pdf");
    expect(stored.evidence_sha256).toBe("stored-hash");
    expect(stored.evidence_document_id).toBe("pdoc-711-a");

    insertDocument("pdoc-711-b", null, "2026-09-16", "https://docs.example.test/b.pdf", null);
    const second = reviewed(await applyCatalogueReview(d1, input({
      evidence: {
        documentId: "pdoc-711-b",
        title: "Request title",
        documentDate: null,
        sourceUrl: "https://request.example.test/ignored.pdf",
        sha256: "request-hash",
      },
    })))[0];
    const filled = record(second.reviewId);
    expect(filled.evidence_title).toBe("Request title");
    expect(filled.evidence_document_date).toBe("2026-09-16");
    expect(filled.evidence_source_url).toBe("https://docs.example.test/b.pdf");
    expect(filled.evidence_sha256).toBe("request-hash");
  });

  it("case 5: one stale value writes nothing, including the other row", async () => {
    const outcome = await applyCatalogueReview(d1, input({
      rows: [
        { id: ids.pcA, attested: attestedOf("power_components", ids.pcA) },
        { id: ids.pcB, attested: { ...attestedOf("power_components", ids.pcB), model_number: "WRONG-MODEL" } },
      ],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(count("SELECT COUNT(*) AS n FROM catalogue_reviews")).toBe(0);
    expect(row("power_components", ids.pcA).review_status).toBe("unreviewed");
    expect(row("power_components", ids.pcB).review_status).toBe("unreviewed");
    expect(productOf(PRODUCT.pcA)).toBeUndefined();
    expect(productOf(PRODUCT.pcB)).toBeUndefined();
  });

  it("case 6: a missing row id is stale and writes nothing", async () => {
    const outcome = await applyCatalogueReview(d1, input({
      rows: [{ id: "no-such-row", attested: attestedOf("power_components", ids.pcA) }],
    }));

    expect(outcome).toEqual({ kind: "stale" });
    expect(count("SELECT COUNT(*) AS n FROM catalogue_reviews")).toBe(0);
    expect(reviewCount("power_components", "no-such-row")).toBe(0);
  });

  it("case 7: a non-operator reviewer is forbidden and writes nothing", async () => {
    const outcome = await applyCatalogueReview(d1, input({
      reviewer: { userId: ids.kereruAdmin, email: "pb@example.test" },
    }));

    expect(outcome).toEqual({ kind: "forbidden" });
    expect(count("SELECT COUNT(*) AS n FROM catalogue_reviews")).toBe(0);
    expect(row("power_components", ids.pcA).review_status).toBe("unreviewed");
    expect(productOf(PRODUCT.pcA)).toBeUndefined();
  });

  it("case 8: verified with a document lacking a date and no request date is evidence_missing", async () => {
    insertDocument("pdoc-711-nodate", "Undated datasheet", null, "https://docs.example.test/nodate.pdf", null);
    const outcome = await applyCatalogueReview(d1, input({
      evidence: { documentId: "pdoc-711-nodate", title: null, documentDate: null, sourceUrl: null, sha256: null },
    }));

    expect(outcome).toEqual({ kind: "evidence_missing" });
    expect(count("SELECT COUNT(*) AS n FROM catalogue_reviews")).toBe(0);
    expect(row("power_components", ids.pcA).review_status).toBe("unreviewed");
    expect(productOf(PRODUCT.pcA)).toBeUndefined();
  });

  it("case 9: flagged with a note, then unreviewed from verified", async () => {
    const flagged = reviewed(await applyCatalogueReview(d1, input({ status: "flagged", note: "checked by hand" })))[0];
    expect(row("power_components", ids.pcA).review_status).toBe("flagged");
    expect(productOf(PRODUCT.pcA)?.review_status).toBe("flagged");
    expect(record(flagged.reviewId).note).toBe("checked by hand");
    expect(record(flagged.reviewId).status_after).toBe("flagged");

    const cleared = reviewed(await applyCatalogueReview(d1, input({ status: "unreviewed", note: null })))[0];
    expect(cleared.reviewId).toBeGreaterThan(flagged.reviewId);
    expect(row("power_components", ids.pcA).review_status).toBe("unreviewed");
    expect(row("power_components", ids.pcA).last_review_id).toBe(cleared.reviewId);
    expect(productOf(PRODUCT.pcA)?.review_status).toBe("unreviewed");
    const clearedRecord = record(cleared.reviewId);
    expect(clearedRecord.status_before).toBe("flagged");
    expect(clearedRecord.status_after).toBe("unreviewed");
  });

  it("case 10: a Kereru Power tenant row stays org_private to its org and becomes verified (DV-16)", async () => {
    run(
      `INSERT INTO power_components (id, component_type, tenant_id, manufacturer_id, model_number, name, source_citation, data_vintage)
       VALUES ('pc-pb','subrack','kereru',1,'PC-PB','Component PB','fixture','ra-2026-11')`,
    );
    const outcome = reviewed(await applyCatalogueReview(d1, input({
      rows: [{ id: "pc-pb", attested: attestedOf("power_components", "pc-pb") }],
    })));

    expect(outcome).toHaveLength(1);
    expect(row("power_components", "pc-pb").review_status).toBe("verified");
    const product = productOf(PRODUCT.pcPb);
    expect(product).toBeDefined();
    expect(product?.visibility).toBe("org_private");
    expect(product?.owner_org_id).toBe("org_kereru");
    expect(product?.review_status).toBe("verified");
  });

  it("case 11: a re-review writes a new record and raises last_review_id", async () => {
    const first = reviewed(await applyCatalogueReview(d1, input()))[0];
    const second = reviewed(await applyCatalogueReview(d1, input()))[0];

    expect(second.reviewId).toBeGreaterThan(first.reviewId);
    expect(row("power_components", ids.pcA).last_review_id).toBe(second.reviewId);
    expect(reviewCount("power_components", ids.pcA)).toBe(2);
  });

  it("case 12: the outcome's ids are the rows the database holds, not meta.changes", async () => {
    const outcome = reviewed(await applyCatalogueReview(d1, input()));
    const storedIds = rowsOf(db, "SELECT id AS review_id FROM catalogue_reviews ORDER BY id").map((r) => Number(r.review_id));
    expect(outcome.map((r) => r.reviewId)).toEqual(storedIds);
  });
});
