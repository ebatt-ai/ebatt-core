// @vitest-environment node
/**
 * EBATT-BUGFIX-3047 — pin the approved LFP-1 caveat copy and prove it is shared.
 *
 * The body is assembled from the strings the paid PDF already prints, so this
 * test pins those literals byte-for-byte and asserts the notice is built from
 * the same bindings, not a copy. It fails if the move to `constants-public.ts`
 * changes one character or if the section starts holding its own duplicate.
 */
import { describe, it, expect } from "vitest";

import {
  LFP1_ACCURACY_NOTICE,
  LFP_METHOD_NOTES,
  LFP_SCOPE_LINE,
} from "@/lib/calculations/shared/constants-public";
import {
  LFP_METHOD_NOTES as SECTION_METHOD_NOTES,
  LFP_SCOPE_LINE as SECTION_SCOPE_LINE,
} from "@/components/tools/IEEE485LithiumReportSection";

describe("EBATT-BUGFIX-3047 — LFP-1 accuracy notice copy", () => {
  it("keeps the scope line byte-identical to the approved PDF copy", () => {
    expect(LFP_SCOPE_LINE).toBe(
      "Sizes one standby discharge from full charge. It does not size daily cycling (BESS, RAPS), recharge time or cycle life.",
    );
  });

  it("keeps the four method notes byte-identical to the approved PDF copy", () => {
    expect(LFP_METHOD_NOTES).toEqual([
      "Usable capacity is the share the load can draw at these rates before the BMS or the load's minimum voltage ends the discharge.",
      "Take usable capacity, cold capacity, end of life, the minimum discharge temperature and every current rating from the manufacturer. The defaults are typical figures, not a datasheet.",
      "Check the bus voltage during the last load against the supplier's discharge curve.",
      "To compare this result with another calculator, compare the factors first. A different end-of-life figure or design margin changes the answer in direct proportion.",
    ]);
  });

  it("re-exports the same bindings from the PDF section", () => {
    expect(SECTION_SCOPE_LINE).toBe(LFP_SCOPE_LINE);
    expect(SECTION_METHOD_NOTES).toBe(LFP_METHOD_NOTES);
  });

  it("builds the body from the scope line, the manufacturer-data note and the verification sentence", () => {
    expect(LFP1_ACCURACY_NOTICE.heading).toBe("Basis of the LFP-1 sizing");
    expect(LFP1_ACCURACY_NOTICE.body).toBe(
      [
        LFP_SCOPE_LINE,
        LFP_METHOD_NOTES[1],
        "Have results independently verified before relying on them for procurement.",
      ].join(" "),
    );
  });

  it("cites no IEEE, IEC or P3163 standard", () => {
    const notice = `${LFP1_ACCURACY_NOTICE.heading} ${LFP1_ACCURACY_NOTICE.body}`;
    expect(notice).not.toMatch(/\bIEEE\b|\bIEC\b|P3163/);
  });
});
