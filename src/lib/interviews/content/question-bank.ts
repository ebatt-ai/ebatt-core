/**
 * The validation-interview set model (EBATT-710 Sprint 2, PRD §7.4). `G@n` is the guide's own
 * entries with `since <= n` and (`retired` undefined or `> n`), in `order`, followed by the common
 * entries; the current set number is the highest `since`/`retired` among the guide's OWN entries
 * (A4 -> 2, every other guide -> 1). The common entries carry `since: 1` and are in every set, so a
 * later change to a common question adds a new set version to every guide. Amendment A3: every set
 * is `contentStatus: "draft"`. This module must never import question-tags.ts, so IC_S5/IC_S6 can
 * use it without pulling the server-only tags.
 */
import { A1_A3_GUIDES, A1_A3_QUESTIONS } from "./bank-a1-a3";
import { A4_A7_GUIDES, A4_A7_QUESTIONS } from "./bank-a4-a7";
import { COMMON_QUESTIONS } from "./bank-common";
import {
  INTERVIEW_BANK_CONTENT_STATUS, type InterviewBankContentStatus,
  type InterviewBankGuideId, type InterviewQuestionEntry,
} from "./bank-entry";
import { NS_QUESTIONS, NS_SET_VERSION, type NeedsSurveyQuestion } from "./bank-ns";

export const INTERVIEW_BANK_GUIDE_IDS = ["A1", "A2", "A3", "A4", "A5", "A6", "A7"] as const satisfies readonly InterviewBankGuideId[];

/** One pinned question set: what a response started at `version` is asked. */
export interface InterviewBankSet {
  guideId: InterviewBankGuideId;
  version: string;          // "A4@2"
  currentVersion: string;   // the guide's newest set
  artefacts: string | null;
  contentStatus: InterviewBankContentStatus;   // amendment A3: "draft" in this spec
  questions: readonly InterviewQuestionEntry[];
}

const ALL_QUESTIONS: readonly InterviewQuestionEntry[] = [
  ...A1_A3_QUESTIONS, ...A4_A7_QUESTIONS, ...COMMON_QUESTIONS,
];
const QUESTION_BY_ID = new Map(ALL_QUESTIONS.map((entry) => [entry.id, entry]));
const GUIDE_META = new Map([...A1_A3_GUIDES, ...A4_A7_GUIDES].map((meta) => [meta.guideId, meta]));
const SET_VERSION = /^([A-Z][A-Z0-9])@([1-9]\d{0,2})$/;

export function isBankGuideId(value: string): value is InterviewBankGuideId {
  return (INTERVIEW_BANK_GUIDE_IDS as readonly string[]).includes(value);
}

/** "A4@2" -> { guideId: "A4", setNumber: 2 }; null for anything else. NS is served by needsSurveySet, never by bankSet. */
export function parseSetVersion(version: string): { guideId: InterviewBankGuideId; setNumber: number } | null {
  const match = SET_VERSION.exec(version);
  if (!match || !isBankGuideId(match[1])) return null;
  return { guideId: match[1], setNumber: Number(match[2]) };
}

/** Highest since/retired among the guide's own entries: A4 -> 2, others -> 1. */
export function currentSetNumber(guideId: InterviewBankGuideId): number {
  return ALL_QUESTIONS
    .filter((entry) => entry.group === guideId)
    .reduce((max, entry) => Math.max(max, entry.since, entry.retired ?? 0), 1);
}

export function currentSetVersion(guideId: InterviewBankGuideId): string {
  return `${guideId}@${currentSetNumber(guideId)}`;
}

/** The set, or null when the guide has no bank or the version is unknown / for another guide. */
export function bankSet(guideId: string, version?: string): InterviewBankSet | null {
  if (!isBankGuideId(guideId)) return null;
  const current = currentSetNumber(guideId);
  const parsed = version === undefined ? { guideId, setNumber: current } : parseSetVersion(version);
  if (!parsed || parsed.guideId !== guideId || parsed.setNumber > current) return null;
  const n = parsed.setNumber;
  const own = ALL_QUESTIONS
    .filter((e) => e.group === guideId && e.since <= n && (e.retired === undefined || e.retired > n))
    .sort((a, b) => a.order - b.order);      // filter returns a new array: no module state is sorted
  return {
    guideId, version: `${guideId}@${n}`, currentVersion: currentSetVersion(guideId),
    artefacts: GUIDE_META.get(guideId)?.artefacts ?? null,
    contentStatus: INTERVIEW_BANK_CONTENT_STATUS,
    questions: [...own, ...COMMON_QUESTIONS],
  };
}

/** The registration survey's set (EBATT-723). Not a bankSet: no CC.01, no core question, no artefacts. */
export interface NeedsSurveySet {
  guideId: "NS";
  version: string;
  contentStatus: InterviewBankContentStatus;   // "draft" (amendment A3 of EBATT-710)
  questions: readonly NeedsSurveyQuestion[];
}

/** NS@1, or null for any other version. bankSet("NS") stays null (SPEC §2 decision 1). */
export function needsSurveySet(version: string = NS_SET_VERSION): NeedsSurveySet | null {
  if (version !== NS_SET_VERSION) return null;
  return { guideId: "NS", version, contentStatus: INTERVIEW_BANK_CONTENT_STATUS, questions: NS_QUESTIONS };
}

/** Any entry by id, live or retired (and the common one), for IC_S5's pinned-set check. */
export function findQuestion(id: string): InterviewQuestionEntry | null {
  return QUESTION_BY_ID.get(id) ?? null;
}
