/**
 * Tests for datasheet extraction D1 query functions (EBATT-038).
 * Uses a mock D1Database matching existing test patterns.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createExtraction,
  getExtractionById,
  listExtractions,
  updateExtractionStatus,
} from "@/lib/import-export/extraction-queries";

function createMockDb() {
  const mockStatement = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(null),
    run: vi.fn().mockResolvedValue({
      success: true,
      meta: { last_row_id: 1, duration: 1, size_after: 0, rows_read: 0, rows_written: 1, changes: 1 },
    }),
    all: vi.fn().mockResolvedValue({ results: [], success: true, meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, changes: 0, last_row_id: 0 } }),
    raw: vi.fn().mockResolvedValue([]),
  };

  return {
    prepare: vi.fn().mockReturnValue(mockStatement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
    _statement: mockStatement,
  };
}

describe("createExtraction", () => {
  it("should insert a new extraction and return the ID", async () => {
    const db = createMockDb();
    db._statement.run.mockResolvedValue({
      success: true,
      meta: { last_row_id: 42, duration: 1, size_after: 0, rows_read: 0, rows_written: 1, changes: 1 },
    });

    const id = await createExtraction(db as any, {
      manufacturer_id: 1,
      r2_key: "datasheets/2026-03/enersys/catalog.pdf",
      filename: "catalog.pdf",
      file_size_bytes: 5000000,
      extraction_model: "claude-sonnet-4-6",
    });

    expect(id).toBe(42);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO datasheet_extractions"),
    );
    expect(db._statement.bind).toHaveBeenCalledWith(
      1,
      "datasheets/2026-03/enersys/catalog.pdf",
      "catalog.pdf",
      5000000,
      "claude-sonnet-4-6",
    );
  });

  it("should throw if insert fails (no last_row_id)", async () => {
    const db = createMockDb();
    db._statement.run.mockResolvedValue({
      success: true,
      meta: { last_row_id: 0, duration: 1, size_after: 0, rows_read: 0, rows_written: 0, changes: 0 },
    });

    await expect(
      createExtraction(db as any, {
        manufacturer_id: 1,
        r2_key: "test",
        filename: "test.pdf",
        file_size_bytes: 100,
        extraction_model: "test",
      }),
    ).rejects.toThrow("Failed to create extraction record");
  });
});

describe("getExtractionById", () => {
  it("should return extraction row when found", async () => {
    const db = createMockDb();
    const mockRow = {
      id: 1,
      manufacturer_id: 5,
      r2_key: "datasheets/2026-03/enersys/catalog.pdf",
      filename: "catalog.pdf",
      file_size_bytes: 5000000,
      extraction_model: "claude-sonnet-4-6",
      status: "review",
      created_at: 1709600000,
      updated_at: 1709600000,
    };
    db._statement.first.mockResolvedValue(mockRow);

    const result = await getExtractionById(db as any, 1);
    expect(result).toEqual(mockRow);
    expect(db._statement.bind).toHaveBeenCalledWith(1);
  });

  it("should return null when not found", async () => {
    const db = createMockDb();
    db._statement.first.mockResolvedValue(null);

    const result = await getExtractionById(db as any, 999);
    expect(result).toBeNull();
  });
});

describe("listExtractions", () => {
  it("should list all extractions with default pagination", async () => {
    const db = createMockDb();
    db._statement.first.mockResolvedValue({ count: 5 });
    db._statement.all.mockResolvedValue({
      results: [{ id: 1 }, { id: 2 }],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 2, rows_written: 0, changes: 0, last_row_id: 0 },
    });

    const result = await listExtractions(db as any);
    expect(result.total).toBe(5);
    expect(result.rows).toHaveLength(2);
  });

  it("should filter by status", async () => {
    const db = createMockDb();
    db._statement.first.mockResolvedValue({ count: 2 });
    db._statement.all.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, changes: 0, last_row_id: 0 },
    });

    await listExtractions(db as any, { status: "review" });
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("WHERE status = ?"),
    );
    expect(db._statement.bind).toHaveBeenCalledWith("review");
  });

  it("should filter by manufacturer_id", async () => {
    const db = createMockDb();
    db._statement.first.mockResolvedValue({ count: 0 });
    db._statement.all.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, changes: 0, last_row_id: 0 },
    });

    await listExtractions(db as any, { manufacturer_id: 3 });
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("WHERE manufacturer_id = ?"),
    );
  });

  it("should apply pagination", async () => {
    const db = createMockDb();
    db._statement.first.mockResolvedValue({ count: 50 });
    db._statement.all.mockResolvedValue({
      results: [],
      success: true,
      meta: { duration: 1, size_after: 0, rows_read: 0, rows_written: 0, changes: 0, last_row_id: 0 },
    });

    await listExtractions(db as any, { page: 3, limit: 10 });
    // Should bind limit=10, offset=20 (page 3 = skip 20)
    expect(db._statement.bind).toHaveBeenCalledWith(10, 20);
  });
});

describe("updateExtractionStatus", () => {
  it("should update status only", async () => {
    const db = createMockDb();

    await updateExtractionStatus(db as any, 1, { status: "extracting" });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE datasheet_extractions SET"),
    );
    expect(db._statement.bind).toHaveBeenCalledWith(
      "extracting",
      1,
    );
  });

  it("should update status with extracted data", async () => {
    const db = createMockDb();

    await updateExtractionStatus(db as any, 1, {
      status: "review",
      extracted_data_json: '{"test":true}',
      extraction_confidence: 0.85,
      batteries_extracted: 5,
      discharge_rates_extracted: 30,
    });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("extraction_confidence = ?"),
    );
    expect(db._statement.bind).toHaveBeenCalledWith(
      "review",
      '{"test":true}',
      0.85,
      5,
      30,
      1,
    );
  });

  it("should update review fields on approval", async () => {
    const db = createMockDb();

    await updateExtractionStatus(db as any, 1, {
      status: "approved",
      reviewed_by: "admin@ebatt.ai",
      reviewed_at: 1709600000,
    });

    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("reviewed_by = ?"),
    );
  });
});
