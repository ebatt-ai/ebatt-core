/**
 * EBATT-782 (#714, ruling F; ADR-016 (j.ii)) — Sprint 1: the Kt provenance note
 * builder `ktProvenanceNote`, cases 1-7 of the spec, plus a pin on the shared
 * prefix's value.
 *
 * Every expected string is RETYPED here, never built from the constants, so a
 * typo in a phrase constant (a curly apostrophe, a lost leading ", ") fails at
 * once instead of being compared against itself.
 *
 * The engine does not call the builder until Sprint 2; Sprint 1 keeps every
 * `complianceNotes` array byte-identical (the full-note pins elsewhere prove it).
 */
import { describe, it, expect, vi } from "vitest";

// `ieee485-rating-basis.ts` carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede every subject import.
// Precedent: ieee485-rating-basis.test.ts:16-19.
vi.mock("server-only", () => ({}));

import { ktProvenanceNote } from "@/lib/calculations/server/ieee485-rating-basis";
import { IEEE485_KT_PROVENANCE_PREFIX } from "@/lib/calculations/shared/constants-public";
import type { KtTier } from "@/lib/calculations/shared/sizing-provenance";

const METHOD_CLAUSE = "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3";
const NOTE_OPENING =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from ";

const TABLE_PHRASE =
  "the generic per-chemistry table, whose source is not recorded";
const ENVELOPE_PHRASE =
  "the conservative class envelope derived from the measured discharge series in the eBatt catalogue";
const DATASHEET_PHRASE = "this product's own measured datasheet discharge curve";

const TABLE_NOTE_VRLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).";
const ENVELOPE_NOTE_VRLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue (VRLA).";
const DATASHEET_NOTE_VRLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from this product's own measured datasheet discharge curve (VRLA).";
const ENVELOPE_TABLE_NOTE_VRLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue and the generic per-chemistry table, whose source is not recorded, each for some periods of the governing section (VRLA).";
const THREE_TIER_NOTE_VRLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from this product's own measured datasheet discharge curve, the conservative class envelope derived from the measured discharge series in the eBatt catalogue and the generic per-chemistry table, whose source is not recorded, each for some periods of the governing section (VRLA).";
const TABLE_NOTE_VLA =
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VLA (Flooded)).";

const PHRASE_BY_TIER: Readonly<Record<KtTier, string>> = {
  datasheet: DATASHEET_PHRASE,
  envelope: ENVELOPE_PHRASE,
  table: TABLE_PHRASE,
};
const TIERS: readonly KtTier[] = ["datasheet", "envelope", "table"];

describe("EBATT-782 ktProvenanceNote — one tier", () => {
  it("should name the generic table when only the table governed (case 1)", () => {
    expect(ktProvenanceNote("VRLA", ["table"])).toBe(TABLE_NOTE_VRLA);
  });

  it("should name the class envelope when only the envelope governed (case 2)", () => {
    expect(ktProvenanceNote("VRLA", ["envelope"])).toBe(ENVELOPE_NOTE_VRLA);
  });

  it("should name the product's own curve when only the datasheet governed (case 3)", () => {
    expect(ktProvenanceNote("VRLA", ["datasheet"])).toBe(DATASHEET_NOTE_VRLA);
  });

  it.each(TIERS)(
    "should name the %s tier's source and no other tier's (case 4)",
    (tier) => {
      const note = ktProvenanceNote("VRLA", [tier]);
      expect(note).toContain(PHRASE_BY_TIER[tier]);
      for (const other of TIERS.filter((t) => t !== tier)) {
        expect(note, `${tier} note names the ${other} tier`).not.toContain(
          PHRASE_BY_TIER[other],
        );
      }
    },
  );
});

describe("EBATT-782 ktProvenanceNote — several tiers and the empty section", () => {
  it("should ignore input order and duplicates (case 5)", () => {
    expect(ktProvenanceNote("VRLA", ["table", "envelope", "table"])).toBe(
      ENVELOPE_TABLE_NOTE_VRLA,
    );
  });

  it("should list all three tiers in tier order with the mixed suffix (case 6)", () => {
    expect(ktProvenanceNote("VRLA", ["table", "envelope", "datasheet"])).toBe(
      THREE_TIER_NOTE_VRLA,
    );
  });

  it("should fall back to the table when no section governs (case 6)", () => {
    expect(ktProvenanceNote("VLA (Flooded)", [])).toBe(TABLE_NOTE_VLA);
  });
});

describe("EBATT-782 ktProvenanceNote — retired wording (case 7)", () => {
  const outputs: readonly string[] = [
    ktProvenanceNote("VRLA", ["table"]),
    ktProvenanceNote("VRLA", ["envelope"]),
    ktProvenanceNote("VRLA", ["datasheet"]),
    ktProvenanceNote("VRLA", ["table", "envelope", "table"]),
    ktProvenanceNote("VRLA", ["table", "envelope", "datasheet"]),
    ktProvenanceNote("VLA (Flooded)", []),
  ];

  it.each(outputs)("should carry no retired clause: %s", (note) => {
    expect(note).not.toContain("in-repo battery catalogue");
    expect(note).not.toContain("except where capped");
    expect(note).not.toContain("Annex");
    expect(note.startsWith(NOTE_OPENING)).toBe(true);
  });
});

describe("EBATT-782 IEEE485_KT_PROVENANCE_PREFIX — the method clause", () => {
  it("should be the method clause alone, with no data source", () => {
    expect(IEEE485_KT_PROVENANCE_PREFIX).toBe(METHOD_CLAUSE);
  });

  it("should rebuild the old full prefix with the engine's Sprint 1 legacy clause", () => {
    // The engine's module-private LEGACY_KT_SOURCE_CLAUSE, retyped. If the prefix
    // and that clause drift apart, every full-note pin goes red; this fails first.
    const legacyClause = "; values from the in-repo battery catalogue";
    const oldPrefix =
      "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the in-repo battery catalogue";
    expect(`${IEEE485_KT_PROVENANCE_PREFIX}${legacyClause}`).toBe(oldPrefix);
  });
});
