/**
 * Tests for CSV parser (EBATT-009).
 * Covers: basic parsing, quoted fields, empty values, missing headers,
 * malformed rows, BOM, CRLF, header case normalization.
 */
import { describe, it, expect } from "vitest";
import { parseCsv } from "@/lib/import-export/csv-parser";

describe("parseCsv", () => {
  it("should parse a basic CSV with headers and rows", () => {
    const csv = "name,age,city\nAlice,30,NYC\nBob,25,LA\n";
    const result = parseCsv(csv);

    expect(result.headers).toEqual(["name", "age", "city"]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({ name: "Alice", age: "30", city: "NYC" });
    expect(result.rows[1]).toEqual({ name: "Bob", age: "25", city: "LA" });
  });

  it("should normalize headers to lowercase and trim whitespace", () => {
    const csv = " Manufacturer , Model_Name , Chemistry \nTest,ABC,VRLA\n";
    const result = parseCsv(csv);

    expect(result.headers).toEqual(["manufacturer", "model_name", "chemistry"]);
    expect(result.rows[0]).toEqual({
      manufacturer: "Test",
      model_name: "ABC",
      chemistry: "VRLA",
    });
  });

  it("should handle quoted fields with embedded commas", () => {
    const csv = 'name,desc\nWidget,"A small, useful device"\n';
    const result = parseCsv(csv);

    expect(result.rows[0].desc).toBe("A small, useful device");
  });

  it("should handle quoted fields with doubled quotes (RFC 4180)", () => {
    const csv = 'name,desc\nWidget,"Contains ""special"" chars"\n';
    const result = parseCsv(csv);

    expect(result.rows[0].desc).toBe('Contains "special" chars');
  });

  it("should handle quoted fields with embedded newlines", () => {
    const csv = 'name,desc\nWidget,"Line 1\nLine 2"\n';
    const result = parseCsv(csv);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].desc).toBe("Line 1\nLine 2");
  });

  it("should handle CRLF line endings", () => {
    const csv = "a,b\r\n1,2\r\n3,4\r\n";
    const result = parseCsv(csv);

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({ a: "1", b: "2" });
    expect(result.rows[1]).toEqual({ a: "3", b: "4" });
  });

  it("should strip UTF-8 BOM from input", () => {
    const csv = "\uFEFFname,value\nTest,42\n";
    const result = parseCsv(csv);

    expect(result.headers).toEqual(["name", "value"]);
    expect(result.rows[0]).toEqual({ name: "Test", value: "42" });
  });

  it("should return empty result for empty input", () => {
    expect(parseCsv("")).toEqual({ headers: [], rows: [] });
    expect(parseCsv("  ")).toEqual({ headers: [], rows: [] });
  });

  it("should return headers only when no data rows exist", () => {
    const csv = "a,b,c\n";
    const result = parseCsv(csv);

    expect(result.headers).toEqual(["a", "b", "c"]);
    expect(result.rows).toHaveLength(0);
  });

  it("should skip empty rows (blank lines)", () => {
    const csv = "a,b\n1,2\n\n3,4\n";
    const result = parseCsv(csv);

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({ a: "1", b: "2" });
    expect(result.rows[1]).toEqual({ a: "3", b: "4" });
  });

  it("should handle rows with fewer fields than headers", () => {
    const csv = "a,b,c\n1,2\n";
    const result = parseCsv(csv);

    expect(result.rows[0]).toEqual({ a: "1", b: "2", c: "" });
  });

  it("should handle trailing comma as empty last field", () => {
    const csv = "a,b\n1,\n";
    const result = parseCsv(csv);

    expect(result.rows[0]).toEqual({ a: "1", b: "" });
  });

  it("should trim field whitespace", () => {
    const csv = "a,b\n  hello , world  \n";
    const result = parseCsv(csv);

    expect(result.rows[0]).toEqual({ a: "hello", b: "world" });
  });

  it("should handle battery catalog CSV format", () => {
    const csv = [
      "manufacturer,model_name,product_range,chemistry,nominal_voltage,cell_count,nominal_capacity_ah,weight_kg,length_mm,width_mm,height_mm,design_life_years",
      'EverExceed,T12V100A,EE T Range,VRLA,12.0,6,100,32.5,407,173,210,12',
      'Victron,BAT412101084,SmartLithium,LiFePO4,12.8,4,100,11.2,322,139,218,15',
      "",
    ].join("\n");

    const result = parseCsv(csv);

    expect(result.headers).toHaveLength(12);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].manufacturer).toBe("EverExceed");
    expect(result.rows[0].chemistry).toBe("VRLA");
    expect(result.rows[1].manufacturer).toBe("Victron");
    expect(result.rows[1].chemistry).toBe("LiFePO4");
  });

  it("should handle discharge rate CSV format", () => {
    const csv = [
      "model_name,end_voltage_vpc,duration_minutes,amps",
      "T12V100A,1.85,60,52.3",
      "T12V100A,1.85,120,30.1",
      "T12V100A,1.80,60,56.7",
      "",
    ].join("\n");

    const result = parseCsv(csv);

    expect(result.headers).toEqual([
      "model_name",
      "end_voltage_vpc",
      "duration_minutes",
      "amps",
    ]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0].amps).toBe("52.3");
  });
});
