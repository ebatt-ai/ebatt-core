/**
 * EBATT-718 Sprint 3 (SPEC §5 Sprint 3 cases 1–3; plan §17.4 Phase 4).
 *
 * The sequence runs against real SQLite: `createReviewDb()` gives a real D1 adapter whose
 * `run()` reports SQLite's own `last_row_id`, so `createExtraction` inserts for real. A5: this file
 * builds `datasheet_extractions` itself from migration 0010's CREATE TABLE block; neither shared
 * harness is edited. Only the model call is mocked; the status writes are the real UPDATE through a
 * thin `vi.mock` wrapper that stays observable, and the final row is read back with the real
 * `getExtractionById`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReviewDb } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { UTILITY_MODEL } from "@/lib/ai/provider";
import { getExtractionById, updateExtractionStatus } from "@/lib/import-export/extraction-queries";
import {
  checkExtractRateLimit,
  findReadingOfObject,
  runDatasheetExtraction,
} from "../extraction-run";

const mockExtractBatterySpecs = vi.fn();
vi.mock("@/lib/ai/tools/datasheet-tools", () => ({
  extractBatterySpecs: (...args: unknown[]) => mockExtractBatterySpecs(...args),
}));

vi.mock("@/lib/import-export/extraction-queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/import-export/extraction-queries")>();
  return {
    ...actual,
    updateExtractionStatus: vi.fn(
      (
        db: Parameters<typeof actual.updateExtractionStatus>[0],
        id: Parameters<typeof actual.updateExtractionStatus>[1],
        update: Parameters<typeof actual.updateExtractionStatus>[2],
      ) => actual.updateExtractionStatus(db, id, update),
    ),
  };
});

const MIGRATION_0010 = join(process.cwd(), "migrations", "0010_datasheet-extractions.sql");

/** A5: the extraction table, built locally from its migration's CREATE TABLE block. */
function applyExtractionsDdl(db: ReturnType<typeof createReviewDb>["db"]): void {
  const source = readFileSync(MIGRATION_0010, "utf-8");
  const start = source.indexOf("CREATE TABLE datasheet_extractions (");
  const end = source.indexOf(") STRICT;", start);
  if (start < 0 || end < 0) throw new Error("datasheet_extractions CREATE TABLE block not found in migration 0010");
  db.exec(source.slice(start, end + ") STRICT;".length));
}

const FIXTURE = {
  manufacturer: { name: "EnerSys" },
  batteries: [
    {
      model_name: "PowerSafe VE 2V 200",
      chemistry: "VRLA" as const,
      nominal_voltage: 2,
      cell_count: 1,
      nominal_capacity_ah: 200,
      weight_kg: 14.2,
      length_mm: 103,
      width_mm: 206,
      height_mm: 360,
      design_life_years: 20,
      source_page: 2,
    },
  ],
  dischargeRates: [
    { model_name: "PowerSafe VE 2V 200", end_voltage_vpc: 1.8, duration_minutes: 60, amps: 121, source_page: 3 },
  ],
  confidence: 0.9,
  warnings: [],
  pageCount: 2,
};

let handle: ReturnType<typeof createReviewDb>;
let savedApiKey: string | undefined;

function freshDb(): ReturnType<typeof createReviewDb> {
  const created = createReviewDb();
  applyExtractionsDdl(created.db);
  created.db.exec(`
    INSERT INTO manufacturers (id, name, vendor_type) VALUES
      (7180000, 'EBATT-718', 'battery'),
      (7180001, 'EBATT-718 other', 'battery');
  `);
  return created;
}

beforeEach(() => {
  handle = freshDb();
  savedApiKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key";
  mockExtractBatterySpecs.mockReset();
});

afterEach(() => {
  if (savedApiKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY;
  } else {
    process.env.ANTHROPIC_API_KEY = savedApiKey;
  }
  handle.db.close();
});

const INPUT = {
  manufacturerId: 7180000,
  r2Key: "datasheets/2026-11/ebatt/test.pdf",
  filename: "test.pdf",
  bytes: new ArrayBuffer(8),
  hints: { manufacturer_name: "EBATT-718" },
};

describe("runDatasheetExtraction", () => {
  it("writes extracting then review with the five stored fields and returns the reading", async () => {
    mockExtractBatterySpecs.mockResolvedValue({ success: true, data: FIXTURE });
    const update = vi.mocked(updateExtractionStatus);

    const outcome = await runDatasheetExtraction(handle.d1, INPUT);

    expect(outcome.kind).toBe("extracted");
    if (outcome.kind !== "extracted") return;
    expect(outcome.data).toEqual(FIXTURE);

    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls.map((call) => call[2].status)).toEqual(["extracting", "review"]);
    expect(update.mock.calls[1][2]).toEqual({
      status: "review",
      extracted_data_json: JSON.stringify(FIXTURE),
      extraction_confidence: 0.9,
      batteries_extracted: 1,
      discharge_rates_extracted: 1,
      page_count: 2,
    });

    const row = await getExtractionById(handle.d1, outcome.extractionId);
    expect(row?.status).toBe("review");
    expect(row?.extracted_data_json).toBe(JSON.stringify(FIXTURE));
    expect(row?.extraction_confidence).toBe(0.9);
    expect(row?.batteries_extracted).toBe(1);
    expect(row?.discharge_rates_extracted).toBe(1);
    expect(row?.page_count).toBe(2);
    expect(row?.extraction_model).toBe(UTILITY_MODEL);
  });

  it("writes failed when ANTHROPIC_API_KEY is absent and never calls the model", async () => {
    delete process.env.ANTHROPIC_API_KEY;

    const outcome = await runDatasheetExtraction(handle.d1, INPUT);

    expect(outcome.kind).toBe("not_configured");
    if (outcome.kind !== "not_configured") return;
    expect(outcome.extractionId).toBeGreaterThan(0);
    expect(mockExtractBatterySpecs).not.toHaveBeenCalled();

    const row = await getExtractionById(handle.d1, outcome.extractionId);
    expect(row?.status).toBe("failed");
    expect(row?.error_message).toBe("ANTHROPIC_API_KEY not configured");
  });

  it("writes failed with the model's error when the extraction fails", async () => {
    mockExtractBatterySpecs.mockResolvedValue({ success: false, error: "PDF content not supported" });

    const outcome = await runDatasheetExtraction(handle.d1, INPUT);

    expect(outcome).toMatchObject({ kind: "failed", error: "PDF content not supported" });
    if (outcome.kind !== "failed") return;

    const row = await getExtractionById(handle.d1, outcome.extractionId);
    expect(row?.status).toBe("failed");
    expect(row?.error_message).toBe("PDF content not supported");
  });
});

describe("checkExtractRateLimit", () => {
  it("passes five calls for one user per hour, refuses the sixth, and leaves another user alone", () => {
    for (let i = 0; i < 5; i++) {
      expect(checkExtractRateLimit("limit-user-a")).toBe(true);
    }
    expect(checkExtractRateLimit("limit-user-a")).toBe(false);
    expect(checkExtractRateLimit("limit-user-b")).toBe(true);
  });
});

describe("findReadingOfObject", () => {
  function insertRow(overrides: {
    r2Key?: string;
    manufacturerId?: number;
    status?: string;
    data?: string | null;
  }): void {
    const r2Key = overrides.r2Key ?? "objects/aaa";
    const manufacturerId = overrides.manufacturerId ?? 7180000;
    const status = overrides.status ?? "review";
    const data = overrides.data === undefined ? '{"pageCount":2}' : overrides.data;
    handle.db.exec(
      `INSERT INTO datasheet_extractions
         (manufacturer_id, r2_key, filename, file_size_bytes, extraction_model, status, extracted_data_json)
       VALUES (${manufacturerId}, '${r2Key}', 'evidence.pdf', 10, 'test-model', '${status}', ${data === null ? "NULL" : `'${data}'`})`,
    );
  }

  it("returns the newest review or approved reading with data for that key and manufacturer only", async () => {
    insertRow({ status: "review" }); // older, matches
    handle.db.exec(
      `INSERT INTO datasheet_extractions (manufacturer_id, r2_key, filename, file_size_bytes, extraction_model, status, extracted_data_json)
       VALUES (7180000, 'objects/aaa', 'evidence.pdf', 10, 'test-model', 'approved', '{"pageCount":3}')`,
    ); // newer, matches
    insertRow({ status: "failed" }); // failed is ignored
    insertRow({ status: "review", data: null }); // NULL data is ignored
    insertRow({ r2Key: "objects/bbb" }); // another key is ignored
    insertRow({ manufacturerId: 7180001 }); // another manufacturer is ignored

    const found = await findReadingOfObject(handle.d1, "objects/aaa", 7180000);
    expect(found).toBe(2);
  });

  it("returns null for an unknown key and when only ignored rows match", async () => {
    insertRow({ status: "failed" });
    insertRow({ status: "review", data: null });
    insertRow({ r2Key: "objects/ccc", manufacturerId: 7180001 });

    expect(await findReadingOfObject(handle.d1, "objects/unknown", 7180000)).toBeNull();
    expect(await findReadingOfObject(handle.d1, "objects/aaa", 7180001)).toBeNull();
  });
});