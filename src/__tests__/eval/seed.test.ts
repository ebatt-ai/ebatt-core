/**
 * EBATT-849 Sprint 2, plan §13.4: S1 pins the harness's migration list to the turn test and the
 * `migrations/` filenames (SPEC A6); S2 reads a seeded chain with the real `loadRespondentState` and
 * `pickChatTarget` (R6 moved here); S3 proves two chains in one database do not collide.
 *
 * Real `node:sqlite`, no mock of the modules under test, no model, no network, no `Date`, no
 * randomness.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pickChatTarget } from "@/lib/interviews/ai/turn";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { loadRespondentState } from "@/lib/interviews/respondent-state";
import {
  createEvalDb, EVAL_MIGRATIONS, seedChain, type EvalDb,
} from "../../../scripts/eval/seed";
import type { EvalScript } from "../../../scripts/eval/types";

const TURN_TEST = join(process.cwd(), "src/__tests__/interviews/ai/turn.test.ts");
const MIGRATIONS_DIR = join(process.cwd(), "migrations");

/** A minimal script: only the fields the seed reads (`guideId`, `version`). */
const SCRIPT: EvalScript = {
  id: "a4-run-1",
  title: "seed fixture",
  guideId: "A4",
  version: "A4@2",
  opening: { kind: "message", text: "Hello", intent: { kind: "chat" } },
  onStall: [],
  byQuestion: {},
};

let env: EvalDb | null = null;

afterEach(() => {
  env?.handle.close();
  env = null;
});

describe("seed", () => {
  it("S1: EVAL_MIGRATIONS equals the turn test's list and names one migrations file each", () => {
    const turnTest = readFileSync(TURN_TEST, "utf-8");
    const suffixes = [...turnTest.matchAll(/migrationSql\("([^"]+)"\)/g)].map((match) => match[1]);

    expect(suffixes).toEqual([...EVAL_MIGRATIONS]);
    for (const suffix of EVAL_MIGRATIONS) {
      const pattern = new RegExp(`^\\d{4}_${suffix}\\.sql$`);
      const files = readdirSync(MIGRATIONS_DIR).filter((file) => pattern.test(file));
      expect(files, `migrations file for ${suffix}`).toHaveLength(1);
    }
  });

  it("S2: the real loader reads the seeded chain as an active, current consent", async () => {
    env = createEvalDb();
    const seeded = await seedChain(env, "a4-run-1", SCRIPT);
    const state = await loadRespondentState(env.db, seeded.invitation);

    expect(state.stage).toBe("answering");
    expect(state.consent?.consentTextVersion).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(state.responses).toHaveLength(1);
    expect(state.pinned).toHaveLength(1);
    expect(state.pinned[0].set.version).toBe("A4@2");
    expect(state.remaining).toHaveLength(12);
    expect(pickChatTarget(state)?.responseId).toBe(seeded.responseId);
  });

  it("S3: two chains see only their own respondent and response", async () => {
    env = createEvalDb();
    const first = await seedChain(env, "a4-run-1", SCRIPT);
    const second = await seedChain(env, "a4-run-2", SCRIPT);
    const firstState = await loadRespondentState(env.db, first.invitation);
    const secondState = await loadRespondentState(env.db, second.invitation);

    expect(firstState.responses).toHaveLength(1);
    expect(secondState.responses).toHaveLength(1);
    expect(firstState.responses[0].id).toBe(first.responseId);
    expect(secondState.responses[0].id).toBe(second.responseId);
    expect(firstState.respondent?.id).not.toBe(secondState.respondent?.id);
  });
});
