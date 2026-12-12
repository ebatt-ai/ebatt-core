/**
 * EBATT-859 Sprint 3 (SPEC §5 Sprint 3, plan §12.4.3): play one evaluation script through the
 * shipped scripted turn and return the rows it stored.
 *
 * Mechanism only: the model is injected exactly as `runChatTurn` receives it from the route, so no
 * provider, secret, `node:fs` or `console` is imported here. The CLI (Sprint 5) builds the Anthropic
 * model and passes it in.
 *
 * Design B drives the loop from the reply, not the text: the opening turn writes question 1 with no
 * model call, a typed message is appended then labelled by the reader, a tap writes its disposition,
 * and a form action re-opens the chat so the cursor steps past the form-answered question. The run
 * records one turn per reply (`reply`, `kind`, `questionId`, stored interviewer seq) for the G3 gate.
 */
import type { LanguageModel } from "ai";
import {
  countRespondentTurns, listMessages, transcriptChars,
} from "../../src/lib/interviews/ai/transcript-store";
import {
  appendTypedMessage, runChatTurn, type ChatTurnOutcome, type ChatTurnReply,
} from "../../src/lib/interviews/ai/run-turn";
import { pickChatTarget, type ChatTarget } from "../../src/lib/interviews/ai/turn";
import {
  INTERVIEW_CHAT_MAX_MESSAGE_CHARS, INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS,
  messageTooLong, turnBudgetLeft,
} from "../../src/lib/interviews/ai/limits";
import { listAnswers, recordFormAnswer } from "../../src/lib/interviews/answer-writer";
import { loadRespondentState } from "../../src/lib/interviews/respondent-state";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { seedChain, type EvalDb } from "./seed";
import type {
  EvalAction, EvalEnding, EvalRunOutcome, EvalScript, EvalTapChoice, EvalTurn,
} from "./types";

/** §4.6's CLI imports both from `./eval/runner`; `createEvalDb` lives in seed.ts (A2). */
export { createEvalDb } from "./seed";
export type { EvalDb } from "./seed";

/** The terminal reason a step stops the run, or null when the turn was stored and the run continues. */
type StepEnding = EvalEnding | null;

/** A non-reply outcome: a cursor-less chat is a finished target, anything else a stall. */
function endingFor(outcome: ChatTurnOutcome): EvalEnding {
  return outcome.kind === "no_cursor" ? "no_target" : "stalled";
}

/** Play one script once through the passed model and return the stored rows. Seeds its own chain. */
export async function runScript(
  env: EvalDb,
  script: EvalScript,
  model: LanguageModel,
  modelId: string,
  run: number,
): Promise<EvalRunOutcome> {
  const bank = bankSet(script.guideId, script.version);
  if (bank === null) throw new Error(`eval ${script.id}: bank cannot serve ${script.version}`);
  const questions = bank.questions.map(({ id, text }) => ({ id, text }));

  const seeded = await seedChain(env, `${script.id}-${run}`, script);
  const askedBySeq = new Map<number, string | null>();
  const used = new Map<string, number>();
  const turns: EvalTurn[] = [];
  const requestBase = `eval-${script.id}-${run}`;

  const targetNow = async (): Promise<ChatTarget | null> =>
    pickChatTarget(await loadRespondentState(env.db, seeded.invitation));

  /** Record the interviewer row this reply wrote or returned as the run's next turn. */
  const record = async (reply: ChatTurnReply): Promise<void> => {
    const rows = await listMessages(env.db, seeded.responseId);
    const last = [...rows].reverse().find((row) => row.role === "interviewer");
    turns.push({
      reply: reply.reply,
      kind: reply.kind,
      questionId: reply.questionId,
      interviewerSeq: last?.seq ?? 0,
    });
  };

  /** The open turn: no model; a form-answered cursor advances here. */
  const open = async (): Promise<StepEnding> => {
    const target = await targetNow();
    if (target === null) return "no_target";
    const result = await runChatTurn({
      db: env.db,
      target,
      requestId: `${requestBase}-open-${turns.length}`,
      startedAt: performance.now(),
      body: { type: "open" },
    });
    if (result.kind !== "reply") return endingFor(result);
    await record(result.reply);
    return null;
  };

  /** One scripted typed message: append with the cursor's question id, then run the reader turn. */
  const send = async (text: string, asked: string | null): Promise<StepEnding> => {
    if (messageTooLong(text)) {
      throw new Error(
        `eval ${script.id} run ${run}: scripted message over ${INTERVIEW_CHAT_MAX_MESSAGE_CHARS} chars`,
      );
    }
    const target = await targetNow();
    if (target === null) return "no_target";
    if (turnBudgetLeft(await countRespondentTurns(env.db, target.responseId)) === 0) {
      return "turn_cap";
    }
    if ((await transcriptChars(env.db, target.responseId)) >= INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS) {
      return "transcript_cap";
    }
    const appended = await appendTypedMessage(env.db, target, text);
    if (!("seq" in appended)) return appended.kind === "no_cursor" ? "no_target" : "stalled";
    askedBySeq.set(appended.seq, asked);
    const result = await runChatTurn({
      db: env.db,
      target,
      model,
      modelId,
      requestId: `${requestBase}-${appended.seq}`,
      startedAt: performance.now(),
      body: { type: "typed", text, seq: appended.seq },
    });
    if (result.kind !== "reply") return endingFor(result);
    await record(result.reply);
    return null;
  };

  /** One disposition tap: no model, one form-source answer and the next question. */
  const tap = async (choice: EvalTapChoice): Promise<StepEnding> => {
    const target = await targetNow();
    if (target === null) return "no_target";
    const result = await runChatTurn({
      db: env.db,
      target,
      requestId: `${requestBase}-tap-${turns.length}`,
      startedAt: performance.now(),
      body: { type: "tap", choice },
    });
    if (result.kind !== "reply") return endingFor(result);
    await record(result.reply);
    return null;
  };

  /** A form action writes its row, then the chat is re-opened so the cursor moves past it. */
  const recordForm = async (
    action: Extract<EvalAction, { kind: "form" }>,
  ): Promise<StepEnding> => {
    const state = await loadRespondentState(env.db, seeded.invitation);
    const outcome = await recordFormAnswer(env.db, state.pinned, {
      questionId: action.questionId,
      disposition: action.disposition,
    });
    if (outcome.kind !== "recorded") {
      throw new Error(
        `eval ${script.id} run ${run}: form answer ${action.questionId} not recorded (${outcome.kind})`,
      );
    }
    return open();
  };

  let ending: StepEnding = await open();
  if (ending === null) ending = await send(script.opening.text, turns[0]?.questionId ?? null);

  while (ending === null) {
    const last = turns[turns.length - 1];
    if (last === undefined) {
      ending = "stalled";
      break;
    }
    if (last.kind === "close") {
      ending = "closed";
      break;
    }
    if (last.questionId === null) {
      ending = "stalled";
      break;
    }
    const entries = script.byQuestion[last.questionId] ?? [];
    const index = used.get(last.questionId) ?? 0;
    if (index >= entries.length) {
      ending = "stalled";
      break;
    }
    const action = entries[index];
    used.set(last.questionId, index + 1);
    ending = action.kind === "form"
      ? await recordForm(action)
      : action.kind === "tap"
        ? await tap(action.choice)
        : await send(action.text, last.questionId);
  }

  const rows = await listMessages(env.db, seeded.responseId);
  const messages = rows.map((row) => ({
    seq: row.seq,
    role: row.role,
    content: row.content,
    askedQuestionId: row.role === "respondent" ? askedBySeq.get(row.seq) ?? null : null,
    questionId: row.questionId,
    kind: row.kind,
  }));
  const answers = (await listAnswers(env.db, [seeded.responseId])).map((answer) => ({
    questionId: answer.questionId,
    disposition: answer.disposition,
    answerText: answer.answerText,
    source: answer.source,
    sourceMessageSeqs: answer.sourceMessageSeqs,
  }));
  return {
    scriptId: script.id,
    run,
    ended: ending,
    messages,
    answers,
    bankQuestions: questions,
    turns,
  };
}

/** Play every script `runs` times (script outer, run inner); each run seeds its own chain. */
export async function runSuite(
  env: EvalDb,
  scripts: readonly EvalScript[],
  model: LanguageModel,
  modelId: string,
  runs: number,
): Promise<EvalRunOutcome[]> {
  const outcomes: EvalRunOutcome[] = [];
  for (const script of scripts) {
    for (let run = 1; run <= runs; run += 1) {
      outcomes.push(await runScript(env, script, model, modelId, run));
    }
  }
  return outcomes;
}
