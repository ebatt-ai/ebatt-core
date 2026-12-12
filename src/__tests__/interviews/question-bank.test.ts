/**
 * EBATT-710 Sprint 2, SPEC:481-486 cases 1-5 (amendments A3 and A4). The set membership rule is
 * `G@n` = the guide's own entries with `since <= n` and (`retired` undefined or `> n`), in `order`,
 * followed by the common entries; the current set is the highest `since`/`retired` of the guide's
 * own entries, so A4 resolves to `A4@2` and every other guide to `@1`. Case 5 is the Sprint-2
 * narrow form of A4 (the five content modules that exist now); Sprint 5 replaces it with the
 * transitive walker in respondent-view.test.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  INTERVIEW_BANK_GUIDE_IDS, bankSet, currentSetNumber, currentSetVersion, findQuestion,
  isBankGuideId, parseSetVersion,
} from "@/lib/interviews/content/question-bank";

const CONTENT_DIR = join(process.cwd(), "src/lib/interviews/content");
const readSource = (file: string): string => readFileSync(join(CONTENT_DIR, file), "utf-8");

describe("EBATT-710 Sprint 2 — question set lookup", () => {
  it("returns A4@2 by default with 12 ids ending CC.01", () => {
    const set = bankSet("A4");
    expect(set).not.toBeNull();
    expect(set!.version).toBe("A4@2");
    expect(set!.currentVersion).toBe("A4@2");
    expect(set!.contentStatus).toBe("draft");
    expect(set!.questions.map((q) => q.id)).toEqual([
      "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07",
      "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
    ]);
  });

  it("returns A4@1 pinned with 8 ids while currentVersion stays A4@2", () => {
    const set = bankSet("A4", "A4@1");
    expect(set).not.toBeNull();
    expect(set!.version).toBe("A4@1");
    expect(set!.currentVersion).toBe("A4@2");
    expect(set!.contentStatus).toBe("draft");
    expect(set!.questions.map((q) => q.id)).toEqual([
      "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06", "A4.07", "CC.01",
    ]);
  });

  it("returns the documented count for every guide's current set", () => {
    const counts: Record<string, number> = { A1: 8, A2: 7, A3: 7, A4: 12, A5: 6, A6: 4, A7: 6 };
    for (const guide of INTERVIEW_BANK_GUIDE_IDS) {
      const set = bankSet(guide);
      expect(set, guide).not.toBeNull();
      expect(set!.questions.length, guide).toBe(counts[guide]);
      expect(set!.questions.at(-1)!.id, guide).toBe("CC.01");
      expect(set!.version, guide).toBe(guide === "A4" ? "A4@2" : `${guide}@1`);
      expect(set!.contentStatus, guide).toBe("draft");
    }
    expect(currentSetNumber("A4")).toBe(2);
    expect(currentSetVersion("A4")).toBe("A4@2");
    expect(currentSetNumber("A1")).toBe(1);
  });

  it("returns null for an unknown guide or version", () => {
    expect(bankSet("NS")).toBeNull();
    expect(bankSet("A9")).toBeNull();
    expect(bankSet("CC")).toBeNull();
    expect(bankSet("A4", "A4@3")).toBeNull();
    expect(bankSet("A4", "A4@0")).toBeNull();
    expect(bankSet("A4", "A4@")).toBeNull();
    expect(bankSet("A4", "A1@1")).toBeNull();
    expect(parseSetVersion("A4@2")).toEqual({ guideId: "A4", setNumber: 2 });
    expect(parseSetVersion("NS@1")).toBeNull();
    expect(isBankGuideId("A4")).toBe(true);
    expect(isBankGuideId("NS")).toBe(false);
    expect(isBankGuideId("A9")).toBe(false);
    expect(isBankGuideId("a4")).toBe(false);
    expect(findQuestion("A4.08")?.since).toBe(2);
    expect(findQuestion("CC.01")).not.toBeNull();
    expect(findQuestion("A4.12")).toBeNull();
  });

  it("does not import question-tags from any content module", () => {
    // An import specifier, not a prose mention: bank-entry.ts's Sprint 1 header names the module.
    const IMPORTS_TAGS = /(?:from\s*|import\(\s*)["'][^"']*question-tags["']/;
    for (const file of [
      "bank-entry.ts", "bank-a1-a3.ts", "bank-a4-a7.ts", "bank-common.ts", "question-bank.ts",
    ]) {
      expect(readSource(file), file).not.toMatch(IMPORTS_TAGS);
    }
  });
});
