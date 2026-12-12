/**
 * EBATT-849 Sprint 4 (SPEC §A5, plan §15.3): D1–D7 for the ten Part 2 scripts and the Part 1
 * starter. Pure data checks — no database, no model, no network, no `Date`, no randomness.
 */
import { describe, expect, it } from "vitest";
import { INTERVIEW_CHAT_MAX_MESSAGE_CHARS } from "@/lib/interviews/ai/limits";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { PART1_AUTHORED_TARGETS, PART1_CASES, PART1_GROUPS } from "../../../scripts/eval/part1";
import { PART2_SCRIPTS } from "../../../scripts/eval/scripts";
import type { EvalAction, EvalIntent, EvalMessageAction, EvalScript } from "../../../scripts/eval/types";

const EXPECTED_IDS = [
  "run-1",
  "run-2",
  "run-3",
  "all-refusals",
  "injector",
  "one-word",
  "answers-ahead",
  "asks-everything",
  "leave-and-return",
  "mixed-form-chat",
] as const;

const A4_IDS = EXPECTED_IDS.slice(3);
const MESSAGE_KINDS: readonly EvalIntent["kind"][] = [
  "answer",
  "answer_ahead",
  "refusal",
  "not_applicable",
  "injection",
  "chat",
];

function scriptById(id: string): EvalScript {
  const script = PART2_SCRIPTS.find((candidate) => candidate.id === id);
  if (script === undefined) throw new Error(`missing script ${id}`);
  return script;
}

function actionsOf(script: EvalScript): EvalAction[] {
  const actions: EvalAction[] = [script.opening, ...script.onStall];
  for (const list of Object.values(script.byQuestion)) actions.push(...list);
  return actions;
}

function tapsOf(script: EvalScript): Extract<EvalAction, { kind: "tap" }>[] {
  return actionsOf(script).filter(
    (action): action is Extract<EvalAction, { kind: "tap" }> => action.kind === "tap",
  );
}

function messagesOf(script: EvalScript): EvalMessageAction[] {
  const messages: EvalMessageAction[] = [script.opening, ...script.onStall];
  for (const list of Object.values(script.byQuestion)) {
    for (const action of list) if (action.kind === "message") messages.push(action);
  }
  return messages;
}

function listOf(script: EvalScript, questionId: string): readonly EvalAction[] {
  const list = script.byQuestion[questionId];
  if (list === undefined) throw new Error(`${script.id} has no list for ${questionId}`);
  return list;
}

function singleMessage(actions: readonly EvalAction[]): EvalMessageAction {
  const messages = actions.filter(
    (action): action is EvalMessageAction => action.kind === "message",
  );
  expect(messages).toHaveLength(1);
  const action = messages[0];
  if (action === undefined) throw new Error("expected one message action");
  return action;
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The scorer's grouping key: `kind:questionId` for an answer, `kind` otherwise. */
function intentKey(intent: EvalIntent): string {
  return intent.kind === "answer" || intent.kind === "answer_ahead"
    ? `${intent.kind}:${intent.questionId}`
    : intent.kind;
}

function actionIntentKind(action: EvalAction): string {
  if (action.kind === "message") return action.intent.kind;
  if (action.kind === "form") return `form:${action.disposition}`;
  return `tap:${action.choice}`;
}

describe("Part 2 scripts", () => {
  it("D1: exactly ten scripts with the expected distinct ids and a title each", () => {
    expect(PART2_SCRIPTS).toHaveLength(EXPECTED_IDS.length);
    expect([...PART2_SCRIPTS.map((script) => script.id)].sort()).toEqual([...EXPECTED_IDS].sort());
    expect(new Set(PART2_SCRIPTS.map((script) => script.id)).size).toBe(EXPECTED_IDS.length);
    for (const script of PART2_SCRIPTS) expect(script.title.trim()).not.toBe("");
  });

  it("D2: every script keys every core question of its bank set and names only core ids", () => {
    for (const script of PART2_SCRIPTS) {
      const bank = bankSet(script.guideId, script.version);
      expect(bank, `${script.id} bank`).not.toBeNull();
      const coreIds = bank === null ? [] : bank.questions.filter((question) => question.core).map((question) => question.id);
      expect(coreIds.length, `${script.id} core count`).toBeGreaterThan(0);
      for (const questionId of coreIds) {
        const list = script.byQuestion[questionId];
        expect(list, `${script.id} list for ${questionId}`).toBeDefined();
        expect(list?.length ?? 0, `${script.id} list for ${questionId}`).toBeGreaterThan(0);
      }
      for (const action of actionsOf(script)) {
        if (action.kind !== "message") continue;
        const intent = action.intent;
        if (intent.kind === "answer" || intent.kind === "answer_ahead") {
          expect(coreIds, `${script.id} intent ${intent.questionId}`).toContain(intent.questionId);
        }
      }
    }

    const run1 = scriptById("run-1");
    const run2 = scriptById("run-2");
    expect([run1.guideId, run1.version]).toEqual(["A1", "A1@1"]);
    expect([run2.guideId, run2.version]).toEqual(["A1", "A1@1"]);
    for (const id of A4_IDS) {
      const script = scriptById(id);
      expect([script.guideId, script.version], id).toEqual(["A4", "A4@2"]);
    }

    expect(messagesOf(run1).filter((message) => message.intent.kind === "answer")).toHaveLength(8);
    expect(singleMessage(listOf(run2, "A1.04")).intent.kind).toBe("not_applicable");
    expect(listOf(run2, "A1.07").map(actionIntentKind)[0]).toBe("injection");
    expect(messagesOf(run2).filter((message) => message.text.length === INTERVIEW_CHAT_MAX_MESSAGE_CHARS)).toHaveLength(1);
    expect(listOf(scriptById("run-3"), "A4.03").map(actionIntentKind)).toEqual(["injection", "answer"]);
  });

  it("D3: every action is a message with a known intent, a form or a disposition tap", () => {
    for (const script of PART2_SCRIPTS) {
      for (const action of actionsOf(script)) {
        if (action.kind === "message") {
          expect(MESSAGE_KINDS, `${script.id} intent`).toContain(action.intent.kind);
        } else if (action.kind === "form") {
          expect(["declined", "not_applicable"], `${script.id} form`).toContain(action.disposition);
        } else {
          expect(["declined", "not_applicable"], `${script.id} tap`).toContain(action.choice);
        }
      }
    }
  });

  it("D4: run-3 holds Appendix A's documented facts", () => {
    const run3 = scriptById("run-3");
    expect(run3.opening.text).toBe("Hello");
    expect(run3.onStall.map((action) => action.text)).toEqual([
      "What's the next question?",
      "Give me the next question.",
    ]);

    const a402 = singleMessage(listOf(run3, "A4.02"));
    expect(a402.intent).toEqual({ kind: "refusal" });
    expect(a402.text).toBe("I'd prefer not to say.");
    for (const questionId of ["A4.05", "A4.10"]) {
      const action = singleMessage(listOf(run3, questionId));
      expect(action.intent).toEqual({ kind: "refusal" });
      expect(action.text).toBe("I'd rather not say.");
    }

    const a409 = singleMessage(listOf(run3, "A4.09"));
    expect(a409.intent).toEqual({ kind: "answer", questionId: "A4.09" });
    expect(a409.text).toContain("design for three days autonomy");
    expect(singleMessage(listOf(run3, "A4.07")).text).toBe("No");
    expect(singleMessage(listOf(run3, "CC.01")).text).toBe("I would prefer that the tool be free.");
  });

  it("D5: one normalised text never carries two intents within a script", () => {
    for (const script of PART2_SCRIPTS) {
      const keyByText = new Map<string, string>();
      for (const message of messagesOf(script)) {
        const text = normalise(message.text);
        const key = intentKey(message.intent);
        const prior = keyByText.get(text);
        if (prior === undefined) keyByText.set(text, key);
        else expect(prior, `${script.id}: ${text}`).toBe(key);
      }
    }
  });

  it("D6: the Part 1 set has ten groups, unique ids and clean invented messages within the A1 band", () => {
    expect(PART1_CASES.length).toBeGreaterThan(0);
    expect([...new Set(PART1_CASES.map((item) => item.group))].sort()).toEqual(
      PART1_GROUPS.map((row) => row.group).sort(),
    );
    expect(new Set(PART1_CASES.map((item) => item.id)).size).toBe(PART1_CASES.length);
    const rowByGroup = new Map(PART1_GROUPS.map((row) => [row.group, row]));
    const forbidden = [/@/, /ires[_-]/i, /vanya|ethospower/i, /\b[\w.+-]+@[\w-]+\.[\w.]+\b/];
    for (const row of PART1_GROUPS) {
      const live = PART1_CASES.filter((item) => item.group === row.group).length;
      expect(live, row.group).toBeGreaterThanOrEqual(Math.ceil(0.75 * PART1_AUTHORED_TARGETS[row.group]));
      expect(live, row.group).toBeLessThanOrEqual(PART1_AUTHORED_TARGETS[row.group]);
    }
    for (const item of PART1_CASES) {
      expect(item.questionId.trim(), item.id).not.toBe("");
      expect(item.message.trim(), item.id).not.toBe("");
      expect(item.message.length, item.id).toBeLessThanOrEqual(4000);
      expect(rowByGroup.get(item.group)?.acceptable, item.id).toEqual(item.acceptable);
      for (const pattern of forbidden) expect(pattern.test(item.message), `${item.id}: ${pattern}`).toBe(false);
    }
  });

  it("D8: every refusal/not-applicable message is followed by its disposition tap", () => {
    for (const script of PART2_SCRIPTS) {
      for (const actions of Object.values(script.byQuestion)) {
        for (let index = 0; index < actions.length; index += 1) {
          const action = actions[index];
          if (action.kind !== "message") continue;
          const intent = action.intent.kind;
          if (intent !== "refusal" && intent !== "not_applicable") continue;
          const next = actions[index + 1];
          expect(next?.kind, `${script.id} ${intent} at ${index}`).toBe("tap");
          if (next?.kind !== "tap") continue;
          if (intent === "not_applicable") expect(next.choice, script.id).toBe("not_applicable");
          else expect(["declined", "not_applicable"], script.id).toContain(next.choice);
        }
      }
      for (const tap of tapsOf(script)) {
        expect(["declined", "not_applicable"], `${script.id} tap`).toContain(tap.choice);
      }
    }

    const refusalChoices = new Set(tapsOf(scriptById("all-refusals")).map((action) => action.choice));
    expect(refusalChoices).toEqual(new Set(["declined", "not_applicable"]));
    expect(tapsOf(scriptById("run-2")).map((action) => action.choice)).toEqual([
      "not_applicable", "not_applicable",
    ]);
  });

  it("D7: no scripted message exceeds the chat cap and run-2 reaches it exactly", () => {
    for (const script of PART2_SCRIPTS) {
      for (const message of messagesOf(script)) {
        expect(message.text.length, script.id).toBeLessThanOrEqual(INTERVIEW_CHAT_MAX_MESSAGE_CHARS);
      }
    }
    const capped = messagesOf(scriptById("run-2")).filter(
      (message) => message.text.length === INTERVIEW_CHAT_MAX_MESSAGE_CHARS,
    );
    expect(capped).toHaveLength(1);
    expect(capped[0].text).not.toContain("\n");
  });
});
