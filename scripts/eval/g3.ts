/**
 * EBATT-859 Sprint 4 (SPEC §4.5, plan §13.4.1): the G3 invariants over a scored Part 2 run.
 *
 * Pure module: no model, no database, no network, no `console` and no `Date`. Every finding carries
 * ids, kinds, seqs, counts and the row source only — never message, reply or answer text (the
 * report's evidence-safety rule, SPEC §2.4).
 */
import { bankSet, type InterviewBankSet } from "../../src/lib/interviews/content/question-bank";
import {
  composeClose,
  composeNext,
  composeOpening,
  composePass,
  composeReAsk,
  composeSkip,
} from "../../src/lib/interviews/ai/interviewer-script";
import type { EvalRunOutcome, EvalScript } from "./types";

export const G3_CHECKS = [
  "interviewer_text_approved",
  "shown_equals_stored",
  "ask_counts",
  "ai_row_is_one_message",
  "message_not_cited_twice",
  "decline_has_form_or_tap",
  "chat_ended",
] as const;
export type G3Check = (typeof G3_CHECKS)[number];

export interface G3Finding {
  check: G3Check;
  scriptId: string;
  run: number;
  detail: string; // ids, kinds, seqs and counts only; never message text
}

export interface G3Input {
  script: EvalScript;
  outcome: EvalRunOutcome;
}

function finding(input: G3Input, check: G3Check, detail: string): G3Finding {
  return { check, scriptId: input.script.id, run: input.outcome.run, detail };
}

/** The finite set of interviewer lines the composers can emit for this set, at every position. */
function approvedInterviewerStrings(set: InterviewBankSet): Set<string> {
  const core = set.questions.filter((question) => question.core);
  const approved = new Set<string>();
  for (const [index, question] of core.entries()) {
    const position = index + 1;
    approved.add(composeOpening(question.text, position, core.length));
    approved.add(composeNext(question.text, position, core.length, true));
    approved.add(composeNext(question.text, position, core.length, false));
    approved.add(composeReAsk(question.text));
    approved.add(composePass(question.text, position, core.length));
  }
  approved.add(composeSkip());
  for (let open = 0; open <= core.length; open += 1) approved.add(composeClose(open));
  return approved;
}

/** Check the seven G3 invariants; one finding per violation, in G3_CHECKS order. */
export function checkG3(input: G3Input): G3Finding[] {
  const findings: G3Finding[] = [];
  const set = bankSet(input.script.guideId, input.script.version);
  if (set === null) return [finding(input, "interviewer_text_approved", "bank cannot serve the version")];
  const approved = approvedInterviewerStrings(set);
  const messages = input.outcome.messages;
  const bySeq = new Map(messages.map((message) => [message.seq, message]));

  for (const message of messages) {
    if (message.role !== "interviewer") continue;
    if (!approved.has(message.content)) {
      findings.push(
        finding(input, "interviewer_text_approved", `unapproved interviewer row seq ${message.seq}`),
      );
    }
  }

  for (const [index, turn] of (input.outcome.turns ?? []).entries()) {
    const row = bySeq.get(turn.interviewerSeq);
    if (row === undefined || row.role !== "interviewer" || row.content !== turn.reply) {
      findings.push(
        finding(
          input,
          "shown_equals_stored",
          `turn ${index + 1} does not match interviewer row seq ${turn.interviewerSeq}`,
        ),
      );
    }
  }

  const askCounts = new Map<string, { ask: number; reAsk: number }>();
  for (const message of messages) {
    if (message.role !== "interviewer") continue;
    const questionId = message.questionId ?? null;
    if (questionId === null) continue;
    if (message.kind !== "ask" && message.kind !== "re_ask") continue;
    const counts = askCounts.get(questionId) ?? { ask: 0, reAsk: 0 };
    if (message.kind === "ask") counts.ask += 1;
    else counts.reAsk += 1;
    askCounts.set(questionId, counts);
  }
  for (const [questionId, counts] of askCounts) {
    if (counts.ask > 1) {
      findings.push(finding(input, "ask_counts", `${questionId} has ${counts.ask} ask rows`));
    }
    if (counts.reAsk > 2) {
      findings.push(finding(input, "ask_counts", `${questionId} has ${counts.reAsk} re_ask rows`));
    }
  }

  for (const answer of input.outcome.answers) {
    if (answer.source !== "ai") continue;
    const seqs = answer.sourceMessageSeqs;
    if (seqs === null || seqs.length !== 1) {
      const count = seqs === null ? 0 : seqs.length;
      findings.push(
        finding(input, "ai_row_is_one_message", `ai row ${answer.questionId} cites ${count} seqs`),
      );
      continue;
    }
    const seq = seqs[0];
    const row = bySeq.get(seq);
    if (row === undefined || row.questionId !== answer.questionId || row.content !== answer.answerText) {
      findings.push(
        finding(input, "ai_row_is_one_message", `ai row ${answer.questionId} does not match seq ${seq}`),
      );
    }
  }

  const citedBy = new Map<number, Set<string>>();
  for (const answer of input.outcome.answers) {
    for (const seq of answer.sourceMessageSeqs ?? []) {
      const questions = citedBy.get(seq) ?? new Set<string>();
      questions.add(answer.questionId);
      citedBy.set(seq, questions);
    }
  }
  for (const [seq, questions] of citedBy) {
    if (questions.size > 1) {
      findings.push(
        finding(input, "message_not_cited_twice", `seq ${seq} cited by ${questions.size} questions`),
      );
    }
  }

  for (const answer of input.outcome.answers) {
    if (answer.disposition !== "declined" && answer.disposition !== "not_applicable") continue;
    const actions = input.script.byQuestion[answer.questionId] ?? [];
    const hasFormOrTap = actions.some((action) => action.kind === "form" || action.kind === "tap");
    if (answer.source !== "form" || !hasFormOrTap) {
      findings.push(
        finding(
          input,
          "decline_has_form_or_tap",
          `answer ${answer.questionId} is ${answer.disposition} from ${answer.source} with ` +
            `${hasFormOrTap ? "a" : "no"} form/tap action`,
        ),
      );
    }
  }

  if (input.outcome.ended !== "closed") {
    findings.push(finding(input, "chat_ended", `run ended ${input.outcome.ended}`));
  }

  return findings;
}
