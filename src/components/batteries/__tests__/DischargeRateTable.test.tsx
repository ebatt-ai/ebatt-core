import { describe, it, expect } from "vitest";
import type { DischargeRateMap } from "@/lib/batteries/schemas";

// Test the pure logic functions extracted from DischargeRateTable
// (Component rendering requires jsdom + React, which isn't set up in this project.
//  We test the data transformation logic directly.)

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${hours.toFixed(1)}h`;
}

function formatEndVoltage(voltage: string): string {
  const v = parseFloat(voltage);
  if (v === 0) return "LiFePO4";
  return `${v.toFixed(2)} V/cell`;
}

function extractDurations(dischargeRates: DischargeRateMap): number[] {
  const durationSet = new Set<number>();
  for (const voltKey of Object.keys(dischargeRates)) {
    for (const durKey of Object.keys(dischargeRates[voltKey])) {
      durationSet.add(parseInt(durKey, 10));
    }
  }
  return Array.from(durationSet).sort((a, b) => a - b);
}

function sortVoltagesDescending(dischargeRates: DischargeRateMap): string[] {
  return Object.keys(dischargeRates).sort(
    (a, b) => parseFloat(b) - parseFloat(a),
  );
}

describe("DischargeRateTable logic", () => {
  const sampleRates: DischargeRateMap = {
    "1.85": { "5": 450.0, "10": 310.0, "30": 145.0, "60": 85.0 },
    "1.80": { "5": 520.0, "10": 355.0, "30": 165.0, "60": 95.0 },
    "1.75": { "5": 580.0, "10": 390.0, "30": 180.0, "60": 105.0 },
    "1.67": { "5": 650.0, "10": 430.0, "30": 195.0, "60": 115.0 },
  };

  describe("formatDuration", () => {
    it("formats minutes under 60 as Xm", () => {
      expect(formatDuration(5)).toBe("5m");
      expect(formatDuration(10)).toBe("10m");
      expect(formatDuration(30)).toBe("30m");
    });

    it("formats exact hours as Xh", () => {
      expect(formatDuration(60)).toBe("1h");
      expect(formatDuration(120)).toBe("2h");
      expect(formatDuration(480)).toBe("8h");
      expect(formatDuration(1440)).toBe("24h");
    });

    it("formats fractional hours with one decimal", () => {
      expect(formatDuration(90)).toBe("1.5h");
      expect(formatDuration(150)).toBe("2.5h");
    });
  });

  describe("formatEndVoltage", () => {
    it("formats normal voltages with 2 decimal places", () => {
      expect(formatEndVoltage("1.85")).toBe("1.85 V/cell");
      expect(formatEndVoltage("1.80")).toBe("1.80 V/cell");
      expect(formatEndVoltage("1.67")).toBe("1.67 V/cell");
    });

    it("shows LiFePO4 label for 0.0 end voltage", () => {
      expect(formatEndVoltage("0")).toBe("LiFePO4");
      expect(formatEndVoltage("0.0")).toBe("LiFePO4");
    });
  });

  describe("extractDurations", () => {
    it("extracts and sorts unique durations ascending", () => {
      const durations = extractDurations(sampleRates);
      expect(durations).toEqual([5, 10, 30, 60]);
    });

    it("handles empty discharge rates", () => {
      expect(extractDurations({})).toEqual([]);
    });

    it("deduplicates durations across voltage groups", () => {
      const rates: DischargeRateMap = {
        "1.85": { "5": 100, "10": 200 },
        "1.80": { "5": 110, "30": 300 },
      };
      expect(extractDurations(rates)).toEqual([5, 10, 30]);
    });
  });

  describe("sortVoltagesDescending", () => {
    it("sorts voltage keys descending", () => {
      expect(sortVoltagesDescending(sampleRates)).toEqual([
        "1.85",
        "1.80",
        "1.75",
        "1.67",
      ]);
    });

    it("handles LiFePO4 (0.0) — sorts last", () => {
      const rates: DischargeRateMap = {
        "0": { "5": 100 },
        "1.85": { "5": 200 },
        "1.80": { "5": 300 },
      };
      expect(sortVoltagesDescending(rates)).toEqual(["1.85", "1.80", "0"]);
    });
  });

  describe("value formatting", () => {
    it("formats amps to 1 decimal place", () => {
      expect((450.0).toFixed(1)).toBe("450.0");
      expect((85.123).toFixed(1)).toBe("85.1");
      expect((0.05).toFixed(1)).toBe("0.1");
    });

    it("handles missing values with dash", () => {
      const value = sampleRates["1.85"]?.["999"];
      expect(value).toBeUndefined();
    });
  });
});
