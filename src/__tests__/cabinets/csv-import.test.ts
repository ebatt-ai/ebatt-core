/**
 * Tests for cabinet CSV import + approval pipeline.
 * EBATT-058 Sprint 4. 8 test cases per spec.
 */
import { describe, it, expect } from "vitest";
import { parseCabinetCsv, cabinetCsvRowSchema } from "@/lib/cabinets/csv-import";

const VALID_CSV_3_ROWS = `name,category,width_mm,height_mm,depth_mm,door_type,nema_rating,description
"EX Power Rack 42U",substation,800,2000,600,double,3R,"Large substation rack"
"EX Compact Telecom",telecom,600,600,400,single,4,"Small telecom unit"
"EX Outdoor NEMA",outdoor,1000,2400,900,double,4X,"Outdoor sealed enclosure"`;

const INVALID_DIMS_CSV = `name,category,width_mm,height_mm,depth_mm
"Good Row",telecom,600,600,400
"Bad Width",substation,50,2000,600
"Bad Height",outdoor,800,10,600
"No Name",,800,2000,600`;

describe("parseCabinetCsv", () => {
  it("should parse valid 3-row CSV with correct field values", () => {
    const result = parseCabinetCsv(VALID_CSV_3_ROWS);
    expect(result.totalRows).toBe(3);
    expect(result.valid).toHaveLength(3);
    expect(result.errors).toHaveLength(0);

    expect(result.valid[0].name).toBe("EX Power Rack 42U");
    expect(result.valid[0].category).toBe("substation");
    expect(result.valid[0].width_mm).toBe(800);
    expect(result.valid[0].height_mm).toBe(2000);
    expect(result.valid[0].depth_mm).toBe(600);
    expect(result.valid[0].door_type).toBe("double");
    expect(result.valid[0].nema_rating).toBe("3R");

    expect(result.valid[1].category).toBe("telecom");
    expect(result.valid[2].category).toBe("outdoor");
  });

  it("should return per-row errors for invalid dimensions", () => {
    const result = parseCabinetCsv(INVALID_DIMS_CSV);
    expect(result.totalRows).toBe(4);
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0].name).toBe("Good Row");

    // Rows 2, 3, 4 should have errors
    const row2Errors = result.errors.filter((e) => e.row === 2);
    expect(row2Errors.length).toBeGreaterThan(0);
    expect(row2Errors.some((e) => e.field === "width_mm")).toBe(true);

    const row3Errors = result.errors.filter((e) => e.row === 3);
    expect(row3Errors.length).toBeGreaterThan(0);
    expect(row3Errors.some((e) => e.field === "height_mm")).toBe(true);

    const row4Errors = result.errors.filter((e) => e.row === 4);
    expect(row4Errors.length).toBeGreaterThan(0);
  });

  it("should apply defaults for wall_thickness and compartments", () => {
    const csv = `name,category,width_mm,height_mm,depth_mm
"Default Test",telecom,600,600,400`;
    const result = parseCabinetCsv(csv);
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0].wall_thickness_mm).toBe(3);
    expect(result.valid[0].compartments).toBe(1);
    expect(result.valid[0].door_type).toBe("single");
    expect(result.valid[0].mounting_type).toBe("floor_standing");
    expect(result.valid[0].door_config).toBe("single_front");
    expect(result.valid[0].divider_thickness_mm).toBe(0);
    expect(result.valid[0].plinth_height_mm).toBe(0);
  });

  it("should report the category vocabulary message for an unknown category", () => {
    const csv = `name,category,width_mm,height_mm,depth_mm
Cab,bunker,600,600,400`;
    const result = parseCabinetCsv(csv);
    expect(result.valid).toHaveLength(0);
    expect(result.errors).toContainEqual({
      row: 1,
      field: "category",
      message: "category must be one of: telecom, substation, outdoor, rack_mount",
    });
  });

  it("should report the category message when category is blank", () => {
    const csv = `name,category,width_mm,height_mm,depth_mm
Cab,,600,600,400`;
    const result = parseCabinetCsv(csv);
    expect(result.valid).toHaveLength(0);
    expect(result.errors).toContainEqual({
      row: 1,
      field: "category",
      message: "category must be one of: telecom, substation, outdoor, rack_mount",
    });
  });
});

describe("cabinetCsvRowSchema", () => {
  it("should reject invalid category values", () => {
    const result = cabinetCsvRowSchema.safeParse({
      name: "Test",
      category: "invalid_cat",
      width_mm: 600,
      height_mm: 600,
      depth_mm: 400,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("category"))).toBe(true);
    }
  });

  it("should coerce string dimensions to integers", () => {
    const result = cabinetCsvRowSchema.safeParse({
      name: "Coerce Test",
      category: "telecom",
      width_mm: "800",
      height_mm: "2000",
      depth_mm: "600",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.width_mm).toBe(800);
      expect(result.data.height_mm).toBe(2000);
      expect(result.data.depth_mm).toBe(600);
    }
  });
});

describe("parseCabinetCsv edge cases", () => {
  it("should handle empty CSV", () => {
    const result = parseCabinetCsv("");
    expect(result.totalRows).toBe(0);
    expect(result.valid).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });

  it("should handle CSV with only headers", () => {
    const result = parseCabinetCsv("name,category,width_mm,height_mm,depth_mm\n");
    expect(result.totalRows).toBe(0);
    expect(result.valid).toHaveLength(0);
  });

  it("should handle optional weight fields", () => {
    const csv = `name,category,width_mm,height_mm,depth_mm,weight_capacity_per_shelf_kg,max_total_load_kg
"Heavy Rack",substation,1000,2200,800,150.5,2000`;
    const result = parseCabinetCsv(csv);
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0].weight_capacity_per_shelf_kg).toBe(150.5);
    expect(result.valid[0].max_total_load_kg).toBe(2000);
  });
});
