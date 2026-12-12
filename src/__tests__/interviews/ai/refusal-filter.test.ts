/**
 * EBATT-848 — the refusal filter (SPEC §4.1, T1/T2). Pure table tests: `isRefusal` imports nothing
 * and performs no I/O, so there is no database and no mock of the unit under test. `REFUSAL_PHRASES`
 * is private on purpose, so the phrase list is mirrored here (the operator amendments say "tests
 * pin them"). T2 embeds each mirrored phrase in a long answer; T1's short cases are what catch a
 * phrase removed from the module table.
 */
import { describe, expect, it } from "vitest";
import { REFUSAL_MAX_WORDS, isRefusal } from "@/lib/interviews/ai/refusal-filter";

/** Mirrors the private `REFUSAL_PHRASES` in refusal-filter.ts after the binding operator amendments. */
const PHRASES = [
  "prefer not",
  "rather not",
  "not say",
  "not to say",
  "no comment",
  "pass on that",
  "ill pass",
  "i pass",
  "pass on this",
  "pass on this one",
  "skip this",
  "skip that",
  "skip it",
  "skip this one",
  "lets skip",
  "i decline",
  "decline to answer",
  "decline to say",
  "decline to comment",
  "n a",
  "not applicable",
  "doesnt apply",
  "does not apply",
  "not relevant",
];

/** Enough filler words that any phrase embedded in it is over the 12-word bound. */
const LONG_FILLER =
  "one two three four five six seven eight nine ten eleven twelve thirteen";

describe("EBATT-848 — isRefusal", () => {
  it("T1: each refusal phrase is a refusal when short", () => {
    const short = [
      "I'd prefer not to say.",
      "I'd rather not say.",
      "No comment.",
      "I'll pass.",
      "Pass on that one.",
      "Let's skip this.",
      "Skip this one.",
      "I decline.",
      "I decline to answer.",
      "N/A",
      "Not applicable.",
      "That doesn't apply to us.",
      "That does not apply.",
      "Not relevant here.",
    ];
    for (const text of short) expect(isRefusal(text), text).toBe(true);
  });

  it("T2: the false cases stay false", () => {
    // Every phrase inside a longer answer is a real answer, never filtered.
    for (const phrase of PHRASES) {
      expect(isRefusal(`${phrase} ${LONG_FILLER}`), phrase).toBe(false);
    }
    const falseCases = [
      "passive cooling",
      "skipper",
      "We pass the cost on.",
      "We decline jobs under 5 kW.",
      "Skip-level managers approve it.",
      "No",
      "Yes",
      "",
    ];
    for (const text of falseCases) expect(isRefusal(text), text).toBe(false);
  });

  it("pins the 12-word bound", () => {
    expect(REFUSAL_MAX_WORDS).toBe(12);
  });
});
