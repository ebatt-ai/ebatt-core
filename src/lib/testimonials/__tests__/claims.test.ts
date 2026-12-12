import { describe, expect, it } from "vitest";
import {
  checkClaims,
  CLAIM_CLASSES,
  CLAIMS_VERSION,
  PANEL_CLAIM_CLASSES,
} from "../claims";
import type { ClaimClass } from "../claims";

interface RefusedCase {
  words: string;
  expected: ClaimClass;
  names?: string[];
}

const NAMES = ["Northvolt", "ABB", "Meridian Batteries", "CATL", "LG Energy"];

const REFUSED: readonly RefusedCase[] = [
  { words: "the design passed inspection first time", expected: "compliance" },
  { words: "IEEE 485 compliant out of the box", expected: "compliance" },
  { words: "certified for grid connection", expected: "compliance" },
  { words: "the auditor approved the design", expected: "compliance" },
  { words: "signed off by the network operator", expected: "compliance" },
  { words: "made our battery room safe", expected: "safety" },
  { words: "no thermal runaway risk", expected: "safety" },
  { words: "there is no fire risk", expected: "safety" },
  { words: "hazardous gases are handled", expected: "safety" },
  { words: "explosion-proof installation", expected: "safety" },
  { words: "saved us 30% on cells", expected: "savings" },
  { words: "three times faster than our spreadsheet", expected: "savings" },
  { words: "cut costs by $5,000", expected: "savings" },
  { words: "reduced labour by 4 hours", expected: "savings" },
  { words: "3x fewer errors", expected: "savings" },
  { words: "the best sizing tool there is", expected: "superlatives" },
  { words: "better than anything else", expected: "superlatives" },
  { words: "the only tool that does this", expected: "superlatives" },
  { words: "cheaper than the alternatives", expected: "superlatives" },
  { words: "faster than doing it by hand", expected: "superlatives" },
  { words: "Northvolt cells sized in ten minutes", expected: "names", names: NAMES },
  { words: "the ABB switchgear fitted", expected: "names", names: NAMES },
  { words: "Meridian Batteries supplied the string", expected: "names", names: NAMES },
  { words: "we compared it to CATL's datasheet", expected: "names", names: NAMES },
  { words: "LG Energy data matched", expected: "names", names: NAMES },
];

interface PassedCase {
  words: string;
  names?: string[];
  exemptNames?: string[];
}

const PASSED: readonly PassedCase[] = [
  { words: "the IEEE 485 sizing walked me through every factor" },
  { words: "the venting result showed me exactly where the extract fan goes" },
  { words: "sized a 48 V string in ten minutes" },
  { words: "eBatt.ai turned a morning of spreadsheets into ten minutes" },
  { words: "I'll use it on the next job" },
  { words: "it only took ten minutes to size the string" },
  {
    words: "at Meridian Energy we sized the string in ten minutes",
    names: ["Meridian Energy"],
    exemptNames: ["Meridian Energy"],
  },
  { words: "the battery room layout dropped straight into our drawing set" },
  { words: "the PDF report was ready before the client call" },
  { words: "we ran the hydrogen venting check and knew where the louvres went" },
  { words: "the UPS and RAPS calculators share the same inputs" },
  { words: "I could compare a few cells side by side" },
  { words: "the equipment rack view made the cabinet clear to the electrician" },
  { words: "exporting the design gave the installer something to work from" },
  { words: "the assistant explained the factor table in plain words" },
  { words: "searching the catalogue found the maker's datasheet" },
  { words: "the layout view avoided a phone call" },
  { words: "the discharge table matched the supplier's sheet to the volt" },
  { words: "the string sizing reviewed cleanly with our engineer" },
  { words: "the panel let me check each factor before I sent it" },
  { words: "the report export included the assumptions page" },
  { words: "the calculation followed the standard step by step" },
  { words: "the ventilation numbers matched our consultant's estimate" },
  { words: "converting the duty cycle took a few minutes" },
  { words: "the new project set-up suited the way we already work" },
];

describe("EBATT-961 — claims@1 refusal gate", () => {
  it("refuses all 25 cases with the expected class and a non-empty span", () => {
    expect(REFUSED).toHaveLength(25);
    for (const testCase of REFUSED) {
      const matches = checkClaims({ words: testCase.words, names: testCase.names ?? [] });
      const match = matches.find((candidate) => candidate.class === testCase.expected);
      expect(match, `"${testCase.words}" did not refuse as ${testCase.expected}`).toBeDefined();
      expect(match?.text.length, `"${testCase.words}" has an empty span`).toBeGreaterThan(0);
      expect(match?.end).toBe((match?.start ?? 0) + (match?.text.length ?? 0));
    }
  });

  it("passes at least 22 of the 25 experience cases (the plan aims for all 25)", () => {
    expect(PASSED).toHaveLength(25);
    const clean = PASSED.filter((testCase) => checkClaims({
      words: testCase.words,
      names: testCase.names ?? [],
      exemptNames: testCase.exemptNames,
    }).length === 0);
    expect(clean.length).toBeGreaterThanOrEqual(22);
  });
});

describe("EBATT-961 — names and the C14 exemption (A1)", () => {
  const A1_NAMES = ["Northvolt", "ABB", "Meridian Batteries"];

  it("does not let a one-letter company exempt every listed name", () => {
    const matches = checkClaims({
      words: "Northvolt cells sized in ten minutes",
      names: A1_NAMES,
      exemptNames: ["a"],
    });
    expect(matches.some((match) => match.class === "names")).toBe(true);
  });

  it("does not treat a name as a whole-word part of a longer exempt company", () => {
    const matches = checkClaims({
      words: "ABB switchgear in the room",
      names: A1_NAMES,
      exemptNames: ["Abbott Engineering"],
    });
    expect(matches.some((match) => match.class === "names")).toBe(true);
  });

  it("does not exempt a listed name that merely contains an exempt term", () => {
    const matches = checkClaims({
      words: "Meridian Batteries supplied the string",
      names: A1_NAMES,
      exemptNames: ["Meridian"],
    });
    expect(matches.some((match) => match.class === "names")).toBe(true);
  });

  it("exempts a listed name that is a whole-word part of the author's company", () => {
    const matches = checkClaims({
      words: "at Meridian we sized it",
      names: ["Meridian"],
      exemptNames: ["Meridian Energy"],
    });
    expect(matches).toEqual([]);
  });

  it("matches names case-insensitively and reports the observed span", () => {
    const matches = checkClaims({ words: "northvolt cells", names: NAMES });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ class: "names", start: 0, end: 9, text: "northvolt" });
  });

  it("never refuses eBatt or eBatt.ai as a listed name", () => {
    expect(checkClaims({
      words: "eBatt.ai made it fast",
      names: ["eBatt", "eBatt.ai"],
    })).toEqual([]);
  });

  it("skips a listed name equal to the home tenant name", () => {
    expect(checkClaims({
      words: "Meridian Batteries supplied it",
      names: ["Meridian Batteries"],
      homeTenantName: "Meridian Batteries",
    })).toEqual([]);
  });
});

describe("EBATT-961 — claims@1 vocabulary", () => {
  it("pins the version and the five classes", () => {
    expect(CLAIMS_VERSION).toBe("claims@1");
    expect(CLAIM_CLASSES).toEqual(["compliance", "safety", "savings", "superlatives", "names"]);
  });

  it("runs the first four classes in the panel and keeps names server-side", () => {
    expect(PANEL_CLAIM_CLASSES).toEqual(CLAIM_CLASSES.slice(0, 4));
    expect(PANEL_CLAIM_CLASSES).not.toContain("names");
  });
});
