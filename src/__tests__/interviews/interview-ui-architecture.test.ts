/**
 * EBATT-716 Sprint 3, SPEC §5 case 9 + amendment A3 (plan §34.4): the interview surface's import
 * policy, read from the files at test time.
 *
 * Two rules, both about what a respondent-side module may pull in:
 *  - no bank, tag, feedback, AI, comms, server-only or answer-writing module at all (case 9), and
 *  - inside `src/lib/interviews/`, anything other than the runtime-allowed request libraries
 *    (`interview-api.ts`, `interview-screens.ts`, `needs-survey-api.ts` and, since EBATT-732
 *    Sprint 1, `interview-chat-request.ts`) is imported as types only, as a whole-statement
 *    `import type` (A3). An inline `{ type X }` fails: the type must not be able to become a
 *    runtime binding.
 *
 * The component directory is listed at test time, so Sprints 4-6 are covered without editing this
 * file. Each parser has a fixture self-test, so a broken matcher cannot make the suite pass
 * vacuously.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

const PAGE_FILE = "src/app/interview/page.tsx";
const COMPONENT_DIR = "src/components/interview";
const LIB_DIR = "src/lib/interviews/";
const RUNTIME_ALLOWED = [
  "interview-api.ts", "interview-screens.ts", "needs-survey-api.ts",
  "interview-chat-request.ts", // EBATT-732 Sprint 1: the chat request library.
  "local-time.ts", // EBATT-838: the shared stored-stamp formatter (pure, imports nothing).
];

/** Modules no respondent-side file may name, in a specifier or in its resolved target. */
const BANNED = [
  "content/question-tags", "content/question-bank",
  "content/bank-a1-a3", "content/bank-a4-a7", "content/bank-common",
  "src/lib/feedback/", "src/lib/ai/", "src/lib/comms/",
  "server-only", "consent-queries", "answer-writer",
  // A7 (EBATT-723): the survey's content set, the answer writer and the server module. The last
  // one also catches a type-only import of it, which the RUNTIME_ALLOWED rule would let through.
  "content/bank-ns", "needs-survey-writer", "needs-survey.ts",
];

/**
 * Modules allowed only as a whole-statement `import type`. `respondent-state` is A3's rule;
 * `content/bank-entry` is the bank's type-and-id module (no question text) that the frozen
 * Sprint-1 `interview-api.ts` imports for `InterviewBankGuideId`, so it is held to the same rule
 * rather than dropping the Sprint-1 file from the surface.
 */
const TYPE_ONLY = ["/respondent-state.ts", "/content/bank-entry.ts"];

export interface ParsedImport {
  statement: string;
  specifier: string;
  typeOnly: boolean;
}

/** Block and line comments removed, so prose naming a banned module is not a hit. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/** Whole import statements, multi-line included: `import … from "x";`, `import type …`, `import "x";`. */
export function importsOf(source: string): ParsedImport[] {
  const found: ParsedImport[] = [];
  for (const match of stripComments(source).matchAll(/^[ \t]*import\b[^;]*?["']([^"']+)["']/gm)) {
    const statement = match[0];
    found.push({
      statement,
      specifier: match[1],
      typeOnly: /^[ \t]*import[ \t]+type[ \t]/.test(statement),
    });
  }
  return found;
}

/** Root-relative target of an `@/…` or relative specifier, else null (a package). */
export function targetOf(specifier: string, importer: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = `src/${specifier.slice(2)}`;
  else if (specifier.startsWith(".")) base = normalize(join(dirname(importer), specifier));
  else return null;
  if (extname(base) !== "") return base;
  const candidates = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];
  return candidates.find((candidate) => existsSync(candidate)) ?? `${base}.ts`;
}

/** Every policy breach in one source, in the reviewer's terms. */
export function policyViolations(source: string, importer: string): string[] {
  const violations: string[] = [];
  const body = stripComments(source);
  for (const parsed of importsOf(source)) {
    const target = targetOf(parsed.specifier, importer);
    for (const banned of BANNED) {
      if (parsed.specifier.includes(banned) || (target !== null && target.includes(banned))) {
        violations.push(`${importer} imports ${banned} via "${parsed.specifier}"`);
      }
    }
    if (target !== null && TYPE_ONLY.some((module) => target.endsWith(module)) && !parsed.typeOnly) {
      violations.push(`${importer} imports a type-only module at runtime: "${parsed.statement.trim()}"`);
    }
    if (target !== null && target.startsWith(LIB_DIR) && !RUNTIME_ALLOWED.some(
      (allowed) => target === `${LIB_DIR}${allowed}`)) {
      if (!parsed.typeOnly) {
        violations.push(`${importer} imports ${target} at runtime: "${parsed.statement.trim()}"`);
      }
    }
  }
  if (/\bconsole\./.test(body)) violations.push(`${importer} contains a console call`);
  if (/\blocalStorage\b/.test(body)) violations.push(`${importer} touches localStorage`);
  return violations;
}

/** `src/app/interview/page.tsx` plus every component file present today, plus A3's named files. */
function targets(): string[] {
  const components = readdirSync(COMPONENT_DIR)
    .filter((name) => /\.[jt]sx?$/.test(name))
    .map((name) => `${COMPONENT_DIR}/${name}`);
  const named = [
    "src/hooks/useInterview.ts",
    "src/hooks/useAnswerDraft.ts",
    "src/lib/interviews/interview-api.ts",
    "src/lib/interviews/interview-screens.ts",
    "src/lib/interviews/needs-survey-api.ts",
    // EBATT-732 Sprint 1: the chat request library.
    "src/lib/interviews/interview-chat-request.ts",
    // EBATT-732 Sprint 2: the chat bubble (the screen mounts it in Sprint 4).
    "src/components/interview/InterviewChatMessage.tsx",
    // EBATT-732 Sprint 3: the chat hook (the screen mounts it in Sprint 4).
    "src/hooks/useInterviewChat.ts",
  ].filter((file) => existsSync(file));
  return [PAGE_FILE, ...components, ...named];
}

describe("EBATT-716 Sprint 3 — interview UI architecture", () => {
  it("reads a non-empty target list, so the assertions cannot pass on nothing", () => {
    const files = targets();
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) expect(existsSync(file), `${file} is missing`).toBe(true);
  });

  it("imports no banned module and no runtime respondent-state anywhere in the surface", () => {
    const breaches = targets().flatMap((file) =>
      policyViolations(readFileSync(file, "utf8"), file));
    expect(breaches, breaches.join("; ")).toEqual([]);
  });

  it("flags an inline { type X } import and accepts a whole-statement import type", () => {
    const importer = "src/lib/interviews/interview-screens.ts";
    const inline = 'import { type InterviewCall } from "./respondent-state";\n';
    expect(policyViolations(inline, importer).join(" ")).toMatch(/at runtime/);

    const whole = 'import type { InterviewCall } from "./respondent-state";\n';
    expect(policyViolations(whole, importer)).toEqual([]);

    // The banned list is also matched, not only the runtime rule.
    const banned = 'import { bankSet } from "./content/question-bank";\n';
    expect(policyViolations(banned, "src/lib/interviews/x.ts").join(" "))
      .toMatch(/content\/question-bank/);
  });

  it("flags the survey's banned modules and accepts needs-survey-api at runtime", () => {
    const importer = "src/components/interview/NeedsSurveyFields.tsx";
    const bank = 'import { needsSurveySet } from "@/lib/interviews/content/bank-ns";\n';
    expect(policyViolations(bank, importer).join(" ")).toMatch(/content\/bank-ns/);

    const writer = 'import { needsSurveyWrite } from "@/lib/interviews/needs-survey-writer";\n';
    expect(policyViolations(writer, importer).join(" ")).toMatch(/needs-survey-writer/);

    // A type-only import of the server module is a hit even though the runtime rule allows types.
    const server = 'import type { X } from "@/lib/interviews/needs-survey";\n';
    expect(policyViolations(server, importer).join(" ")).toMatch(/needs-survey\.ts/);

    // Positive controls for the allow-list edit: both import forms of the request library pass.
    const typeOnly = 'import type { NeedsSurveyDraft } from "@/lib/interviews/needs-survey-api";\n';
    expect(policyViolations(typeOnly, importer)).toEqual([]);
    const runtime = 'import { needsSurveySubmitBody } from "@/lib/interviews/needs-survey-api";\n';
    expect(policyViolations(runtime, importer)).toEqual([]);
  });

  it("EBATT-732 Sprint 1: allows the chat request library at runtime, not its server-side limits", () => {
    const importer = "src/hooks/useInterviewChat.ts";
    const runtime = 'import { chatRequest, chatOutcome, interviewerOffered } from "@/lib/interviews/interview-chat-request";\n';
    expect(policyViolations(runtime, importer)).toEqual([]);
    const typeOnly = 'import type { ChatOutcome } from "@/lib/interviews/interview-chat-request";\n';
    expect(policyViolations(typeOnly, importer)).toEqual([]);

    // The allow-list names one file, not the directory its server-side sibling lives in.
    const limits = 'import { INTERVIEW_CHAT_MAX_MESSAGE_CHARS } from "@/lib/interviews/ai/limits";\n';
    expect(policyViolations(limits, importer).join(" ")).toMatch(/at runtime/);
  });

  it("does not read a banned module named only in a comment", () => {
    const prose = '// This module must never import content/question-bank.\nimport type { X } from "./interview-api";\n';
    expect(policyViolations(prose, "src/lib/interviews/x.ts")).toEqual([]);
  });

  it("EBATT-732 Sprint 2: keeps the chat bubble in the checked surface", () => {
    expect(targets()).toContain("src/components/interview/InterviewChatMessage.tsx");
  });

  it("EBATT-732 Sprint 3: keeps the chat hook in the checked surface", () => {
    expect(targets()).toContain("src/hooks/useInterviewChat.ts");
  });

  it("EBATT-732 Sprint 4: keeps the chat screen in the checked surface", () => {
    expect(targets()).toContain("src/components/interview/InterviewChat.tsx");
  });

  it("EBATT-732 Sprint 5: keeps the mode choice in the checked surface", () => {
    expect(targets()).toContain("src/components/interview/ModeChoice.tsx");
  });
});
