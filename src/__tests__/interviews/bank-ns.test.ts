/**
 * EBATT-723 Sprint 1, plan §7.1 cases 1-6: the registration survey's content set NS@1. The five
 * texts are PRD §9.4's draft word for word, held literally here (never read from the PRD at test
 * time), and pinned by sha256 so a wording change without a new rev fails. Amendment A1: nothing in
 * the module (source included) may match H\d+, K\d+ or OD-\d+.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NS_GUIDE_ID, NS_QUESTIONS, NS_SET_VERSION, type NeedsSurveyQuestion,
} from "@/lib/interviews/content/bank-ns";
import {
  bankSet, needsSurveySet, parseSetVersion,
} from "@/lib/interviews/content/question-bank";

const PRD_TEXTS: Readonly<Record<string, string>> = {
  "NS.01": "What does your firm do?",
  "NS.02": "Which sectors do you serve?",
  "NS.03": "What brought you to eBatt today?",
  "NS.04": "What do you use today for sizing or quoting?",
  "NS.05": "What would this have to do for you to pay for it?",
};

/** sha256(text) first 16 hex characters, computed from PRD §9.4 at 9c3d7d579. */
const FINGERPRINTS: Readonly<Record<string, string>> = {
  "NS.01": "85ed5fa7dc02b995",
  "NS.02": "e0983373d688715d",
  "NS.03": "426652451475dda7",
  "NS.04": "3e34dc02a86eca36",
  "NS.05": "918fa92bfb460032",
};

function fingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

const SOURCE = readFileSync(
  join(process.cwd(), "src/lib/interviews/content/bank-ns.ts"), "utf-8",
);

describe("EBATT-723 Sprint 1 — NS content set", () => {
  it("should hold NS.01-NS.05 in order, rev 1, core false, with the PRD §9.4 wording", () => {
    expect(NS_QUESTIONS.map((q) => q.id)).toEqual(["NS.01", "NS.02", "NS.03", "NS.04", "NS.05"]);
    expect(NS_QUESTIONS.map((q) => q.order)).toEqual([1, 2, 3, 4, 5]);
    for (const question of NS_QUESTIONS) {
      expect(question.rev, question.id).toBe(1);
      expect(question.core, question.id).toBe(false);
      expect(question.text, question.id).toBe(PRD_TEXTS[question.id]);
    }
  });

  it("should assign the answer kinds PRD §9.4's Answer column names", () => {
    expect(NS_QUESTIONS.map((q) => q.answerKind)).toEqual(["role", "sectors", "text", "text", "text"]);
  });

  it("should expose NS@1 through needsSurveySet and null for every other version", () => {
    for (const set of [needsSurveySet(), needsSurveySet("NS@1")]) {
      expect(set).not.toBeNull();
      expect(set!.guideId).toBe("NS");
      expect(set!.version).toBe("NS@1");
      expect(set!.contentStatus).toBe("draft");
      expect(set!.questions.map((q) => q.id)).toEqual(NS_QUESTIONS.map((q) => q.id));
      expect(set!.questions.map((q) => q.order)).toEqual(NS_QUESTIONS.map((q) => q.order));
    }
    expect(needsSurveySet("NS@2")).toBeNull();
    expect(needsSurveySet("A4@2")).toBeNull();
  });

  it("should keep NS out of the bank (decision 1): bankSet and parseSetVersion refuse it", () => {
    expect(bankSet("NS")).toBeNull();
    expect(parseSetVersion("NS@1")).toBeNull();
    expect(NS_GUIDE_ID).toBe("NS");
    expect(NS_SET_VERSION).toBe("NS@1");
  });

  it("should leak no tag, hypothesis or OD reference in any text or in the module source", () => {
    const text = NS_QUESTIONS.map((q) => q.text).join("\n");
    for (const [label, subject] of [["texts", text], ["source", SOURCE]] as const) {
      expect(subject, label).not.toMatch(/H\d+/);
      expect(subject, label).not.toMatch(/K\d+/);
      expect(subject, label).not.toMatch(/OD-\d+/);
    }
  });

  it("should pin each entry's text fingerprint, so a rewording needs a new rev", () => {
    expect(Object.keys(FINGERPRINTS)).toHaveLength(5);
    const typed: readonly NeedsSurveyQuestion[] = NS_QUESTIONS;
    for (const question of typed) {
      expect(fingerprint(question.text), question.id).toBe(FINGERPRINTS[question.id]);
    }
  });
});
