/**
 * EBATT-964 Sprint 1 — pin the NiCd method copy byte for byte, and pin ADR-083's record.
 *
 * Every literal here is retyped from the spec, never imported, so an accidental edit to the module
 * fails loudly (EBATT-424 A7). The ADR is parsed with the real generator parser, so a malformed header
 * fails in the scoped run rather than in the ADR drift suite.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import { parseAdrRecord } from "../../../scripts/lib/adr-records";
import {
  NICAD_COLDEST_SIZED_TEMP_C,
  NICAD_CONSTANT_POTENTIAL_NOTE,
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_RATING_BASIS_TEMP_C,
  NICAD_SHORT_TIME_WARNING,
  NICAD_STATE_OF_CHARGE_NOTE,
  NicadSizingInputError,
  nicadAgeingNote,
  nicadDeratingSourceNote,
} from "@/lib/calculations/shared/nicad-method";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const ADR_FILE = "ADR-083-nicd-temperature-derating.md";
const ADR_SOURCE = readFileSync(path.join(REPO_ROOT, "adr", ADR_FILE), "utf8");

const TABLE_NOTE =
  "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis, " +
  "with no credit above 20 °C (6.3.2); the capacity rating factor is the shipped generic NiCd " +
  "table, whose source is not recorded.";
const DATASHEET_NOTE =
  "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis, " +
  "with no credit above 20 °C (6.3.2).";
const STATE_OF_CHARGE_NOTE =
  "The battery is assumed fully charged when the discharge starts (IEEE Std 1115-2025 6.3.3.3).";
const CONSTANT_POTENTIAL_NOTE =
  "No correction for prolonged float charging applied (IEEE Std 1115-2025 6.4): the generic NiCd " +
  "table does not state its charging basis.";
const SHORT_TIME_WARNING =
  "Part of this duty cycle is shorter than the fastest published derating curve for this plate " +
  "type. The lowest published factor was used; confirm the cold short-time performance with the " +
  "battery manufacturer.";
const SOURCE_PREFIX = "Provisional temperature derating by discharge time";
const SOURCE_SUFFIX =
  "from Saft's Ni-Cd block battery technical manual (August 2018, section 6.4). It may not be " +
  "this battery manufacturer's data; IEEE Std 1115-2025 6.3.2 leaves the factors to the " +
  "manufacturer. Confirm them before ordering.";

describe("NiCd method copy (EBATT-964 Sprint 1)", () => {
  it("pins the rating basis and the coldest sized temperature", () => {
    expect(NICAD_RATING_BASIS_TEMP_C).toBe(20);
    expect(NICAD_COLDEST_SIZED_TEMP_C).toBe(-20);
  });

  it("pins every exported sentence byte for byte", () => {
    expect(NICAD_METHOD_NOTE_TABLE).toBe(TABLE_NOTE);
    expect(NICAD_METHOD_NOTE_DATASHEET).toBe(DATASHEET_NOTE);
    expect(NICAD_STATE_OF_CHARGE_NOTE).toBe(STATE_OF_CHARGE_NOTE);
    expect(NICAD_CONSTANT_POTENTIAL_NOTE).toBe(CONSTANT_POTENTIAL_NOTE);
    expect(NICAD_SHORT_TIME_WARNING).toBe(SHORT_TIME_WARNING);
  });

  it("pins the entered ageing note", () => {
    expect(nicadAgeingNote(1.25, true)).toBe(
      "Ageing factor 1.25 applied as entered (IEEE Std 1115-2025 6.3.3.4).",
    );
  });

  it("describes the 1.20 ageing default as eBatt's own, computed from the factor", () => {
    expect(nicadAgeingNote(1.2, false)).toBe(
      "Ageing factor 1.20 applied: an eBatt default, equal to replacement at about 83 % of " +
        "rated capacity. IEEE Std 1115-2025 6.3.3.4 sets no default.",
    );
    expect(nicadAgeingNote(1.25, false)).toContain("about 80 % of rated capacity");
  });

  it("pins all four derating source notes", () => {
    expect(nicadDeratingSourceNote("L")).toBe(
      `${SOURCE_PREFIX} for L-type pocket plate cells, ${SOURCE_SUFFIX}`,
    );
    expect(nicadDeratingSourceNote("M")).toBe(
      `${SOURCE_PREFIX} for M-type pocket plate cells, ${SOURCE_SUFFIX}`,
    );
    expect(nicadDeratingSourceNote("H")).toBe(
      `${SOURCE_PREFIX} for H-type pocket plate cells, ${SOURCE_SUFFIX}`,
    );
    expect(nicadDeratingSourceNote("unknown")).toBe(
      `${SOURCE_PREFIX} for the most cautious of the L, M and H pocket plate types, because the ` +
        `plate type is not known, ${SOURCE_SUFFIX}`,
    );
  });

  it("throws rather than invent a note for sintered plate", () => {
    expect(() => nicadDeratingSourceNote("sintered")).toThrow(
      "no derating source note for sintered plate",
    );
  });

  it("keeps every exported sentence free of section signs, IEEE 485 and P3163", () => {
    const strings = [
      NICAD_METHOD_NOTE_TABLE,
      NICAD_METHOD_NOTE_DATASHEET,
      NICAD_STATE_OF_CHARGE_NOTE,
      NICAD_CONSTANT_POTENTIAL_NOTE,
      NICAD_SHORT_TIME_WARNING,
      nicadAgeingNote(1.25, true),
      nicadAgeingNote(1.2, false),
      nicadDeratingSourceNote("L"),
      nicadDeratingSourceNote("M"),
      nicadDeratingSourceNote("H"),
      nicadDeratingSourceNote("unknown"),
    ];
    for (const text of strings) {
      expect(text).not.toContain("§");
      expect(text).not.toContain("IEEE Std 485");
      expect(text).not.toContain("IEEE 485");
      expect(text).not.toContain("P3163");
    }
  });

  it("gives the input error its own name", () => {
    const error = new NicadSizingInputError("too cold");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("NicadSizingInputError");
    expect(error.message).toBe("too cold");
  });
});

describe("ADR-083 record (EBATT-964 Sprint 1)", () => {
  it("parses as ADR-083, Proposed, dated 2026-12-12", () => {
    const row = parseAdrRecord(ADR_FILE, ADR_SOURCE);
    expect(row.slug).toBe("ADR-083-nicd-temperature-derating");
    expect(row.number).toBe("083");
    expect(row.statusSummary).toBe("Proposed");
    expect(row.date).toBe("2026-12-12");
  });

  it("records the three things the standard does not give", () => {
    for (const phrase of ["no temperature table", "no state-of-charge table", "no ageing default"]) {
      expect(ADR_SOURCE, `missing phrase: ${phrase}`).toContain(phrase);
    }
  });

  it("quotes no standard text: no blockquote and no fenced code block", () => {
    for (const line of ADR_SOURCE.split("\n")) {
      expect(line.startsWith(">"), `blockquote: ${line}`).toBe(false);
      expect(line.startsWith("```"), `fenced code: ${line}`).toBe(false);
    }
  });

  it("never claims an unnegated IEEE 485 attribution", () => {
    const lines = ADR_SOURCE.split("\n").filter((line) => /IEEE (Std )?485/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.toLowerCase(), `unnegated IEEE 485 claim: ${line}`).toMatch(
        /\b(not|no|outside|out of|may not|never)\b/,
      );
    }
  });
});
