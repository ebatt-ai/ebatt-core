/**
 * EBATT-728 Sprint 1 — the operator console's import and hygiene policy (spec amendment A4(c),(d)).
 *
 * At test time this lists every `.ts`/`.tsx` file under `src/components/admin-interviews/` (the
 * directory may not exist yet) and adds `operator-api.ts`. `page.tsx` is deliberately excluded: it
 * is a server component, and from Sprint 2 it imports the AI access module at runtime (A2). The
 * respondent and review isolation tests cover the page.
 *
 * Rules run on comment-stripped source, so a comment never trips one and code always does. The
 * fixture self-tests keep the suite from passing on an empty file list or a broken matcher.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const COMPONENT_DIR = join(ROOT, "src/components/admin-interviews");
const REQUEST_LIBRARY = "src/lib/interviews/operator-api.ts";
const REVIEW_LIBRARY = "src/lib/interviews/operator-review-api.ts";
const LIVE_ENTRY_LIBRARY = "src/lib/interviews/operator-entry-api.ts";
const EVIDENCE_LIBRARY = "src/lib/interviews/operator-evidence-api.ts";

const HYGIENE = /\bconsole\.\w|\blocalStorage\b|\bsessionStorage\b|dangerouslySetInnerHTML/;
const BANNED_SPECIFIERS = ["server-only", "lib/comms/", "lib/feedback/", "content/question-tags"];
const BANNED_PREFIXES = ["@/lib/ai/", "@ai-sdk/", "@anthropic-ai/"];

/** Block and line comments removed, as interview-ui-architecture.test.ts:44-49 does. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

interface ParsedImport {
  statement: string;
  specifier: string;
  typeOnly: boolean;
}

/** Whole import and re-export statements carrying a specifier (multi-line included). */
function importsOf(source: string): ParsedImport[] {
  const body = stripComments(source);
  const found: ParsedImport[] = [];
  for (const match of body.matchAll(/^[ \t]*(import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)) {
    found.push({
      statement: match[0],
      specifier: match[2],
      typeOnly: /^[ \t]*(import|export)[ \t]+type[ \t]/.test(match[0]),
    });
  }
  for (const match of body.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)) {
    found.push({ statement: match[0], specifier: match[1], typeOnly: false });
  }
  return found;
}

/** Every policy breach in one source, naming the rule so a failure is actionable. */
export function violationsOf(source: string): string[] {
  const violations: string[] = [];
  if (HYGIENE.test(stripComments(source))) {
    violations.push("uses console./localStorage/sessionStorage/dangerouslySetInnerHTML");
  }
  for (const parsed of importsOf(source)) {
    if (BANNED_SPECIFIERS.some((banned) => parsed.specifier === banned || parsed.specifier.includes(banned))) {
      violations.push(`imports a banned module: "${parsed.specifier}"`);
    }
    if (BANNED_PREFIXES.some((prefix) => parsed.specifier.startsWith(prefix))) {
      violations.push(`imports an AI module: "${parsed.specifier}"`);
    }
    const allowedRuntime = parsed.specifier === "@/lib/interviews/operator-api"
      || parsed.specifier === "@/lib/interviews/vocab"
      || parsed.specifier === "@/lib/interviews/local-time";
    if (parsed.specifier.startsWith("@/lib/interviews/") && !parsed.typeOnly && !allowedRuntime) {
      violations.push(`imports ${parsed.specifier} at runtime`);
    }
  }
  return violations;
}

/** Every `.ts`/`.tsx` file under a directory, recursively; an absent directory is empty. */
function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSources(full);
    return /\.(ts|tsx)$/.test(name) ? [relative(ROOT, full).split(sep).join("/")] : [];
  });
}

const SURFACES = [
  ...listSources(COMPONENT_DIR), REQUEST_LIBRARY, REVIEW_LIBRARY, LIVE_ENTRY_LIBRARY, EVIDENCE_LIBRARY,
];
const RESPONSE_DETAIL = "src/components/admin-interviews/ResponseDetail.tsx";

/** A9: every failure in a ResponseDetail source's IC_S15 anchors; fixture-testable. */
function icS15AnchorFailures(source: string): string[] {
  const failures: string[] = [];
  const lines = source.split("\n");
  const importHits = lines.flatMap((line, index) => (line === "// imports: IC_S15" ? [index] : []));
  const sectionHits = lines.flatMap((line, index) =>
    (line.trim() === "{/* --- IC_S15 sections --- */}" ? [index] : []));
  if (importHits.length !== 1) failures.push(`the imports anchor occurs ${importHits.length} times`);
  if (sectionHits.length !== 1) failures.push(`the sections anchor occurs ${sectionHits.length} times`);
  const importIndex = importHits[0] ?? -1;
  const sectionIndex = sectionHits[0] ?? -1;

  if (importIndex >= 0) {
    if (lines[importIndex + 1] !== "") failures.push("the imports anchor is not followed by a blank line");
    if (lines.slice(importIndex + 1).some((line) => /^import\b/.test(line))) {
      failures.push("an import follows the imports anchor");
    }
    const propsIndex = lines.findIndex((line) => line.startsWith("export interface ResponseDetailProps"));
    if (propsIndex < 0) failures.push("ResponseDetailProps is missing");
    else if (importIndex > propsIndex) failures.push("the imports anchor sits below ResponseDetailProps");
  }

  if (sectionIndex >= 0) {
    if ((lines[sectionIndex + 1] ?? "").trim() !== "") {
      failures.push("the sections anchor is not followed by a blank line");
    }
    const fieldsIndex = lines.findIndex((line) => line.includes("<ResponseFields"));
    if (fieldsIndex < 0) failures.push("the ResponseFields mount is missing");
    else if (sectionIndex < fieldsIndex) failures.push("the sections anchor sits above ResponseFields");
    const closing = lines.flatMap((line, index) => (line.includes("</section>") ? [index] : []));
    if (closing.length === 0) failures.push("the closing section is missing");
    else if (sectionIndex > closing[closing.length - 1]) {
      failures.push("the sections anchor sits below the closing section");
    }
  }
  return failures;
}

describe("EBATT-728 A4(c): operator console import and hygiene policy", () => {
  it("should list a non-empty surface that contains the request library", () => {
    expect(SURFACES.length).toBeGreaterThan(0);
    expect(SURFACES).toContain(REQUEST_LIBRARY);
  });

  it("should list the Sprint 2 components (the directory walk picks them up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/ConsoleClient.tsx");
    expect(SURFACES).toContain("src/components/admin-interviews/CohortList.tsx");
  });

  it("should list the Sprint 3 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/CohortCreateForm.tsx");
  });

  it("should list the Sprint 4 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/CohortDetail.tsx");
  });

  it("should list the Sprint 5 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/GateChecklist.tsx");
  });

  it("should list the Sprint 6 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/GateActions.tsx");
  });

  it("should list the Sprint 7 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/InvitationAddForm.tsx");
  });

  it("should list the Sprint 8 component", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/InvitationTable.tsx");
  });

  it("EBATT-730 Sprint 1: should list the review library and the response list", () => {
    expect(SURFACES).toContain(REVIEW_LIBRARY);
    expect(SURFACES).toContain("src/components/admin-interviews/ResponseList.tsx");
  });

  it("EBATT-730 Sprint 2: should list the response read", () => {
    expect(SURFACES).toContain(RESPONSE_DETAIL);
  });

  it("EBATT-730 Sprint 3: should list the answers and the file list", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/ResponseAnswers.tsx");
    expect(SURFACES).toContain("src/components/admin-interviews/ArtefactList.tsx");
  });

  it("EBATT-730 Sprint 4: should list the record-sheet controls", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/RecordSheetFields.tsx");
  });

  it("EBATT-730 Sprint 5: should list the review form", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/ReviewForm.tsx");
  });

  it("EBATT-730 Sprint 6: should list the evidence library", () => {
    expect(SURFACES).toContain(EVIDENCE_LIBRARY);
  });

  it("EBATT-730 Sprint 7: should list the verdict form", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/VerdictForm.tsx");
  });

  it("EBATT-730 Sprint 8: should list the evidence board", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/EvidenceBoard.tsx");
  });

  it("EBATT-730 Sprint 9: should list the export control", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/EvidenceExport.tsx");
  });

  it("EBATT-732 Sprint 2: should list the transcript view (the directory walk picks it up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/TranscriptView.tsx");
  });

  it("EBATT-730 A9: ResponseDetail carries the two IC_S15 anchors once, each followed by a blank line", () => {
    const source = readFileSync(join(ROOT, RESPONSE_DETAIL), "utf-8");
    expect(icS15AnchorFailures(source)).toEqual([]);

    const fixture = [
      '"use client";',
      'import x from "y";',
      "// imports: IC_S15",
      "",
      "export interface ResponseDetailProps { }",
      "export default function ResponseDetail() {",
      "  return (",
      "    <section>",
      "      <ResponseFields />",
      "      {/* --- IC_S15 sections --- */}",
      "",
      "    </section>",
      "  );",
      "}",
    ].join("\n");
    expect(icS15AnchorFailures(fixture)).toEqual([]);
    const duplicated = fixture.replace(
      "      {/* --- IC_S15 sections --- */}",
      "      {/* --- IC_S15 sections --- */}\n      {/* --- IC_S15 sections --- */}",
    );
    expect(icS15AnchorFailures(duplicated)).toContain("the sections anchor occurs 2 times");
  });

  it("should list the EBATT-731 live-entry library", () => {
    expect(SURFACES).toContain(LIVE_ENTRY_LIBRARY);
  });

  it("EBATT-731 Sprint 2: should list the respondent fieldset (the directory walk picks it up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/LiveEntryRespondent.tsx");
  });

  it("EBATT-731 Sprint 3: should list the answer fieldset and the sources hook (the directory walk picks them up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/LiveEntryAnswers.tsx");
    expect(SURFACES).toContain("src/components/admin-interviews/useLiveEntrySources.ts");
  });

  it("EBATT-731 Sprint 4: should list the submit hook (the directory walk picks it up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/useLiveEntrySubmit.ts");
  });

  it("EBATT-731 Sprint 5: should list the form (the directory walk picks it up)", () => {
    expect(SURFACES).toContain("src/components/admin-interviews/LiveEntryForm.tsx");
  });

  it("should hold every rule on every surface file", () => {
    const hits = SURFACES.flatMap((file) =>
      violationsOf(readFileSync(join(ROOT, file), "utf-8")).map((violation) => `${file} ${violation}`));
    expect(hits, hits.join("; ")).toEqual([]);
  });

  it("should fail on the rule fixtures and pass on the allowed forms (A4(d))", () => {
    expect(violationsOf("console.log(x)")).toContain(
      "uses console./localStorage/sessionStorage/dangerouslySetInnerHTML");
    expect(violationsOf('import { x } from "@/lib/comms/foo"'))
      .toContain('imports a banned module: "@/lib/comms/foo"');
    expect(violationsOf('import { y } from "@/lib/interviews/gate-rules"'))
      .toContain("imports @/lib/interviews/gate-rules at runtime");
    expect(violationsOf('import type { y } from "@/lib/interviews/gate-rules"')).toEqual([]);
    expect(violationsOf("// console.log")).toEqual([]);
  });
});
