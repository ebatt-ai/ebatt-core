/**
 * EBATT-894 Sprint 1: the pure engineering-charge vocabularies and the generated re-export.
 * Imports the module directly — no D1, no server-only, no mock.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ENGINEERING_CHARGE_ACTIONS,
  ENGINEERING_CHARGE_EVENTS,
  ENGINEERING_CHARGE_MAX_MINOR,
  ENGINEERING_CHARGE_STATUSES,
  ENGINEERING_CHARGE_TEXT_MAX,
  OPEN_CHARGE_STATUSES,
  TERMINAL_CHARGE_STATUSES,
  WAIVER_BASES,
  parseMajorToMinor,
} from "@/lib/engineering-charge/types";

const typesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

describe("engineering-charge vocabularies (EBATT-894)", () => {
  it("7: terminal and open statuses are disjoint and cover every status", () => {
    const terminal = new Set(TERMINAL_CHARGE_STATUSES);
    for (const status of OPEN_CHARGE_STATUSES) expect(terminal.has(status)).toBe(false);
    const union = new Set([...TERMINAL_CHARGE_STATUSES, ...OPEN_CHARGE_STATUSES]);
    expect(union).toEqual(new Set(ENGINEERING_CHARGE_STATUSES));
  });

  it("8: events are every action plus credited; the five waiver bases include relationship", () => {
    expect([...ENGINEERING_CHARGE_EVENTS]).toEqual([...ENGINEERING_CHARGE_ACTIONS, "credited"]);
    expect([...WAIVER_BASES]).toHaveLength(5);
    expect(WAIVER_BASES).toContain("relationship");
  });

  it("9: the amount and text bounds are pinned", () => {
    expect(ENGINEERING_CHARGE_MAX_MINOR).toBe(100_000_000);
    expect(ENGINEERING_CHARGE_TEXT_MAX).toBe(1000);
  });

  it("10: generated/types.ts re-exports the module and declares no EngineeringChargeRow interface", () => {
    expect(typesSource).toContain('from "@/lib/engineering-charge/types";');
    expect(typesSource).not.toMatch(/interface\s+EngineeringChargeRow/);
  });
});

describe("parseMajorToMinor (EBATT-901 A5)", () => {
  it("parses integer and 1–2 decimal major amounts to integer minor units", () => {
    expect(parseMajorToMinor("12")).toBe(1200);
    expect(parseMajorToMinor("12.5")).toBe(1250);
    expect(parseMajorToMinor("12.05")).toBe(1205);
    expect(parseMajorToMinor(" 12.5 ")).toBe(1250);
    expect(parseMajorToMinor("0")).toBe(0);
    expect(parseMajorToMinor("1234.56")).toBe(123456);
  });

  it("returns null for exponents, hex, signs, three decimals, blank and the 8-digit ceiling", () => {
    expect(parseMajorToMinor("1e3")).toBeNull();
    expect(parseMajorToMinor("0x10")).toBeNull();
    expect(parseMajorToMinor(" -5 ")).toBeNull();
    expect(parseMajorToMinor("1.239")).toBeNull();
    expect(parseMajorToMinor("")).toBeNull();
    expect(parseMajorToMinor("12345678")).toBeNull();
  });
});
