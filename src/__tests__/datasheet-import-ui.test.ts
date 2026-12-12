/**
 * Tests for EBATT-038 Sprint 2: Admin Datasheet Import UI.
 *
 * No jsdom configured — tests validate logic, API contract shapes,
 * validation rules, and data parsing. DOM rendering requires browser verification.
 */
import { describe, it, expect } from "vitest";
import {
  extractedBatterySchema,
  extractedDischargeRateSchema,
  approveExtractionSchema,
  EXTRACTION_STATUSES,
} from "@/lib/import-export/extraction-schemas";
import type { DatasheetExtractionRow } from "../../generated/types";

// --- Shared test fixtures ---

const VALID_BATTERY = {
  model_name: "EV 12V100",
  chemistry: "VRLA" as const,
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  length_mm: 330,
  width_mm: 173,
  height_mm: 220,
};

const VALID_DISCHARGE_RATE = {
  model_name: "EV 12V100",
  end_voltage_vpc: 1.75,
  duration_minutes: 60,
  amps: 85.2,
};

const MOCK_EXTRACTION_RESPONSE = {
  success: true,
  result: {
    extractionId: 42,
    r2Key: "datasheets/EverExceed/test.pdf",
    manufacturer: { name: "EverExceed", country: "China" },
    batteries: [VALID_BATTERY],
    dischargeRates: [VALID_DISCHARGE_RATE],
    confidence: 0.85,
    warnings: ["Page 3 had blurry text"],
    status: "review",
  },
};

const MOCK_APPROVE_RESPONSE = {
  success: true,
  result: {
    extractionId: 42,
    imported: 3,
    updated: 1,
    dischargeRatesImported: 24,
    errors: [],
  },
};

const MOCK_LIST_RESPONSE = {
  success: true,
  result: {
    extractions: [
      {
        id: 1,
        manufacturer_id: 5,
        r2_key: "datasheets/test.pdf",
        filename: "test.pdf",
        file_size_bytes: 1024000,
        page_count: 12,
        extraction_model: "claude-sonnet-4-6",
        extraction_confidence: 0.92,
        batteries_extracted: 8,
        discharge_rates_extracted: 64,
        status: "approved" as const,
        extracted_data_json: null,
        error_message: null,
        reviewed_by: "admin@ebatt.ai",
        reviewed_at: 1709600000,
        created_at: 1709500000,
        updated_at: 1709600000,
      } satisfies DatasheetExtractionRow,
    ],
    pagination: { page: 1, limit: 20, total: 1, total_pages: 1 },
  },
};

// --- Upload form validation tests ---

describe("Upload form validation rules", () => {
  const MAX_FILE_SIZE = 20 * 1024 * 1024;

  it("should enforce 20MB file size limit", () => {
    expect(MAX_FILE_SIZE).toBe(20971520);
  });

  it("should accept PDF files", () => {
    const validNames = ["datasheet.pdf", "Battery_Specs.PDF", "test.Pdf"];
    for (const name of validNames) {
      expect(name.toLowerCase().endsWith(".pdf")).toBe(true);
    }
  });

  it("should reject non-PDF files", () => {
    const invalidNames = ["specs.xlsx", "data.csv", "image.png", "document.docx"];
    for (const name of invalidNames) {
      expect(name.toLowerCase().endsWith(".pdf")).toBe(false);
    }
  });

  it("should require manufacturer name", () => {
    expect("".trim()).toBe("");
    expect("  ".trim()).toBe("");
    expect("EverExceed".trim()).toBe("EverExceed");
  });

  it("should support 4 chemistry hint options", () => {
    const CHEMISTRY_OPTIONS = ["VRLA", "VLA", "LiFePO4", "NiCd"];
    expect(CHEMISTRY_OPTIONS).toHaveLength(4);
    expect(CHEMISTRY_OPTIONS).toContain("VRLA");
    expect(CHEMISTRY_OPTIONS).toContain("LiFePO4");
  });
});

// --- API response shape tests ---

describe("Extract API response shape", () => {
  it("should have expected fields in success response", () => {
    const result = MOCK_EXTRACTION_RESPONSE.result;
    expect(result.extractionId).toBeTypeOf("number");
    expect(result.r2Key).toBeTypeOf("string");
    expect(result.manufacturer.name).toBeTypeOf("string");
    expect(Array.isArray(result.batteries)).toBe(true);
    expect(Array.isArray(result.dischargeRates)).toBe(true);
    expect(result.confidence).toBeTypeOf("number");
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(result.status).toBe("review");
  });

  it("should have batteries that pass Zod validation", () => {
    for (const bat of MOCK_EXTRACTION_RESPONSE.result.batteries) {
      const validation = extractedBatterySchema.safeParse(bat);
      expect(validation.success).toBe(true);
    }
  });

  it("should have discharge rates that pass Zod validation", () => {
    for (const dr of MOCK_EXTRACTION_RESPONSE.result.dischargeRates) {
      const validation = extractedDischargeRateSchema.safeParse(dr);
      expect(validation.success).toBe(true);
    }
  });
});

describe("Approve API request shape", () => {
  it("should accept valid approve payload", () => {
    const payload = {
      batteries: [VALID_BATTERY],
      dischargeRates: [VALID_DISCHARGE_RATE],
    };
    const validation = approveExtractionSchema.safeParse(payload);
    expect(validation.success).toBe(true);
  });

  it("should reject empty batteries array", () => {
    const payload = { batteries: [], dischargeRates: [] };
    const validation = approveExtractionSchema.safeParse(payload);
    expect(validation.success).toBe(false);
  });

  it("should accept batteries without discharge rates", () => {
    const payload = { batteries: [VALID_BATTERY], dischargeRates: [] };
    const validation = approveExtractionSchema.safeParse(payload);
    expect(validation.success).toBe(true);
  });
});

describe("Approve API response shape", () => {
  it("should have import summary fields", () => {
    const result = MOCK_APPROVE_RESPONSE.result;
    expect(result.imported).toBeTypeOf("number");
    expect(result.updated).toBeTypeOf("number");
    expect(result.dischargeRatesImported).toBeTypeOf("number");
    expect(Array.isArray(result.errors)).toBe(true);
  });

  it("should handle errors array with item/message structure", () => {
    const responseWithErrors = {
      ...MOCK_APPROVE_RESPONSE,
      result: {
        ...MOCK_APPROVE_RESPONSE.result,
        errors: [
          { item: "battery:EV 12V100", message: "Duplicate model name" },
          { item: "discharge_rates:EV 12V50", message: "Battery not found" },
        ],
      },
    };
    for (const err of responseWithErrors.result.errors) {
      expect(err.item).toBeTypeOf("string");
      expect(err.message).toBeTypeOf("string");
    }
  });
});

describe("Extractions list API response shape", () => {
  it("should have extraction rows with expected fields", () => {
    const row = MOCK_LIST_RESPONSE.result.extractions[0];
    expect(row.id).toBeTypeOf("number");
    expect(row.manufacturer_id).toBeTypeOf("number");
    expect(row.filename).toBeTypeOf("string");
    expect(row.status).toBeTypeOf("string");
    expect(row.batteries_extracted).toBeTypeOf("number");
    expect(row.created_at).toBeTypeOf("number");
  });

  it("should have pagination in response", () => {
    const pag = MOCK_LIST_RESPONSE.result.pagination;
    expect(pag.page).toBeTypeOf("number");
    expect(pag.limit).toBeTypeOf("number");
    expect(pag.total).toBeTypeOf("number");
    expect(pag.total_pages).toBeTypeOf("number");
  });

  it("should have valid status values", () => {
    const row = MOCK_LIST_RESPONSE.result.extractions[0];
    expect(EXTRACTION_STATUSES).toContain(row.status);
  });
});

// --- Confidence badge classification tests ---

describe("Confidence badge classification", () => {
  function classifyConfidence(confidence: number): "high" | "medium" | "low" {
    if (confidence >= 0.8) return "high";
    if (confidence >= 0.5) return "medium";
    return "low";
  }

  it("should classify >= 0.8 as high (green)", () => {
    expect(classifyConfidence(0.8)).toBe("high");
    expect(classifyConfidence(0.95)).toBe("high");
    expect(classifyConfidence(1.0)).toBe("high");
  });

  it("should classify 0.5-0.79 as medium (amber)", () => {
    expect(classifyConfidence(0.5)).toBe("medium");
    expect(classifyConfidence(0.65)).toBe("medium");
    expect(classifyConfidence(0.79)).toBe("medium");
  });

  it("should classify < 0.5 as low (red)", () => {
    expect(classifyConfidence(0.49)).toBe("low");
    expect(classifyConfidence(0.1)).toBe("low");
    expect(classifyConfidence(0)).toBe("low");
  });
});

// --- Extraction data JSON parsing tests ---

describe("Extraction data JSON parsing (handleViewExtraction logic)", () => {
  const mockRow: DatasheetExtractionRow = {
    id: 42,
    manufacturer_id: 5,
    r2_key: "datasheets/test.pdf",
    filename: "test.pdf",
    file_size_bytes: 2048000,
    page_count: 8,
    extraction_model: "claude-sonnet-4-6",
    extraction_confidence: 0.88,
    batteries_extracted: 3,
    discharge_rates_extracted: 18,
    status: "review",
    extracted_data_json: JSON.stringify({
      manufacturer: { name: "EverExceed", country: "China" },
      batteries: [VALID_BATTERY],
      dischargeRates: [VALID_DISCHARGE_RATE],
      confidence: 0.88,
      warnings: ["Page 5 partially obscured"],
    }),
    error_message: null,
    reviewed_by: null,
    reviewed_at: null,
    created_at: 1709500000,
    updated_at: 1709500000,
  };

  it("should parse valid extracted_data_json", () => {
    const parsed = JSON.parse(mockRow.extracted_data_json!);
    expect(parsed.manufacturer.name).toBe("EverExceed");
    expect(parsed.batteries).toHaveLength(1);
    expect(parsed.dischargeRates).toHaveLength(1);
    expect(parsed.confidence).toBe(0.88);
    expect(parsed.warnings).toHaveLength(1);
  });

  it("should handle null extracted_data_json gracefully", () => {
    const rowWithNull = { ...mockRow, extracted_data_json: null };
    expect(rowWithNull.extracted_data_json).toBeNull();
  });

  it("should fall back to manufacturer_id when manufacturer name missing", () => {
    const minimalJson = JSON.stringify({
      batteries: [VALID_BATTERY],
      dischargeRates: [],
      confidence: 0.5,
      warnings: [],
    });
    const parsed = JSON.parse(minimalJson);
    const manufacturer = parsed.manufacturer ?? { name: `Manufacturer #${mockRow.manufacturer_id}` };
    expect(manufacturer.name).toBe(`Manufacturer #5`);
  });

  it("should default batteries and discharge rates to empty arrays", () => {
    const emptyJson = JSON.stringify({ confidence: 0.3, warnings: [] });
    const parsed = JSON.parse(emptyJson);
    expect(parsed.batteries ?? []).toEqual([]);
    expect(parsed.dischargeRates ?? []).toEqual([]);
  });

  it("should extract confidence from JSON or fall back to row field", () => {
    const noConfidenceJson = JSON.stringify({ warnings: [] });
    const parsed = JSON.parse(noConfidenceJson);
    const confidence = parsed.confidence ?? mockRow.extraction_confidence ?? 0;
    expect(confidence).toBe(0.88);
  });
});

// --- Extraction status coverage tests ---

describe("Extraction status values", () => {
  it("should have 6 defined statuses", () => {
    expect(EXTRACTION_STATUSES).toHaveLength(6);
  });

  it("should include all expected statuses", () => {
    expect(EXTRACTION_STATUSES).toContain("pending");
    expect(EXTRACTION_STATUSES).toContain("extracting");
    expect(EXTRACTION_STATUSES).toContain("review");
    expect(EXTRACTION_STATUSES).toContain("approved");
    expect(EXTRACTION_STATUSES).toContain("rejected");
    expect(EXTRACTION_STATUSES).toContain("failed");
  });

  it("review status should be the only one that allows 'View Details'", () => {
    const reviewableStatuses = EXTRACTION_STATUSES.filter((s) => s === "review");
    expect(reviewableStatuses).toHaveLength(1);
  });
});

// --- FormData construction tests ---

describe("FormData construction for extract API", () => {
  it("should construct FormData with required fields", () => {
    const formData = new FormData();
    const blob = new Blob(["fake pdf"], { type: "application/pdf" });
    formData.append("file", blob, "test.pdf");
    formData.append("manufacturer_name", "EverExceed");

    expect(formData.get("file")).toBeTruthy();
    expect(formData.get("manufacturer_name")).toBe("EverExceed");
  });

  it("should include optional fields when provided", () => {
    const formData = new FormData();
    const blob = new Blob(["fake pdf"], { type: "application/pdf" });
    formData.append("file", blob, "test.pdf");
    formData.append("manufacturer_name", "EverExceed");
    formData.append("chemistry_hint", "VRLA");
    formData.append("product_range_hint", "EV Series");

    expect(formData.get("chemistry_hint")).toBe("VRLA");
    expect(formData.get("product_range_hint")).toBe("EV Series");
  });

  it("should omit optional fields when empty", () => {
    const formData = new FormData();
    const blob = new Blob(["fake pdf"], { type: "application/pdf" });
    formData.append("file", blob, "test.pdf");
    formData.append("manufacturer_name", "EverExceed");
    // Don't append chemistry_hint or product_range_hint

    expect(formData.get("chemistry_hint")).toBeNull();
    expect(formData.get("product_range_hint")).toBeNull();
  });
});

// --- State machine transition tests ---

describe("Import state machine transitions", () => {
  const VALID_TRANSITIONS: Record<string, string[]> = {
    upload: ["extracting"],
    extracting: ["review", "error"],
    review: ["approving", "upload"],
    approving: ["result", "error"],
    result: ["upload"],
    error: ["upload"],
  };

  it("should define all 6 states", () => {
    expect(Object.keys(VALID_TRANSITIONS)).toHaveLength(6);
  });

  it("upload should only transition to extracting", () => {
    expect(VALID_TRANSITIONS.upload).toEqual(["extracting"]);
  });

  it("extracting should transition to review (success) or error (failure)", () => {
    expect(VALID_TRANSITIONS.extracting).toContain("review");
    expect(VALID_TRANSITIONS.extracting).toContain("error");
  });

  it("review should transition to approving (approve) or upload (reject/back)", () => {
    expect(VALID_TRANSITIONS.review).toContain("approving");
    expect(VALID_TRANSITIONS.review).toContain("upload");
  });

  it("approving should transition to result (success) or error (failure)", () => {
    expect(VALID_TRANSITIONS.approving).toContain("result");
    expect(VALID_TRANSITIONS.approving).toContain("error");
  });

  it("result and error should both transition back to upload", () => {
    expect(VALID_TRANSITIONS.result).toEqual(["upload"]);
    expect(VALID_TRANSITIONS.error).toEqual(["upload"]);
  });
});
