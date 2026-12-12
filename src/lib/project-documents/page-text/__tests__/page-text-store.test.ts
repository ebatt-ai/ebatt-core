/**
 * EBATT-925 Sprint 2: the page-text store (SPEC §4.3, Sprint-2 tests 1–7).
 * Real migration DDL on `node:sqlite`; the pdf-text wrapper is mocked so no PDF is read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { openSqlite, type SqliteDb } from "../../../../../scripts/lib/local-d1-sqlite";
import {
  createSqliteD1,
  migrationSql,
} from "../../../../__tests__/interviews/helpers/sqlite-d1";
import { getPageTexts, replacePageTexts, runPageTextIntake } from "../page-text-store";

vi.mock("../pdf-text", () => ({ extractPdfPageText: vi.fn() }));
import { extractPdfPageText } from "../pdf-text";

interface Row {
  page: number;
  text: string;
  has_text_layer: number;
  tenant_id: string;
  org_id: string | null;
  char_count: number;
}

let sqlite: SqliteDb;
let db: D1Database;

const wrapper = vi.mocked(extractPdfPageText);

const insertUpload = async (id: string, orgId: string | null): Promise<void> => {
  await db
    .prepare("INSERT INTO project_document_uploads (id, org_id) VALUES (?1, ?2)")
    .bind(id, orgId)
    .run();
};

const storedRows = async (uploadId: string): Promise<Row[]> => {
  const result = await db
    .prepare(
      `SELECT page, text, has_text_layer, tenant_id, org_id, char_count
         FROM project_document_page_texts WHERE upload_id = ? ORDER BY page`,
    )
    .bind(uploadId)
    .all<Row>();
  return result.results ?? [];
};

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.exec("CREATE TABLE project_document_uploads (id TEXT PRIMARY KEY, org_id TEXT)");
  sqlite.exec(migrationSql("project-document-page-texts"));
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
  vi.clearAllMocks();
});

describe("replacePageTexts", () => {
  it("inserts one row per page with the upload's org_id, has_text_layer and char_count", async () => {
    await insertUpload("u1", "org_1");
    await replacePageTexts(db, "u1", "t1", [
      { page: 1, text: "alpha", hasTextLayer: true },
      { page: 2, text: "", hasTextLayer: false },
    ]);

    const rows = await storedRows("u1");
    expect(rows.map((row) => [row.page, row.tenant_id, row.org_id, row.has_text_layer, row.char_count]))
      .toEqual([
        [1, "t1", "org_1", 1, 5],
        [2, "t1", "org_1", 0, 0],
      ]);
    expect(rows[0].text).toBe("alpha");
  });

  it("replaces the previous pages for the same upload", async () => {
    await insertUpload("u1", "org_1");
    await replacePageTexts(db, "u1", "t1", [
      { page: 1, text: "one", hasTextLayer: true },
      { page: 2, text: "two", hasTextLayer: true },
    ]);
    await replacePageTexts(db, "u1", "t1", [{ page: 1, text: "new", hasTextLayer: true }]);

    const rows = await storedRows("u1");
    expect(rows).toHaveLength(1);
    expect([rows[0].page, rows[0].text]).toEqual([1, "new"]);
  });

  it("stores rows for an upload whose org_id is NULL", async () => {
    await insertUpload("u1", null);
    await replacePageTexts(db, "u1", "t1", [{ page: 1, text: "alpha", hasTextLayer: true }]);

    const rows = await storedRows("u1");
    expect(rows).toHaveLength(1);
    expect(rows[0].org_id).toBeNull();
  });
});

describe("getPageTexts", () => {
  it("returns pages ordered by page and maps has_text_layer to a boolean", async () => {
    await insertUpload("u1", "org_1");
    await replacePageTexts(db, "u1", "t1", [
      { page: 2, text: "second", hasTextLayer: false },
      { page: 1, text: "first", hasTextLayer: true },
    ]);

    expect(await getPageTexts(db, "u1")).toEqual([
      { page: 1, text: "first", hasTextLayer: true },
      { page: 2, text: "second", hasTextLayer: false },
    ]);
  });
});

describe("runPageTextIntake", () => {
  it("writes nothing and does not call the wrapper for a non-PDF upload", async () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    await expect(runPageTextIntake(db, "u1", "t1", buffer, "docx")).resolves.toBeUndefined();

    expect(wrapper).not.toHaveBeenCalled();
    expect(await storedRows("u1")).toHaveLength(0);
  });

  it("calls the wrapper once for a PDF and stores its pages with the upload's org_id", async () => {
    await insertUpload("u1", "org_1");
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    wrapper.mockResolvedValue({
      pageCount: 1,
      pages: [{ page: 1, text: "x", hasTextLayer: true, elapsedMs: 1 }],
      elapsedMs: 1,
    });

    await runPageTextIntake(db, "u1", "t1", buffer, "pdf");

    expect(wrapper).toHaveBeenCalledTimes(1);
    expect(wrapper).toHaveBeenCalledWith(buffer);
    const rows = await storedRows("u1");
    expect(rows).toHaveLength(1);
    expect([rows[0].page, rows[0].text, rows[0].org_id]).toEqual([1, "x", "org_1"]);
  });

  it("logs a wrapper failure as page_text_intake_error and does not reject", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    wrapper.mockRejectedValue(new Error("pdf exploded"));

    await expect(
      runPageTextIntake(db, "u1", "t1", new Uint8Array([1]).buffer, "pdf"),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged.event).toBe("page_text_intake_error");
    expect(logged.uploadId).toBe("u1");
    expect(await storedRows("u1")).toHaveLength(0);
    errorSpy.mockRestore();
  });
});
