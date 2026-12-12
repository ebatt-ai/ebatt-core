/**
 * EBATT-710 Sprint 5, SPEC:563-565 cases 5-6. Case 7 is amendment A4's replacement of the planned
 * per-file regex: one transitive walk over the imports of every respondent-side module, with a
 * fixture self-test. Sprint 2's narrower case 5 in question-bank.test.ts stays as shipped — it
 * covers the files that existed then.
 *
 * EBATT-713 Sprint 5 (amendment A2) reworks the resolver and the walk, because a skip on an
 * unresolvable import is how a broken or misplaced module hides: the walk now records every
 * relative/`@/` specifier that resolves to no file, and takes the candidate order
 * `<base>`, `.ts`, `.tsx`, `.js` (a `x.js` specifier tries `x.ts` first), `<base>/index.ts`,
 * `<base>/index.tsx`. It also asserts the reached set stays out of the banned server-side
 * directories and package families, and carries three fixture self-tests (a `.js` specifier, a
 * directory index, and an unresolvable specifier).
 *
 * EBATT-732 Sprint 2 (D-1): the walk now reaches the shared streaming renderer and its
 * import-free text buffer; the banned-directory rule exempts exactly that one buffer file, and
 * the D-1 controls keep the exemption from being read as a directory-wide hole.
 *
 * EBATT-851 Sprint 2: the copy@1 sender (src/lib/interviews/copy-email.ts) imports the shared
 * Resend wrapper, and POST /me/complete reaches it, so the walk now reaches
 * src/lib/comms/resend.ts. That one import-free file is exempt by exact path (never the
 * src/lib/comms/ directory); the same controls keep every other comms module banned.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { INTERVIEW_BANK_GUIDE_IDS, bankSet } from "@/lib/interviews/content/question-bank";
import { respondentBankView } from "@/lib/interviews/respondent-view";

const ROOT = process.cwd();
const TAGS_FILE = "src/lib/interviews/content/question-tags.ts";
const RESPONDENT_SIDE_ENTRIES = [
  "src/lib/interviews/respondent-view.ts",
  "src/lib/interviews/guide-resolver.ts",
  "src/lib/interviews/config.ts",
  "src/lib/interviews/content/question-bank.ts",
  "src/lib/interviews/content/bank-a1-a3.ts",
  "src/lib/interviews/content/bank-a4-a7.ts",
  "src/lib/interviews/content/bank-common.ts",
  "src/lib/interviews/content/bank-entry.ts",
  // EBATT-713 amendment A2: each sprint adds its own new modules in the sprint that creates them.
  "src/lib/interviews/respondent-access.ts",
  "src/lib/interviews/respondent-route.ts",
  "src/lib/interviews/consent-queries.ts",
  "src/lib/interviews/response-queries.ts",
  "src/lib/interviews/progress.ts",
  "src/lib/interviews/answer-writer.ts",
  // EBATT-713 Sprint 4 (A2): the state module and the GET /me route created with it.
  "src/lib/interviews/respondent-state.ts",
  "src/app/api/v1/interviews/me/route.ts",
  // EBATT-713 Sprint 5 (A2): the bodies module and the two write routes created with it.
  "src/lib/interviews/respondent-bodies.ts",
  "src/app/api/v1/interviews/me/answers/route.ts",
  "src/app/api/v1/interviews/me/complete/route.ts",
  // EBATT-716 Sprint 1 (A1): the client library.
  "src/lib/interviews/interview-api.ts",
  // EBATT-716 Sprint 2 (A1): the screen model and the interview hook.
  "src/lib/interviews/interview-screens.ts",
  "src/hooks/useInterview.ts",
  // EBATT-716 Sprint 3 (A1): the page and the two components created with it.
  "src/app/interview/page.tsx",
  "src/components/interview/InterviewClient.tsx",
  "src/components/interview/InterviewStatus.tsx",
  // EBATT-716 Sprint 4 (A1): the consent and sector steps.
  "src/components/interview/ConsentStep.tsx",
  "src/components/interview/SectorStep.tsx",
  // EBATT-716 Sprint 5 (A1): the draft hook; Sprint 6 (A1): the question step.
  "src/hooks/useAnswerDraft.ts",
  "src/components/interview/QuestionStep.tsx",
  // EBATT-716 Sprint 7 (A1): the review step and the /tools prompt.
  "src/components/interview/ReviewSubmit.tsx",
  "src/components/interview/InterviewWaitingPrompt.tsx",
  // EBATT-720 Sprint 1 (A1): the withdrawal batch and its request/result bodies.
  "src/lib/interviews/withdrawal.ts",
  "src/lib/interviews/withdrawal-bodies.ts",
  // EBATT-720 Sprint 2 (A1): the respondent withdraw route.
  "src/app/api/v1/interviews/me/withdraw/route.ts",
  // EBATT-720 Sprint 3 (A1): the withdraw panel.
  "src/components/interview/WithdrawPanel.tsx",
  // EBATT-723 Sprint 1 (A1): the survey content set and its route contracts.
  "src/lib/interviews/content/bank-ns.ts",
  "src/lib/interviews/needs-survey-bodies.ts",
  // EBATT-723 Sprint 2 (A1): the offer derivation and the survey-respondent reads.
  "src/lib/interviews/needs-survey.ts",
  // EBATT-723 Sprint 3 (A1): the read route and the survey's request library.
  "src/app/api/v1/interviews/needs-survey/route.ts",
  "src/lib/interviews/needs-survey-api.ts",
  // EBATT-723 Sprint 4 (A1): the guarded registration-survey write.
  "src/lib/interviews/needs-survey-writer.ts",
  // EBATT-723 Sprint 5 (A1): the survey's five controlled fields.
  "src/components/interview/NeedsSurveyFields.tsx",
  // EBATT-723 Sprint 6 (A1): the survey card.
  "src/components/interview/NeedsSurveyCard.tsx",
  // EBATT-723 Sprint 7 (A1): the feedback-panel entry link.
  "src/components/interview/InterviewEntryLink.tsx",
  // EBATT-727 Sprint 1 (A1): the artefact file rules and the R2 storage module.
  "src/lib/interviews/artefact-files.ts",
  "src/lib/interviews/artefact-storage.ts",
  // EBATT-727 Sprint 2 (A1): the artefact route contracts and queries.
  "src/lib/interviews/artefact-bodies.ts",
  "src/lib/interviews/artefact-queries.ts",
  // EBATT-727 Sprint 3 (A1): the respondent artefact route.
  "src/app/api/v1/interviews/me/artefacts/route.ts",
  // EBATT-727 Sprint 5 (A1): the upload panel and its file list.
  "src/components/interview/ArtefactUpload.tsx",
  "src/components/interview/ArtefactFiles.tsx",
  // EBATT-732 Sprint 1: the chat request library.
  "src/lib/interviews/interview-chat-request.ts",
  // EBATT-732 Sprint 2: the chat bubble (reaches StreamingTextRenderer, D-1).
  "src/components/interview/InterviewChatMessage.tsx",
  // EBATT-732 Sprint 3: the chat hook.
  "src/hooks/useInterviewChat.ts",
  // EBATT-732 Sprint 4: the chat screen.
  "src/components/interview/InterviewChat.tsx",
  // EBATT-732 Sprint 5: the mode choice.
  "src/components/interview/ModeChoice.tsx",
];
/**
 * A1 (EBATT-722): the chat side may import the provider and the AI SDK, so its imports are walked
 * here instead of in RESPONDENT_SIDE_ENTRIES. Each sprint appends the files it creates.
 */
const AI_RESPONDENT_ENTRIES = [
  // EBATT-722 Sprint 1 (A1)
  "src/lib/interviews/ai/transcript-store.ts",
  "src/lib/interviews/ai/limits.ts",
  // EBATT-722 Sprint 2 (A1)
  "src/lib/interviews/ai/chat-access.ts",
  // EBATT-722 Sprint 3 (A1)
  "src/lib/interviews/ai/answer-from-transcript.ts",
  // EBATT-722 Sprint 4 (A1)
  "src/lib/interviews/ai/turn.ts",
  // EBATT-722 Sprint 5 (A1)
  "src/app/api/v1/interviews/me/chat/route.ts",
];
/** EBATT-726 (A2): the operator live-entry surfaces; each sprint appends the files it creates. */
const OPERATOR_SURFACES_726 = [
  // Sprint 1: the writer.
  "src/lib/interviews/operator-entry.ts",
  // Sprint 2: the entry-body schema.
  "src/lib/interviews/operator-entry-schema.ts",
  // Sprint 3: the export query and its CSV helpers.
  "src/lib/interviews/export-csv.ts",
  "src/lib/interviews/export.ts",
  // Sprint 4: the cohort export route.
  "src/app/api/v1/admin/interviews/export/route.ts",
];
/** EBATT-728 (A4(a)): the operator console surfaces; each sprint appends the files it creates. */
const OPERATOR_SURFACES_728 = [
  // Sprint 1: the request library and the page.
  "src/lib/interviews/operator-api.ts",
  "src/app/admin-interviews/page.tsx",
  // Sprint 2: the console shell and the cohort list.
  "src/components/admin-interviews/ConsoleClient.tsx",
  "src/components/admin-interviews/CohortList.tsx",
  // Sprint 3: the create-cohort form.
  "src/components/admin-interviews/CohortCreateForm.tsx",
  // Sprint 4: the cohort detail.
  "src/components/admin-interviews/CohortDetail.tsx",
  // Sprint 5: the read-only launch-gate panel.
  "src/components/admin-interviews/GateChecklist.tsx",
  // Sprint 6: the launch-gate actions.
  "src/components/admin-interviews/GateActions.tsx",
  // Sprint 7: the add-invitations form.
  "src/components/admin-interviews/InvitationAddForm.tsx",
  // Sprint 8: the invitation table.
  "src/components/admin-interviews/InvitationTable.tsx",
];
/** EBATT-730 (IC_S12): the console review surfaces; each sprint appends the files it creates. */
const OPERATOR_SURFACES_730 = [
  // Sprint 1: the review request library and the response list.
  "src/lib/interviews/operator-review-api.ts",
  "src/components/admin-interviews/ResponseList.tsx",
  // Sprint 2: the response read.
  "src/components/admin-interviews/ResponseDetail.tsx",
  // Sprint 3: the answers and the file list.
  "src/components/admin-interviews/ResponseAnswers.tsx",
  "src/components/admin-interviews/ArtefactList.tsx",
  // Sprint 4: the record-sheet controls.
  "src/components/admin-interviews/RecordSheetFields.tsx",
  // Sprint 5: the confirming-call and record-sheet form.
  "src/components/admin-interviews/ReviewForm.tsx",
  // Sprint 6: the evidence request library (verdict helpers).
  "src/lib/interviews/operator-evidence-api.ts",
  // Sprint 7: the verdict form.
  "src/components/admin-interviews/VerdictForm.tsx",
  // Sprint 8: the evidence board.
  "src/components/admin-interviews/EvidenceBoard.tsx",
  // Sprint 9: the cohort export.
  "src/components/admin-interviews/EvidenceExport.tsx",
];

/** EBATT-731: the console live-entry surfaces; each sprint appends the files it creates. */
const OPERATOR_SURFACES_731 = [
  // Sprint 1: the live-entry request library.
  "src/lib/interviews/operator-entry-api.ts",
  // Sprint 2: the respondent fieldset.
  "src/components/admin-interviews/LiveEntryRespondent.tsx",
  // Sprint 3: the answer fieldset and the form's two reads.
  "src/components/admin-interviews/LiveEntryAnswers.tsx",
  "src/components/admin-interviews/useLiveEntrySources.ts",
  // Sprint 4: the form's drafts and its POST.
  "src/components/admin-interviews/useLiveEntrySubmit.ts",
  // Sprint 5: the form.
  "src/components/admin-interviews/LiveEntryForm.tsx",
];
/** EBATT-732 (IC_S15): the console surfaces this spec writes; each sprint appends the files it creates. */
const OPERATOR_SURFACES_732 = [
  // Sprint 2: the AI conversation view.
  "src/components/admin-interviews/TranscriptView.tsx",
];
/**
 * A1 says "exactly `provider.ts` and `provider-options.ts`", but `provider.ts:14` reaches
 * `cache.ts` through its own `import("./cache")` type reference, and the walker matches
 * `import(...)`. The allow-list is therefore these three files, and it must not be widened for any
 * other: a new `src/lib/ai/` file under an interview module is a finding.
 */
const AI_ALLOWED_LIB = new Set([
  "src/lib/ai/cache.ts",
  "src/lib/ai/provider.ts",
  "src/lib/ai/provider-options.ts",
]);
/**
 * A1's actual guarantee: which `@/lib/ai/…` module each listed file may import. A listed file with
 * no row here must import none. The rows for `turn.ts` and the chat route are added in the sprints
 * that create those files, and reading is keyed by AI_RESPONDENT_ENTRIES, so a future row is inert
 * until its file exists.
 */
const AI_LIB_IMPORTS: Record<string, readonly string[]> = {
  "src/app/api/v1/interviews/me/chat/route.ts": ["@/lib/ai/provider"],
};
/** Every string literal naming a `@/lib/ai/` module in one source file. */
const AI_LIB_SPECIFIER = /["'](@\/lib\/ai\/[^"']*)["']/g;

/** Every set in the bank plus the pinned A4@1. */
const SETS = [
  ...INTERVIEW_BANK_GUIDE_IDS.map((guide) => bankSet(guide)!),
  bankSet("A4", "A4@1")!,
];
/** A2: the reached set must stay out of these server-side directories … */
const BANNED_DIRECTORIES = [
  "src/lib/ai/", "src/lib/comms/", "src/lib/feedback/", "src/lib/lead-pipeline/",
];
/**
 * D-1 (EBATT-732 Sprint 2): the shared streaming renderer imports this one buffer module, which
 * has no import, no require and no server-only of its own, so it cannot pull a server-side AI
 * module into the respondent bundle. The exemption is this exact path, never the directory.
 */
const RESPONDENT_AI_EXEMPT_FILE = "src/lib/ai/text-buffer.ts";
/**
 * EBATT-851 Sprint 2: `src/lib/interviews/copy-email.ts` is the second sanctioned interview email
 * module (with invitation-email.ts) and imports the shared Resend wrapper; POST /me/complete
 * value-imports copy-email.ts, so the respondent-side walk reaches `src/lib/comms/resend.ts`.
 * That file has no import, no require and no server-only of its own: it is a raw `fetch` helper a
 * server route may call, so it cannot pull a server-side AI or comms module into a respondent
 * bundle. The exemption is this exact path, never the `src/lib/comms/` directory (D-1 precedent).
 */
const RESPONDENT_COMMS_EXEMPT_FILE = "src/lib/comms/resend.ts";
/** D-1 and EBATT-851: exemption names one exact file at a time; a directory is never exempt. */
const RESPONDENT_EXEMPT_FILES: readonly string[] = [
  RESPONDENT_AI_EXEMPT_FILE,
  RESPONDENT_COMMS_EXEMPT_FILE,
];
/** A2, D-1 and EBATT-851: may the respondent side reach this path? */
function isBannedRespondentPath(path: string): boolean {
  return !RESPONDENT_EXEMPT_FILES.includes(path)
    && BANNED_DIRECTORIES.some((directory) => path.startsWith(directory));
}
/** … and out of these package families. */
const BANNED_PACKAGES = [/^@ai-sdk\//, /^@anthropic-ai\//, /resend/];

const SPECIFIER = /(?:from\s*|import\s*\(\s*|(?:^|\n)[ \t]*import\s+)["']([^"']+)["']/g;

/**
 * A type-only statement (`import type … from "…"`, `export type { … } from "…"`) is erased at
 * compile and creates no runtime edge, so the walk must not follow it (EBATT-721 Sprint 5): the
 * operator view types are re-exported from `generated/types.ts` and reached from the respondent
 * side only through `import type`. The package name is still recorded (`@ebatt/*` is never followed
 * either way), and a value import (`import { … }`, `export *`) stays a real edge. The forms are
 * anchored (`import type` / `export type {…}` / `export type *`) so a bare `export type X = …`
 * alias can never swallow a later real import.
 */
const TYPE_ONLY_STATEMENT = new RegExp(
  "(?:^|\\n)[ \\t]*(?:"
  + "import\\s+type\\b[^;]*?\\bfrom\\s*[\"'][^\"']+[\"']"
  // The tail after `}` or `*` stops at a newline and the brace list holds no nested brace, so a
  // local `export type { … }` with no `from` and no terminating `;` cannot reach the next line's
  // value import (it used to swallow `import { bar } from "./real"`). The brace list itself may
  // span lines (the project's multi-line re-exports), and `} from "…"` closes on its own line.
  + "|export\\s+type\\s*(?:\\{(?:[^;{}])*?\\}|\\*)[^;\\n]*?\\bfrom\\s*[\"'][^\"']+[\"']"
  + ")",
  "g",
);

/** Character spans of `source` covered by a type-only import or re-export statement. */
function typeOnlySpans(source: string): { start: number; end: number }[] {
  return [...source.matchAll(TYPE_ONLY_STATEMENT)].map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
}

/** A `visitor` path inside the walk: root-relative with forward slashes on every platform. */
function repoPath(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join("/");
}

/**
 * Root-relative target of one import specifier, or null for a package/builtin import.
 * Importer and result are root-relative. A relative/`@/` target that names no file is a `null`
 * the caller records as unresolved — never a silent skip.
 *
 * A2 candidate order: `<base>`, `.ts`, `.tsx`, `.js` (`x.js` → `x.ts` first), `<base>/index.ts`,
 * `<base>/index.tsx`.
 */
function resolveSpecifier(specifier: string, importer: string, root: string): string | null {
  const base = specifier.startsWith("@/")
    ? resolve(root, "src", specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(resolve(root, importer)), specifier)
      : null;
  if (base === null) return null;
  const candidates = extname(base) === ".js"
    ? [`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`, base]
    : [base, `${base}.ts`, `${base}.tsx`, `${base}.js`];
  candidates.push(join(base, "index.ts"), join(base, "index.tsx"));
  const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  return found === undefined ? null : repoPath(root, found);
}

export interface WalkResult {
  visited: Set<string>;
  unresolved: { importer: string; specifier: string }[];
  packages: Set<string>;
}

/**
 * Breadth-first walk from `entries`, with a visited set. Throws on an unreadable entry (a typo,
 * never a pass). A relative/`@/` specifier that resolves to no candidate is recorded in
 * `unresolved`; a package specifier is recorded in `packages` and never followed.
 */
export function walkImports(entries: readonly string[], root: string): WalkResult {
  const visited = new Set<string>();
  const unresolved: WalkResult["unresolved"] = [];
  const packages = new Set<string>();
  const queue: string[] = [];
  for (const entry of entries) {
    readFileSync(resolve(root, entry), "utf-8");   // an unreadable entry is a typo, never a pass
    queue.push(entry);
  }
  while (queue.length > 0) {
    const importer = queue.shift()!;
    if (visited.has(importer)) continue;
    visited.add(importer);
    const source = readFileSync(resolve(root, importer), "utf-8");
    const erasedSpans = typeOnlySpans(source);
    for (const match of source.matchAll(SPECIFIER)) {
      const specifier = match[1];
      if (!specifier.startsWith(".") && !specifier.startsWith("@/")) {
        packages.add(specifier);
        continue;
      }
      const at = match.index ?? 0;
      const erased = erasedSpans.some((span) => at >= span.start && at < span.end);
      const target = resolveSpecifier(specifier, importer, root);
      if (target === null) {
        unresolved.push({ importer, specifier });
        continue;
      }
      if (erased) continue;   // a type-only edge is erased at compile: no runtime reachability
      if (!visited.has(target)) queue.push(target);
    }
  }
  return { visited, unresolved, packages };
}

/** The EBATT-710 case, kept by name and meaning: does the walk reach the tags module? */
function importsReachTags(entries: readonly string[], tagsFile: string, root: string): boolean {
  return walkImports(entries, root).visited.has(tagsFile);
}

const tempDirs: string[] = [];

/** A throwaway tree under a temp dir: `files` maps `src/…` paths to their content. */
function fixtureTree(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), "a4-walker-"));
  tempDirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const fixture = (): string => fixtureTree({
  "src/a.ts": 'import "./b";\n',
  "src/b.ts": 'export * from "./question-tags";\n',
  "src/question-tags.ts": 'import "server-only";\n',
  "src/c.ts": "export const c = 1;\n",
});

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("EBATT-710 Sprint 5 — respondent view", () => {
  it("mirrors every set's ids, order, rev, text and core, plus its set metadata", () => {
    for (const set of SETS) {
      const view = respondentBankView(set);
      expect(view.view).toBe("respondent");
      expect(view.guideId).toBe(set.guideId);
      expect(view.version).toBe(set.version);
      expect(view.artefacts).toBe(set.artefacts);
      expect(view.contentStatus).toBe(set.contentStatus);
      expect(view.questions.map((q) => ({
        id: q.id, order: q.order, rev: q.rev, text: q.text, core: q.core,
      }))).toEqual(set.questions.map((e) => ({
        id: e.id, order: e.order, rev: e.rev, text: e.text, core: e.core,
      })));
      expect(Object.keys(view)).not.toContain("currentVersion");
    }
  });

  it("leaks no tag, goal hypothesis or lifecycle field", () => {
    for (const set of SETS) {
      const view = respondentBankView(set);
      expect(Object.keys(view)).not.toContain("goalHypotheses");
      for (const question of view.questions) {
        for (const key of ["tags", "goalHypotheses", "since", "retired"]) {
          expect(Object.keys(question), `${set.version}/${question.id}`).not.toContain(key);
        }
      }
      const serialised = JSON.stringify(view);
      expect(serialised, set.version).not.toMatch(/H\d+/);
      expect(serialised, set.version).not.toMatch(/K\d+/);
      expect(serialised, set.version).not.toMatch(/OD-\d+/);
    }
  });

  it("cannot reach content/question-tags.ts from any respondent-side module", () => {
    // Self-test first: the walker must detect a tags import two hops away, and must not on a clean tree.
    const dir = fixture();
    expect(importsReachTags(["src/a.ts"], "src/question-tags.ts", dir)).toBe(true);
    expect(importsReachTags(["src/c.ts"], "src/question-tags.ts", dir)).toBe(false);
    // Real tree.
    expect(importsReachTags(RESPONDENT_SIDE_ENTRIES, TAGS_FILE, ROOT)).toBe(false);
  });

  it("does not let a local export type { … } without a semicolon erase the next line's value import", () => {
    // `export type { Foo }` with no `from` and no `;` must end at its own line: the pattern used to
    // run across the newline and mark `./real` (a value edge) as erased.
    const dir = fixtureTree({
      "src/reexport.ts": 'export type { Foo }\nimport { bar } from "./real"\n',
      "src/real.ts": "export const bar = 1;\n",
    });
    expect(walkImports(["src/reexport.ts"], dir).visited.has("src/real.ts")).toBe(true);
    // A multi-line type-only re-export still has no runtime edge.
    const multi = fixtureTree({
      "src/reexport.ts": 'export type {\n  Foo,\n} from "./types"\n',
      "src/types.ts": "export interface Foo { n: number }\n",
    });
    expect(walkImports(["src/reexport.ts"], multi).visited.has("src/types.ts")).toBe(false);
  });

  it("EBATT-721 A8: the respondent side reaches no operator review module", () => {
    const { visited } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    const reviewModules = [
      "src/lib/interviews/review-route.ts",
      "src/lib/interviews/review-queries.ts",
      // EBATT-721 Sprint 2 (A8): the detail read and its route.
      "src/lib/interviews/response-detail.ts",
      "src/app/api/v1/admin/interviews/responses/[id]/route.ts",
      // EBATT-721 Sprint 3 (A8): the review write and its route.
      "src/lib/interviews/review-writer.ts",
      "src/app/api/v1/admin/interviews/responses/[id]/review/route.ts",
      // EBATT-721 Sprint 4 (A8): the verdict write and its route.
      "src/lib/interviews/verdict-queries.ts",
      "src/app/api/v1/admin/interviews/responses/[id]/verdicts/route.ts",
      // EBATT-721 Sprint 5 (A8): the evidence board and its route.
      "src/lib/interviews/evidence-tally.ts",
      "src/app/api/v1/admin/interviews/evidence/route.ts",
      // EBATT-721 later sprints append their modules here, in the sprint that creates them.
      // EBATT-726 (A2): the operator live-entry and export surfaces.
      ...OPERATOR_SURFACES_726,
      // EBATT-727 Sprint 4 (A1): the operator artefact download.
      "src/app/api/v1/admin/interviews/artefacts/[id]/download/route.ts",
    ];
    expect(reviewModules.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    expect(reviewModules.filter((file) => visited.has(file))).toEqual([]);
  });

  it("EBATT-726 A2: the chat side reaches no operator live-entry or export module", () => {
    expect(OPERATOR_SURFACES_726.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    const { visited } = walkImports(AI_RESPONDENT_ENTRIES, ROOT);
    expect(OPERATOR_SURFACES_726.filter((file) => visited.has(file))).toEqual([]);
  });

  it("EBATT-728 A4(a): neither the respondent side nor the chat side reaches the operator console", () => {
    expect(OPERATOR_SURFACES_728.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    const respondent = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT).visited;
    const chat = walkImports(AI_RESPONDENT_ENTRIES, ROOT).visited;
    expect(OPERATOR_SURFACES_728.filter((file) => respondent.has(file))).toEqual([]);
    expect(OPERATOR_SURFACES_728.filter((file) => chat.has(file))).toEqual([]);
  });

  it("EBATT-730: neither the respondent side nor the chat side reaches the console review surfaces", () => {
    expect(OPERATOR_SURFACES_730.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    const respondent = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT).visited;
    const chat = walkImports(AI_RESPONDENT_ENTRIES, ROOT).visited;
    expect(OPERATOR_SURFACES_730.filter((file) => respondent.has(file))).toEqual([]);
    expect(OPERATOR_SURFACES_730.filter((file) => chat.has(file))).toEqual([]);
  });

  it("EBATT-731: neither the respondent side nor the chat side reaches the live-entry surfaces", () => {
    expect(OPERATOR_SURFACES_731.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    const respondent = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT).visited;
    const chat = walkImports(AI_RESPONDENT_ENTRIES, ROOT).visited;
    expect(OPERATOR_SURFACES_731.filter((file) => respondent.has(file))).toEqual([]);
    expect(OPERATOR_SURFACES_731.filter((file) => chat.has(file))).toEqual([]);
  });

  it("EBATT-732: neither the respondent side nor the chat side reaches the transcript view", () => {
    expect(OPERATOR_SURFACES_732.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
    const respondent = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT).visited;
    const chat = walkImports(AI_RESPONDENT_ENTRIES, ROOT).visited;
    expect(OPERATOR_SURFACES_732.filter((file) => respondent.has(file))).toEqual([]);
    expect(OPERATOR_SURFACES_732.filter((file) => chat.has(file))).toEqual([]);
  });
});

describe("EBATT-713 Sprint 5 — A2 walker", () => {
  it("resolves every relative and @/ specifier reached from the respondent-side entries", () => {
    const { visited, unresolved } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    expect(visited.size).toBeGreaterThan(0);
    expect(
      unresolved,
      `a relative or @/ import that resolves to no file hides a broken walk: ` +
        unresolved.map((miss) => `${miss.importer} → ${miss.specifier}`).join(", "),
    ).toEqual([]);
  });

  it("stays out of the banned server-side directories and package families", () => {
    const { visited, packages } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    const bannedPaths = [...visited].filter(isBannedRespondentPath);
    expect(bannedPaths, `respondent-side walk reached ${bannedPaths.join(", ")}`).toEqual([]);
    const bannedPackages = [...packages].filter((name) =>
      BANNED_PACKAGES.some((pattern) => pattern.test(name)));
    expect(bannedPackages, `respondent-side walk imported ${bannedPackages.join(", ")}`).toEqual([]);
  });

  it("walks a .js specifier that only a .ts file satisfies", () => {
    const dir = fixtureTree({
      "src/a.ts": 'import "./b.js";\n',
      "src/b.ts": "export const b = 1;\n",
    });
    const { visited, unresolved } = walkImports(["src/a.ts"], dir);
    expect(visited.has("src/b.ts")).toBe(true);
    expect(unresolved).toEqual([]);
  });

  it("walks a directory index import", () => {
    const dir = fixtureTree({
      "src/a.ts": 'import "./dir";\n',
      "src/dir/index.ts": "export const d = 1;\n",
    });
    const { visited, unresolved } = walkImports(["src/a.ts"], dir);
    expect(visited.has("src/dir/index.ts")).toBe(true);
    expect(unresolved).toEqual([]);
  });

  it("walks no edge through a type-only import or re-export, but still records the package", () => {
    const dir = fixtureTree({
      "src/a.ts": 'import type { T } from "./types";\nimport { b } from "./b";\n' +
        'import type { P } from "@fixture/types";\n',
      "src/types.ts": 'export type { Op } from "./operator";\n',
      "src/operator.ts": "export const op = 1;\n",
      "src/b.ts": "export const b = 1;\n",
    });
    const { visited, unresolved, packages } = walkImports(["src/a.ts"], dir);
    expect(visited.has("src/types.ts")).toBe(false);
    expect(visited.has("src/operator.ts")).toBe(false);
    expect(visited.has("src/b.ts")).toBe(true);
    expect([...packages]).toEqual(["@fixture/types"]);
    expect(unresolved).toEqual([]);
  });

  it("reports an unresolvable specifier with its importer instead of skipping or throwing", () => {
    const dir = fixtureTree({ "src/a.ts": 'import "./missing";\n' });
    const { unresolved } = walkImports(["src/a.ts"], dir);
    expect(unresolved).toEqual([{ importer: "src/a.ts", specifier: "./missing" }]);
  });
});

describe("EBATT-732 Sprint 2 — D-1: one import-free src/lib/ai/ file", () => {
  it("pins that the exempt file has no import, no require and no server-only", () => {
    const source = readFileSync(join(ROOT, RESPONDENT_AI_EXEMPT_FILE), "utf-8");
    expect(source).not.toMatch(/^[ \t]*import\b/m);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/server-only/);
  });

  it("keeps the ban on every other server-side path, so the exemption names one file", () => {
    expect(isBannedRespondentPath("src/lib/ai/provider.ts")).toBe(true);
    expect(isBannedRespondentPath("src/lib/ai/tool-manifest.ts")).toBe(true);
    expect(isBannedRespondentPath("src/lib/comms/x.ts")).toBe(true);
    expect(isBannedRespondentPath(RESPONDENT_AI_EXEMPT_FILE)).toBe(false);
  });

  it("reaches exactly one assistant component and exactly one server-side AI file", () => {
    const { visited } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    expect([...visited].filter((path) => path.startsWith("src/components/ai/")))
      .toEqual(["src/components/ai/StreamingTextRenderer.tsx"]);
    expect([...visited].filter((path) => path.startsWith("src/lib/ai/")))
      .toEqual(["src/lib/ai/text-buffer.ts"]);
  });
});

describe("EBATT-851 Sprint 2 — the one exempt src/lib/comms/ file", () => {
  it("pins that the exempt Resend wrapper has no import, no require and no server-only", () => {
    const source = readFileSync(join(ROOT, RESPONDENT_COMMS_EXEMPT_FILE), "utf-8");
    expect(source).not.toMatch(/^[ \t]*import\b/m);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/server-only/);
  });

  it("keeps every other src/lib/comms/ path banned, so the exemption names one file", () => {
    expect(isBannedRespondentPath("src/lib/comms/email-dispatch.ts")).toBe(true);
    expect(isBannedRespondentPath("src/lib/comms/x.ts")).toBe(true);
    expect(isBannedRespondentPath(RESPONDENT_COMMS_EXEMPT_FILE)).toBe(false);
  });

  it("reaches only the sanctioned comms wrapper from the respondent side", () => {
    const { visited } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    expect([...visited].filter((path) => path.startsWith("src/lib/comms/")))
      .toEqual([RESPONDENT_COMMS_EXEMPT_FILE]);
  });
});

describe("EBATT-716 Sprint 1 — A2: no @ebatt/ package on the respondent side", () => {
  it("imports no @ebatt/ package from any file reached from the respondent-side entries", () => {
    const { packages } = walkImports(RESPONDENT_SIDE_ENTRIES, ROOT);
    const ebattPackages = [...packages].filter((name) => name.startsWith("@ebatt/"));
    expect(
      ebattPackages,
      `the walker never follows @ebatt/* (respondent-view.test.ts:117), so a type routed through ` +
        `it is invisible to the tag walk: ${ebattPackages.join(", ")}. Import it from ` +
        `src/lib/interviews/ instead (CLAUDE.md rule 1, amendment A2)`,
    ).toEqual([]);
  });

  it("detects an @ebatt/ package two hops from the entry, so the case cannot go vacuous", () => {
    const dir = fixtureTree({
      "src/a.ts": 'export * from "./b";\n',
      "src/b.ts": 'import type { X } from "@ebatt/types";\nexport type Y = X;\n',
    });
    const { packages } = walkImports(["src/a.ts"], dir);
    expect([...packages].filter((name) => name.startsWith("@ebatt/"))).toEqual(["@ebatt/types"]);
  });
});

describe("EBATT-722 Sprint 1 — A1: the chat side may reach the provider, never the tags", () => {
  it("cannot reach content/question-tags.ts from any chat-side module", () => {
    expect(importsReachTags(AI_RESPONDENT_ENTRIES, TAGS_FILE, ROOT)).toBe(false);
  });

  it("resolves every relative and @/ specifier reached from the chat-side entries", () => {
    const { unresolved } = walkImports(AI_RESPONDENT_ENTRIES, ROOT);
    expect(
      unresolved,
      unresolved.map((miss) => `${miss.importer} → ${miss.specifier}`).join(", "),
    ).toEqual([]);
  });

  it("reaches only the three allowed src/lib/ai/ files and only @ai-sdk/anthropic", () => {
    const { visited, packages } = walkImports(AI_RESPONDENT_ENTRIES, ROOT);
    const aiPaths = [...visited].filter((path) => path.startsWith("src/lib/ai/"));
    expect(aiPaths.filter((path) => !AI_ALLOWED_LIB.has(path))).toEqual([]);
    const sdkPackages = [...packages].filter((name) => name.startsWith("@ai-sdk/"));
    expect(sdkPackages.filter((name) => name !== "@ai-sdk/anthropic")).toEqual([]);
    const anthropicPackages = [...packages].filter((name) => name.startsWith("@anthropic-ai/"));
    expect(anthropicPackages).toEqual([]);
  });

  it("imports only the @/lib/ai/ module its AI_LIB_IMPORTS row names, and none when it has no row", () => {
    for (const file of AI_RESPONDENT_ENTRIES) {
      const source = readFileSync(resolve(ROOT, file), "utf-8");
      const found = [...source.matchAll(AI_LIB_SPECIFIER)].map((match) => match[1]).sort();
      const allowed = [...(AI_LIB_IMPORTS[file] ?? [])].sort();
      expect(found, `${file} imports ${found.join(", ") || "no @/lib/ai/ module"}`).toEqual(allowed);
    }
  });
});
