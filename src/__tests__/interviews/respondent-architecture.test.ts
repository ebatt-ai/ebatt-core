/**
 * EBATT-713 Sprint 5 case 15 (SPEC §5): the respondent side imports no tag, AI, comms, feedback or
 * lead-pipeline module, and carries no platform or role guard call shape. A static text scan, no
 * D1 and no mocks: the census (`admin-route-census.test.ts`) counts `requireRole(` and
 * `requirePlatformRole(` in `src/app`, so a route that spelled either — even in a comment — would
 * move that pin; `respondent-route.ts` deliberately avoids the operator helper for the same reason.
 *
 * The patterns live ONLY in this file, which sits under `src/__tests__/` and is therefore outside
 * the census population. Never copy one into an `src/app` file.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
/** Every interview module this spec wrote (Sprints 1-5), by repo-relative path. */
const SPEC_MODULES = [
  "src/lib/interviews/respondent-access.ts",
  "src/lib/interviews/respondent-route.ts",
  "src/lib/interviews/consent-queries.ts",
  "src/lib/interviews/response-queries.ts",
  "src/lib/interviews/progress.ts",
  "src/lib/interviews/answer-writer.ts",
  "src/lib/interviews/respondent-state.ts",
  "src/lib/interviews/respondent-bodies.ts",
  // EBATT-720 Sprint 1 (A1): the withdrawal batch and its request/result bodies.
  "src/lib/interviews/withdrawal.ts",
  "src/lib/interviews/withdrawal-bodies.ts",
  // EBATT-722 Sprint 1 (A1): the transcript store and the chat limits.
  "src/lib/interviews/ai/transcript-store.ts",
  "src/lib/interviews/ai/limits.ts",
  // EBATT-722 Sprint 2 (A1): the chat access rules.
  "src/lib/interviews/ai/chat-access.ts",
  // EBATT-722 Sprint 3 (A1): the transcript answer writer.
  "src/lib/interviews/ai/answer-from-transcript.ts",
  // EBATT-723 Sprint 3 (A1): the offer derivation and the survey's route contracts.
  "src/lib/interviews/needs-survey.ts",
  "src/lib/interviews/needs-survey-bodies.ts",
  // EBATT-723 Sprint 4 (A1): the guarded registration-survey write.
  "src/lib/interviews/needs-survey-writer.ts",
  // EBATT-722 Sprint 4 (A1): one interviewer turn.
  "src/lib/interviews/ai/turn.ts",
  // EBATT-727 Sprint 1 (A1): the artefact file rules and the R2 storage module.
  "src/lib/interviews/artefact-files.ts",
  "src/lib/interviews/artefact-storage.ts",
  // EBATT-727 Sprint 2 (A1): the artefact route contracts and queries.
  "src/lib/interviews/artefact-bodies.ts",
  "src/lib/interviews/artefact-queries.ts",
  // EBATT-851 Sprint 1: the pure copy@1 content assembly.
  "src/lib/interviews/copy-content.ts",
  // EBATT-855 Sprint 1: the completion reward grant and read.
  "src/lib/interviews/completion-reward.ts",
];
const ROUTES_DIR = "src/app/api/v1/interviews";

/** Every `route.ts` under `dir`, repo-relative, sorted for a stable assertion message. */
function routesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...routesUnder(path));
    else if (entry.name === "route.ts") found.push(relative(ROOT, join(ROOT, path)).split(sep).join("/"));
  }
  return found.sort();
}

const FORBIDDEN: { key: string; pattern: RegExp; why: string }[] = [
  { key: "tags", pattern: /content\/question-tags/, why: "the server-only tag module must never reach a respondent" },
  { key: "ai-lib", pattern: /@\/lib\/ai\//, why: "no AI module on the respondent side (IC_S14 owns it)" },
  { key: "ai-sdk", pattern: /@ai-sdk\//, why: "no model SDK on the respondent side" },
  { key: "resend", pattern: /@\/lib\/comms\/resend/, why: "no email sender on the respondent side" },
  { key: "feedback", pattern: /@\/lib\/feedback\//, why: "no feedback module on the respondent side" },
  { key: "lead-pipeline", pattern: /@\/lib\/lead-pipeline\//, why: "no lead-pipeline module on the respondent side" },
  { key: "platform-role", pattern: /requirePlatformRole\s*\(/, why: "a respondent route is not an operator route" },
  { key: "role", pattern: /requireRole\s*\(/, why: "a respondent route is not an operator route" },
];

/**
 * A1 (EBATT-722): the chat side may import the provider and the AI SDK, so only those two patterns
 * are exempt, and only for a module under `src/lib/interviews/ai/` or the chat route (which
 * `routesUnder` auto-discovers). Every other pattern still applies to those files: no tags, no
 * comms, no feedback module, no operator role guard.
 */
const AI_SIDE_EXEMPT = new Set(["ai-lib", "ai-sdk"]);
function isChatSide(file: string): boolean {
  return file.startsWith("src/lib/interviews/ai/")
    || file === "src/app/api/v1/interviews/me/chat/route.ts";
}

describe("EBATT-713 Sprint 5 — respondent architecture (case 15)", () => {
  it("scans the interview modules and all seven respondent routes", () => {
    const routes = routesUnder(ROUTES_DIR);
    expect(routes).toEqual([
      "src/app/api/v1/interviews/me/answers/route.ts",
      "src/app/api/v1/interviews/me/artefacts/route.ts",
      "src/app/api/v1/interviews/me/chat/route.ts",
      "src/app/api/v1/interviews/me/complete/route.ts",
      "src/app/api/v1/interviews/me/route.ts",
      "src/app/api/v1/interviews/me/withdraw/route.ts",
      "src/app/api/v1/interviews/needs-survey/route.ts",
    ]);
  });

  it("imports no tag, AI, comms, feedback or lead-pipeline module", () => {
    const files = [...SPEC_MODULES, ...routesUnder(ROUTES_DIR)];
    for (const file of files) {
      const source = readFileSync(join(ROOT, file), "utf-8");
      for (const { key, pattern, why } of FORBIDDEN) {
        if (AI_SIDE_EXEMPT.has(key) && isChatSide(file)) continue;
        expect(pattern.test(source), `${file} matches ${pattern}: ${why}`).toBe(false);
      }
    }
  });

  it("T11: the completion reward is granted only by the complete route", () => {
    const callers = routesUnder("src/app/api/v1").filter((file) =>
      readFileSync(join(ROOT, file), "utf-8").includes("grantInterviewCompletionReward"),
    );
    expect(callers).toEqual(["src/app/api/v1/interviews/me/complete/route.ts"]);
  });
});
